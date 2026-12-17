// Orbit Drop (LocalSend v2 peer) tests: protocol handlers against fake peers, the control API,
// and an end-to-end loopback (two peers sending files and a message to each other).
//   node --test orbit/os/device/test/*.test.mjs
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DropPeer, generateIdentity, loadIdentity, fingerprintOf, safeRelPath, mimeOf } from '../orbit-drop.mjs';

const API = '/api/localsend/v2';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `drop-${p}-`));
const quiet = () => {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) throw new Error('timed out waiting');
		await sleep(25);
	}
}

/** A peer with its own home, state and destination; multicast off unless asked. */
async function makePeer(name, extra = {}) {
	const home = tmp(name);
	const p = new DropPeer({ home, port: 0, controlPort: 0, multicast: false, alias: name, log: quiet, decisionTimeout: 4000, ...extra });
	await p.start();
	return p;
}

/** A fake LocalSend client: raw HTTPS with (optionally) a client certificate. */
const fakeId = generateIdentity('Fake Phone');
function lsRequest(peer, method, p, { json, raw, cert = true, id = fakeId } = {}) {
	return new Promise((resolve, reject) => {
		const body = json !== undefined ? Buffer.from(JSON.stringify(json)) : raw || Buffer.alloc(0);
		const req = https.request(
			{ host: '127.0.0.1', port: peer.port, method, path: p, rejectUnauthorized: false, agent: false, ...(cert ? { key: id.key, cert: id.cert } : {}), headers: { 'content-type': json !== undefined ? 'application/json' : 'application/octet-stream', 'content-length': body.length } },
			(res) => {
				const chunks = [];
				res.on('data', (c) => chunks.push(c));
				res.on('end', () => {
					const buf = Buffer.concat(chunks);
					let parsed = null;
					try {
						parsed = buf.length ? JSON.parse(buf) : null;
					} catch {
						/* not JSON */
					}
					resolve({ status: res.statusCode, json: parsed, serverFp: fingerprintOf(res.socket.getPeerCertificate?.(false)?.raw || Buffer.alloc(0)) });
				});
			},
		);
		req.on('error', reject);
		req.end(body);
	});
}
const info = (over = {}) => ({ alias: 'Fake Phone', version: '2.1', deviceModel: 'Pixel', deviceType: 'mobile', fingerprint: fakeId.fingerprint, port: 53317, protocol: 'https', download: false, ...over });
const fileDto = (id, name, data, over = {}) => ({ id, fileName: name, size: data.length, fileType: mimeOf(name), sha256: crypto.createHash('sha256').update(data).digest('hex'), preview: null, ...over });

function control(peer, method, p, body, headers = { 'x-orbit-device': '1' }) {
	return new Promise((resolve, reject) => {
		const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
		const req = http.request({ host: '127.0.0.1', port: peer.controlPort, method, path: p, headers: { ...headers, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, (res) => {
			const chunks = [];
			res.on('data', (c) => chunks.push(c));
			res.on('end', () => resolve({ status: res.statusCode, json: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null }));
		});
		req.on('error', reject);
		req.end(data);
	});
}

// ───────────────────────────── identity + helpers ─────────────────────────────

describe('identity', () => {
	test('self-signed certificate: valid, self-verifying, fingerprint = SHA-256 of DER (uppercase hex)', () => {
		const id = generateIdentity();
		const x = new crypto.X509Certificate(id.cert);
		assert.ok(x.verify(x.publicKey), 'signature verifies with its own key');
		assert.ok(x.checkPrivateKey(crypto.createPrivateKey(id.key)));
		assert.equal(id.fingerprint, crypto.createHash('sha256').update(x.raw).digest('hex').toUpperCase());
		assert.match(id.fingerprint, /^[0-9A-F]{64}$/);
		assert.ok(new Date(x.validFrom) < new Date() && new Date(x.validTo) > new Date('2049-01-01'));
	});
	test('generated once, then reused', () => {
		const dir = tmp('id');
		const a = loadIdentity(dir);
		const b = loadIdentity(dir);
		assert.equal(a.fingerprint, b.fingerprint);
		assert.equal(fs.statSync(path.join(dir, 'key.pem')).mode & 0o777, 0o600);
	});
	test('safeRelPath keeps names inside the destination', () => {
		assert.equal(safeRelPath('../../etc/passwd'), 'etc/passwd');
		assert.equal(safeRelPath('/abs/x.png'), 'abs/x.png');
		assert.equal(safeRelPath('Trip\\IMG 1.jpg'), 'Trip/IMG 1.jpg');
		assert.equal(safeRelPath('..'), 'file');
		assert.equal(safeRelPath('a\u0000b.txt'), 'ab.txt');
	});
});

// ───────────────────────────── protocol handlers (fake peers) ─────────────────────────────

describe('LocalSend v2 handlers', () => {
	let tab;
	before(async () => (tab = await makePeer('Orbit tablet')));
	after(() => tab.stop());

	test('GET /info answers with alias, version and the certificate fingerprint', async () => {
		const r = await lsRequest(tab, 'GET', `${API}/info`);
		assert.equal(r.status, 200);
		assert.equal(r.json.alias, 'Orbit tablet');
		assert.equal(r.json.version, '2.1');
		assert.equal(r.json.deviceType, 'mobile');
		assert.equal(r.json.fingerprint, tab.identity.fingerprint);
		assert.equal(r.serverFp, tab.identity.fingerprint, 'the TLS certificate is the one fingerprinted');
	});

	test('register: a client certificate proves the fingerprint (verified peer)', async () => {
		const r = await lsRequest(tab, 'POST', `${API}/register`, { json: info() });
		assert.equal(r.status, 200);
		assert.equal(r.json.fingerprint, tab.identity.fingerprint);
		const p = tab.peers.get(fakeId.fingerprint);
		assert.ok(p && p.verified && p.alias === 'Fake Phone' && p.ip === '127.0.0.1');
	});

	test('register: a fingerprint that does not match the certificate is ignored', async () => {
		const other = generateIdentity();
		const r = await lsRequest(tab, 'POST', `${API}/register`, { json: info({ fingerprint: other.fingerprint, alias: 'Liar' }) });
		assert.equal(r.status, 200);
		assert.ok(![...tab.peers.values()].some((p) => p.alias === 'Liar'));
	});

	test('register without a client certificate (older LocalSend): kept, unverified', async () => {
		const r = await lsRequest(tab, 'POST', `${API}/register`, { json: info({ fingerprint: 'OLD-CLIENT-RANDOM', alias: 'Old laptop', port: 1 }), cert: false });
		assert.equal(r.status, 200);
		const p = tab.peers.get('OLD-CLIENT-RANDOM');
		assert.ok(p && !p.verified);
	});

	test('prepare-upload: invalid body → 400', async () => {
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info() } })).status, 400);
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { a: { fileName: 'x', size: -1 } } } })).status, 400);
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { raw: Buffer.from('{nope') })).status, 400);
	});

	test('prepare-upload: declined → 403, nothing kept', async () => {
		tab.once('incoming', (p) => tab.decide(p.id, false));
		const data = Buffer.from('hello');
		const r = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { f1: fileDto('f1', 'a.txt', data) } } });
		assert.equal(r.status, 403);
		assert.equal(tab.pending, null);
		assert.equal(tab.rx, null);
	});

	test('prepare-upload: nobody answers → 403 after the decision timeout', async () => {
		tab.decisionTimeout = 300;
		const r = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { f1: fileDto('f1', 'a.txt', Buffer.from('x')) } } });
		tab.decisionTimeout = 4000;
		assert.equal(r.status, 403);
	});

	test('full receive: accept, wrong token 403, wrong session 409, checksum 422, then the file lands', async () => {
		const good = crypto.randomBytes(200_000);
		const bad = Buffer.from('this will not match');
		const seen = [];
		tab.once('incoming', (p) => (seen.push(p), tab.decide(p.id, true)));
		const prep = await lsRequest(tab, 'POST', `${API}/prepare-upload`, {
			json: { info: info(), files: { g: fileDto('g', '../../evil/photo.jpg', good), b: fileDto('b', 'notes.txt', bad, { sha256: 'a'.repeat(64) }) } },
		});
		assert.equal(prep.status, 200);
		assert.equal(seen[0].from.alias, 'Fake Phone');
		assert.equal(seen[0].from.verified, true);
		assert.equal(seen[0].count, 2);
		const { sessionId, files } = prep.json;
		assert.ok(sessionId && files.g && files.b);

		// a second sender while busy
		const busy = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { z: fileDto('z', 'z.txt', Buffer.from('z')) } } });
		assert.equal(busy.status, 409);

		assert.equal((await lsRequest(tab, 'POST', `${API}/upload?sessionId=${sessionId}&fileId=g&token=nope`, { raw: good })).status, 403);
		assert.equal((await lsRequest(tab, 'POST', `${API}/upload?sessionId=other&fileId=g&token=${files.g}`, { raw: good })).status, 409);
		assert.equal((await lsRequest(tab, 'POST', `${API}/upload?sessionId=${sessionId}&fileId=g`, { raw: good })).status, 400);
		assert.equal((await lsRequest(tab, 'POST', `${API}/upload?sessionId=${sessionId}&fileId=b&token=${files.b}`, { raw: bad })).status, 422);
		assert.equal((await lsRequest(tab, 'POST', `${API}/upload?sessionId=${sessionId}&fileId=g&token=${files.g}`, { raw: good })).status, 200);

		const dest = tab.settings.dest;
		const landed = path.join(dest, 'evil', 'photo.jpg');
		assert.ok(fs.readFileSync(landed).equals(good), 'content intact, kept inside the destination');
		assert.ok(!fs.readdirSync(dest).some((n) => n.endsWith('.orbit-part')));
		assert.equal(tab.rx, null, 'session closed once every file reached a final state');
		assert.equal(tab.received[0].path, landed);
		assert.equal(tab.transfers[0].state, 'done');
		assert.match(tab.transfers[0].error, /1 of 2/);
	});

	test('same name twice: the second becomes "name (1).ext"', async () => {
		for (let i = 0; i < 2; i++) {
			tab.once('incoming', (p) => tab.decide(p.id, true));
			const d = Buffer.from(`copy ${i}`);
			const prep = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { k: fileDto('k', 'same.txt', d) } } });
			assert.equal((await lsRequest(tab, 'POST', `${API}/upload?sessionId=${prep.json.sessionId}&fileId=k&token=${prep.json.files.k}`, { raw: d })).status, 200);
		}
		assert.equal(fs.readFileSync(path.join(tab.settings.dest, 'same.txt'), 'utf8'), 'copy 0');
		assert.equal(fs.readFileSync(path.join(tab.settings.dest, 'same (1).txt'), 'utf8'), 'copy 1');
	});

	test('more bytes than declared → rejected, nothing written', async () => {
		tab.once('incoming', (p) => tab.decide(p.id, true));
		const d = Buffer.from('short');
		const prep = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { k: fileDto('k', 'grow.bin', d, { sha256: null }) } } });
		const r = await lsRequest(tab, 'POST', `${API}/upload?sessionId=${prep.json.sessionId}&fileId=k&token=${prep.json.files.k}`, { raw: Buffer.alloc(5000, 1) }).catch(() => ({ status: 'reset' }));
		assert.ok(r.status === 400 || r.status === 'reset');
		await until(() => tab.rx === null);
		assert.ok(!fs.existsSync(path.join(tab.settings.dest, 'grow.bin')));
	});

	test('cancel from the sender ends the session and removes partial files', async () => {
		tab.once('incoming', (p) => tab.decide(p.id, true));
		const prep = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { c: fileDto('c', 'cancel-me.bin', Buffer.alloc(10)) } } });
		assert.equal(prep.status, 200);
		assert.equal((await lsRequest(tab, 'POST', `${API}/cancel?sessionId=${prep.json.sessionId}`)).status, 200);
		assert.equal(tab.rx, null);
		assert.equal(tab.transfers[0].state, 'cancelled');
	});

	test('a text message is shown, not saved as a file: 204', async () => {
		tab.once('incoming', (p) => {
			assert.equal(p.text, 'Running 10 minutes late');
			tab.decide(p.id, true);
		});
		const t = Buffer.from('Running 10 minutes late');
		const r = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { m: fileDto('m', 'm.txt', t, { fileType: 'text/plain', preview: t.toString() }) } } });
		assert.equal(r.status, 204);
		assert.equal(tab.received[0].kind, 'text');
		assert.equal(tab.received[0].text, 'Running 10 minutes late');
	});

	test('receive off → 403; known-devices-only needs a proven, remembered fingerprint', async () => {
		tab.updateSettings({ receive: false });
		const body = { info: info(), files: { a: fileDto('a', 'a.txt', Buffer.from('a')) } };
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: body })).status, 403);
		tab.updateSettings({ receive: true, knownOnly: true });
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: body })).status, 403, 'unknown device');
		tab.setKnown(fakeId.fingerprint, true);
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { ...body, info: info({ fingerprint: 'X' }) }, cert: false })).status, 403, 'no certificate, cannot prove it');
		tab.once('incoming', (p) => tab.decide(p.id, false));
		assert.equal((await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: body })).status, 403, 'asked, then declined');
		tab.updateSettings({ knownOnly: false });
		tab.setKnown(fakeId.fingerprint, false);
	});

	test('prepare-upload whose claimed fingerprint differs from its certificate → 403', async () => {
		const r = await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info({ fingerprint: generateIdentity().fingerprint }), files: { a: fileDto('a', 'a.txt', Buffer.from('a')) } } });
		assert.equal(r.status, 403);
	});

	test('"remember this device" on accept marks it known', async () => {
		tab.once('incoming', (p) => tab.decide(p.id, true, { remember: true }));
		const t = Buffer.from('hi');
		await lsRequest(tab, 'POST', `${API}/prepare-upload`, { json: { info: info(), files: { m: fileDto('m', 'm.txt', t, { fileType: 'text/plain', preview: 'hi' }) } } });
		assert.ok(tab.settings.known[fakeId.fingerprint]);
		tab.setKnown(fakeId.fingerprint, false);
	});
});

// ───────────────────────────── control API ─────────────────────────────

describe('control API (127.0.0.1)', () => {
	let tab;
	before(async () => (tab = await makePeer('Control')));
	after(() => tab.stop());

	test('needs X-Orbit-Device and refuses web origins', async () => {
		assert.equal((await control(tab, 'GET', '/state', undefined, {})).status, 403);
		assert.equal((await control(tab, 'GET', '/state', undefined, { 'x-orbit-device': '1', origin: 'https://evil.example' })).status, 403);
		const ok = await control(tab, 'GET', '/state', undefined, { 'x-orbit-device': '1', origin: 'http://127.0.0.1:8787' });
		assert.equal(ok.status, 200);
		assert.equal(ok.json.me.fingerprint, tab.identity.fingerprint);
	});

	test('settings: alias, receive, destination (inside home only)', async () => {
		const r = await control(tab, 'POST', '/settings', { alias: '  Stage left tablet ', receive: false });
		assert.equal(r.status, 200);
		assert.equal(r.json.settings.alias, 'Stage left tablet');
		assert.equal(r.json.settings.receive, false);
		assert.equal((await control(tab, 'POST', '/settings', { dest: '/etc' })).status, 400);
		assert.equal((await control(tab, 'POST', '/settings', { dest: '~/Received' })).status, 200);
		assert.equal(tab.settings.dest, path.join(tab.home, 'Received'));
		assert.equal((await control(tab, 'POST', '/settings', { alias: '' })).status, 400);
		const again = new DropPeer({ home: tab.home, port: 0, controlPort: null, multicast: false, log: quiet });
		assert.equal(again.settings.alias, 'Stage left tablet', 'persisted');
		await control(tab, 'POST', '/settings', { receive: true });
	});

	test('long-poll /state returns as soon as something changes', async () => {
		const v = (await control(tab, 'GET', '/state')).json.version;
		const t0 = Date.now();
		const wait = control(tab, 'GET', `/state?since=${v}&wait=20`);
		setTimeout(() => tab.updateSettings({ alias: 'Changed' }), 150);
		const r = await wait;
		assert.ok(r.json.version > v);
		assert.equal(r.json.settings.alias, 'Changed');
		assert.ok(Date.now() - t0 < 5000);
	});

	test('send refuses paths outside home and unknown devices', async () => {
		assert.equal((await control(tab, 'POST', '/send', { peer: 'NOPE', paths: ['/etc/passwd'] })).status, 404);
		tab.addPeer({ alias: 'X', fingerprint: 'AB', deviceType: 'desktop', port: 1, protocol: 'https' }, '127.0.0.1', { verified: true, via: 'test' });
		assert.equal((await control(tab, 'POST', '/send', { peer: 'AB', paths: ['/etc/passwd'] })).status, 403);
		assert.equal((await control(tab, 'POST', '/send', { peer: 'AB', paths: [] })).status, 400);
	});

	test('connect by address: nothing there → 502', async () => {
		const r = await control(tab, 'POST', '/connect', { host: '127.0.0.1', port: 9 });
		assert.equal(r.status, 502);
	});
});

// ───────────────────────────── end to end: two peers ─────────────────────────────

describe('end to end (loopback)', () => {
	let a, b;
	before(async () => {
		a = await makePeer('Orbit tablet', { deviceType: 'mobile' });
		b = await makePeer("Akash's MacBook Air", { deviceType: 'desktop', deviceModel: 'macOS' });
	});
	after(async () => {
		await a.stop();
		await b.stop();
	});

	test('register by address: both sides learn each other, verified by certificate', async () => {
		const peer = await a.register('127.0.0.1', b.port, 'https', null, 'manual');
		assert.equal(peer.fingerprint, b.identity.fingerprint);
		assert.equal(peer.verified, true);
		assert.equal(peer.alias, "Akash's MacBook Air");
		await until(() => b.peers.get(a.identity.fingerprint)?.verified);
	});

	test('a pinned request to the wrong certificate is refused before anything is sent', async () => {
		await assert.rejects(a.register('127.0.0.1', b.port, 'https', generateIdentity().fingerprint), /does not match/);
	});

	test('files: A sends two files (one in a folder) to B, B accepts, bytes identical', async () => {
		const src = path.join(a.home, 'Pictures');
		fs.mkdirSync(path.join(src, 'Run sheet'), { recursive: true });
		const big = crypto.randomBytes(3 * 1024 * 1024 + 7);
		fs.writeFileSync(path.join(src, 'stage.jpg'), big);
		fs.writeFileSync(path.join(src, 'Run sheet', 'cues.txt'), 'CUE 01 house lights');
		const incoming = new Promise((r) => b.once('incoming', r));
		const x = await a.sendFiles(b.identity.fingerprint, [path.join(src, 'stage.jpg'), path.join(src, 'Run sheet')]);
		const req = await incoming;
		assert.equal(req.count, 2);
		assert.equal(req.from.alias, 'Orbit tablet');
		assert.equal(req.from.verified, true);
		assert.deepEqual(req.files.map((f) => f.fileName).sort(), ['Run sheet/cues.txt', 'stage.jpg']);
		b.decide(req.id, true);
		await until(() => x.state === 'done', 15000);
		assert.equal(x.done, x.total);
		assert.ok(fs.readFileSync(path.join(b.settings.dest, 'stage.jpg')).equals(big));
		assert.equal(fs.readFileSync(path.join(b.settings.dest, 'Run sheet', 'cues.txt'), 'utf8'), 'CUE 01 house lights');
		await until(() => b.transfers[0]?.state === 'done');
		assert.equal(b.received.length, 2);
	});

	test('declined on the other side shows as declined', async () => {
		const f = path.join(a.home, 'one.txt');
		fs.writeFileSync(f, '1');
		b.once('incoming', (p) => b.decide(p.id, false));
		const x = await a.sendFiles(b.identity.fingerprint, [f]);
		await until(() => x.state === 'declined');
	});

	test('a text message from B to A', async () => {
		await until(() => b.peers.get(a.identity.fingerprint));
		a.once('incoming', (p) => a.decide(p.id, true));
		const x = await b.sendText(a.identity.fingerprint, 'Doors open at 18:30');
		await until(() => x.state === 'done');
		assert.equal(a.received[0].text, 'Doors open at 18:30');
	});

	test('the sender cancels mid-transfer: the receiver drops the session and partial file', async () => {
		const f = path.join(a.home, 'huge.bin');
		fs.writeFileSync(f, crypto.randomBytes(40 * 1024 * 1024));
		b.once('incoming', (p) => b.decide(p.id, true));
		const x = await a.sendFiles(b.identity.fingerprint, [f]);
		await until(() => x.state === 'sending' && x.done > 0, 20000);
		a.cancelTransfer(x.id);
		assert.equal(x.state, 'cancelled');
		await until(() => b.rx === null, 5000);
		await sleep(100);
		assert.ok(!fs.existsSync(path.join(b.settings.dest, 'huge.bin')));
		assert.ok(!fs.readdirSync(b.settings.dest).some((n) => n.endsWith('.orbit-part')));
	});

	test('quiet devices are asked again and stay; gone ones drop off after 5 minutes', async () => {
		const live = a.peers.get(b.identity.fingerprint);
		live.lastSeen = Date.now() - 100_000;
		a.addPeer({ alias: 'Gone', fingerprint: 'GONE', deviceType: 'mobile', port: 9, protocol: 'https' }, '127.0.0.1', { verified: true, via: 'test' });
		a.peers.get('GONE').lastSeen = Date.now() - 6 * 60_000;
		a.housekeeping();
		assert.ok(!a.peers.has('GONE'));
		await until(() => Date.now() - a.peers.get(b.identity.fingerprint).lastSeen < 5000);
		assert.ok(!('refreshing' in a.state().peers[0]));
	});

	test('control API end to end: /send, /incoming/:id/accept, /state', async () => {
		const f = path.join(a.home, 'agenda.pdf');
		fs.writeFileSync(f, '%PDF-1.4 agenda');
		const r = await control(a, 'POST', '/send', { peer: b.identity.fingerprint, paths: [f] });
		assert.equal(r.status, 200);
		const st = await until(async () => {
			const s = (await control(b, 'GET', '/state')).json;
			return s.incoming.length ? s : null;
		});
		assert.equal(st.incoming[0].files[0].fileName, 'agenda.pdf');
		assert.equal((await control(b, 'POST', `/incoming/${st.incoming[0].id}/accept`, { remember: true })).status, 200);
		await until(async () => (await control(a, 'GET', '/state')).json.transfers[0].state === 'done');
		assert.ok(fs.existsSync(path.join(b.settings.dest, 'agenda.pdf')));
		assert.ok((await control(b, 'GET', '/state')).json.peers.find((p) => p.fingerprint === a.identity.fingerprint).known);
	});
});

// ───────────────────────────── multicast discovery ─────────────────────────────

describe('multicast discovery', () => {
	test('two peers on the same multicast port find each other by announcement', async (t) => {
		const lan = Object.values(os.networkInterfaces()).flat().some((x) => x && x.family === 'IPv4' && !x.internal);
		if (!lan) return t.skip('no LAN interface for multicast here');
		const mport = 40000 + Math.floor(Math.random() * 20000);
		const a = await makePeer('MA', { multicast: true, multicastPort: mport });
		const b = await makePeer('MB', { multicast: true, multicastPort: mport });
		try {
			b.announce();
			const found = await until(() => a.peers.get(b.identity.fingerprint) && b.peers.get(a.identity.fingerprint), 4000).catch(() => null);
			if (!found) return t.skip('multicast is not routed in this environment');
			assert.equal(a.peers.get(b.identity.fingerprint).verified, true);
		} finally {
			await a.stop();
			await b.stop();
		}
	});
});
