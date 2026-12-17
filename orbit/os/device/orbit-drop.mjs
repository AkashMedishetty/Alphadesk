#!/usr/bin/env node
// Orbit Drop: AirDrop-style sharing for Orbit OS, speaking the open LocalSend protocol v2
// (https://github.com/localsend/protocol), so any nearby phone or computer running LocalSend
// (macOS, Windows, Linux, Android, iOS: free, no account, no pairing) can send to the tablet and
// receive from it.
//
// Runs as user orbit (no root). Two listeners:
//   0.0.0.0:53317   LocalSend: HTTPS with a self-signed certificate (fingerprint = SHA-256 of
//                   the certificate, uppercase hex, as LocalSend expects) + UDP multicast
//                   discovery on 224.0.0.167:53317. Peers' client certificates (mTLS) are
//                   requested, never required; when present they prove the peer's fingerprint.
//   127.0.0.1:8791  control API for the native shell (Drop app, incoming prompt). Same rule as
//                   orbit-device: header `X-Orbit-Device: 1`, and no web origin except the local
//                   Orbit client.
// Received files go to ~/Downloads/Drop after the person on the tablet taps Accept.
// No dependencies: node:https, node:dgram, node:crypto, node:fs.
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

export const PROTOCOL_VERSION = '2.1';
export const MULTICAST_GROUP = '224.0.0.167';
export const DEFAULT_PORT = 53317;
export const DEFAULT_CONTROL_PORT = 8791;
export const DEFAULT_ALIAS = 'Orbit tablet · PurpleHat';
const API = '/api/localsend/v2';
const CLIENT_ORIGINS = new Set(['http://127.0.0.1:8787', 'http://localhost:8787']);
const DECISION_TIMEOUT_MS = 120_000; // a request nobody answers is declined after 2 minutes
const SESSION_IDLE_MS = 90_000; // an accepted session with no upload activity is dropped
const PEER_TTL_MS = 5 * 60_000; // nearby devices not heard from for 5 minutes drop off the list
const PEER_REFRESH_MS = 90_000; // quiet for 90 s: register with it again to see it is still there
const ANNOUNCE_EVERY_MS = 2 * 60_000;
const MAX_FILES = 2000;
const MAX_JSON = 4 << 20; // prepare-upload with text previews can be large-ish
const HASH_LIMIT = 64 << 20; // sha256 is sent for files up to 64 MB (receivers verify it)
const HISTORY = 100;

// ───────────────────────────── identity: self-signed X.509 (DER by hand) ─────────────────────────────

function derLen(n) {
	if (n < 0x80) return Buffer.from([n]);
	const b = [];
	while (n > 0) (b.unshift(n & 0xff), (n = Math.floor(n / 256)));
	return Buffer.from([0x80 | b.length, ...b]);
}
const der = (tag, ...parts) => {
	const body = Buffer.concat(parts);
	return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
};
const seq = (...p) => der(0x30, ...p);
const set = (...p) => der(0x31, ...p);
function derInt(buf) {
	let i = 0;
	while (i < buf.length - 1 && buf[i] === 0) i++;
	buf = buf.subarray(i);
	if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
	return der(0x02, buf);
}
function derOid(s) {
	const p = s.split('.').map(Number);
	const out = [40 * p[0] + p[1]];
	for (const n of p.slice(2)) {
		const s7 = [n & 0x7f];
		for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) s7.unshift(0x80 | (v & 0x7f));
		out.push(...s7);
	}
	return der(0x06, Buffer.from(out));
}
function derTime(d) {
	const p2 = (n) => String(n).padStart(2, '0');
	const y = d.getUTCFullYear();
	const rest = p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()) + 'Z';
	return y < 2050 ? der(0x17, Buffer.from(String(y).slice(2) + rest)) : der(0x18, Buffer.from(String(y) + rest));
}
const toPem = (label, buf) => `-----BEGIN ${label}-----\n${buf.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
export const fingerprintOf = (certDer) => crypto.createHash('sha256').update(certDer).digest('hex').toUpperCase();

/**
 * A new device identity: RSA-2048 key and a self-signed certificate (sha256WithRSAEncryption).
 * Validity is fixed (2024-01-01 … 2049-12-31) rather than "now": the tablet's clock can start in
 * 1970 before orbit-time restores it, and LocalSend rejects certificates outside their validity.
 */
export function generateIdentity(cn = 'Orbit Drop') {
	const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
	const sha256Rsa = seq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
	const name = seq(set(seq(derOid('2.5.4.3'), der(0x0c, Buffer.from(cn, 'utf8')))));
	const serial = crypto.randomBytes(12);
	serial[0] = (serial[0] & 0x7f) | 0x01;
	const tbs = seq(
		der(0xa0, derInt(Buffer.from([2]))), // v3
		derInt(serial),
		sha256Rsa,
		name,
		seq(derTime(new Date(Date.UTC(2024, 0, 1))), derTime(new Date(Date.UTC(2049, 11, 31, 23, 59, 59)))),
		name,
		publicKey.export({ type: 'spki', format: 'der' }),
	);
	const sig = crypto.sign('sha256', tbs, privateKey);
	const certDer = seq(tbs, sha256Rsa, der(0x03, Buffer.concat([Buffer.from([0]), sig])));
	return {
		key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
		cert: toPem('CERTIFICATE', certDer),
		fingerprint: fingerprintOf(certDer),
	};
}

/** Load the identity from `dir` (key.pem + cert.pem), or make and save one on first run. */
export function loadIdentity(dir) {
	const kp = path.join(dir, 'key.pem');
	const cp = path.join(dir, 'cert.pem');
	try {
		const key = fs.readFileSync(kp, 'utf8');
		const cert = fs.readFileSync(cp, 'utf8');
		const x = new crypto.X509Certificate(cert);
		if (!x.checkPrivateKey(crypto.createPrivateKey(key))) throw new Error('key does not match');
		return { key, cert, fingerprint: fingerprintOf(x.raw) };
	} catch {
		const id = generateIdentity();
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		fs.writeFileSync(kp, id.key, { mode: 0o600 });
		fs.writeFileSync(cp, id.cert, { mode: 0o644 });
		return id;
	}
}

// ───────────────────────────── helpers ─────────────────────────────

const MIME = {
	png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', svg: 'image/svg+xml', bmp: 'image/bmp',
	mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', m4v: 'video/mp4',
	mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/opus',
	pdf: 'application/pdf', zip: 'application/zip', json: 'application/json', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html',
	doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	key: 'application/x-iwork-keynote-sffkey', apk: 'application/vnd.android.package-archive',
};
export const mimeOf = (name) => MIME[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';

/**
 * A sender's fileName made safe to write under the destination: no absolute paths, no "..",
 * no control characters. Folder sends keep their relative sub-folders ("Trip/IMG_1.jpg").
 */
export function safeRelPath(name) {
	const parts = String(name ?? '')
		.replace(/\\/g, '/')
		.split('/')
		.map((p) => p.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200))
		.filter((p) => p && p !== '.' && p !== '..');
	return parts.length ? parts.slice(-8).join('/') : 'file';
}

const within = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const normIp = (ip) => String(ip || '').replace(/^::ffff:/, '');
const now = () => Date.now();
const uid = () => crypto.randomUUID();

function readBody(req, limit = MAX_JSON) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let n = 0;
		req.on('data', (c) => {
			n += c.length;
			if (n > limit) {
				reject(Object.assign(new Error('body too large'), { status: 413 }));
				req.destroy();
			} else chunks.push(c);
		});
		req.on('end', () => resolve(Buffer.concat(chunks)));
		req.on('error', reject);
	});
}
async function readJson(req, limit) {
	const raw = await readBody(req, limit);
	if (!raw.length) return {};
	try {
		return JSON.parse(raw.toString('utf8'));
	} catch {
		throw Object.assign(new Error('invalid JSON'), { status: 400 });
	}
}
function reply(res, status, body, headers = {}) {
	if (res.headersSent) return;
	if (body === undefined || status === 204) {
		res.writeHead(status, headers);
		return res.end();
	}
	res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
	res.end(JSON.stringify(body));
}
const fail = (status, message) => Object.assign(new Error(message), { status });

function lanAddresses() {
	const out = [];
	for (const [ifname, list] of Object.entries(os.networkInterfaces())) {
		for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ ifname, address: a.address, netmask: a.netmask });
	}
	return out;
}

async function fileSha256(p) {
	const h = crypto.createHash('sha256');
	for await (const c of fs.createReadStream(p)) h.update(c);
	return h.digest('hex');
}

/** Valid peer info (register / prepare-upload "info") or null. */
function peerInfo(o) {
	if (!o || typeof o !== 'object' || typeof o.alias !== 'string') return null;
	const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
	const port = Number(o.port);
	return {
		alias: o.alias.slice(0, 80) || 'Unknown device',
		version: str(o.version, 16) || '2.0',
		deviceModel: str(o.deviceModel, 60),
		deviceType: ['mobile', 'desktop', 'web', 'headless', 'server'].includes(o.deviceType) ? o.deviceType : 'desktop',
		fingerprint: str(o.fingerprint, 128) || '',
		port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT,
		protocol: o.protocol === 'http' ? 'http' : 'https',
		download: o.download === true,
	};
}

// ───────────────────────────── the peer ─────────────────────────────

/**
 * One LocalSend peer: the HTTPS server (receive), the client (send), multicast discovery, and
 * the local control API. Options (all optional): dir (state), home, dest, port, multicastPort,
 * controlPort (0 = none), multicast (bool), alias, deviceModel, deviceType, roots (paths the
 * control API may send from), host (bind address), log.
 */
export class DropPeer extends EventEmitter {
	constructor(opts = {}) {
		super();
		this.home = opts.home || os.homedir();
		this.dir = opts.dir || path.join(this.home, '.config', 'orbit-drop');
		this.port = opts.port ?? DEFAULT_PORT;
		this.multicastPort = opts.multicastPort ?? DEFAULT_PORT;
		this.controlPort = 'controlPort' in opts ? opts.controlPort : DEFAULT_CONTROL_PORT; // null = no control API
		this.useMulticast = opts.multicast !== false;
		this.host = opts.host || '0.0.0.0';
		this.deviceModel = opts.deviceModel || 'Orbit OS';
		this.deviceType = opts.deviceType || 'mobile';
		this.roots = (opts.roots || [this.home, '/media']).map((r) => path.resolve(r));
		this.log = opts.log || ((...a) => console.log('[drop]', ...a));
		this.decisionTimeout = opts.decisionTimeout || DECISION_TIMEOUT_MS;

		this.identity = loadIdentity(this.dir);
		this.settings = {
			alias: opts.alias || DEFAULT_ALIAS,
			receive: true,
			knownOnly: false,
			dest: opts.dest || path.join(this.home, 'Downloads', 'Drop'),
			known: {}, // fingerprint → {alias, deviceType, deviceModel, at}
		};
		try {
			Object.assign(this.settings, JSON.parse(fs.readFileSync(path.join(this.dir, 'settings.json'), 'utf8')));
		} catch {
			/* first run */
		}
		try {
			this.received = JSON.parse(fs.readFileSync(path.join(this.dir, 'received.json'), 'utf8'));
			if (!Array.isArray(this.received)) this.received = [];
		} catch {
			this.received = [];
		}

		this.peers = new Map(); // fingerprint → peer
		this.pending = null; // the incoming request waiting for Accept / Decline
		this.rx = null; // the accepted incoming session
		this.transfers = []; // newest first, both directions
		this.version = 1;
		this._waiters = new Set();
		this._bumpTimer = null;
		this._timers = [];
		this._joined = new Set();
		this.lastAnnounce = 0;
	}

	// ─── state + change notification (long-poll) ───
	bump(soon) {
		if (soon) {
			if (this._bumpTimer) return;
			this._bumpTimer = setTimeout(() => ((this._bumpTimer = null), this.bump()), 200);
			return;
		}
		this.version++;
		for (const w of this._waiters) w();
		this._waiters.clear();
		this.emit('change', this.version);
	}
	waitChange(since, ms) {
		if (since !== this.version) return Promise.resolve();
		return new Promise((resolve) => {
			const t = setTimeout(done, ms);
			function done() {
				clearTimeout(t);
				resolve();
			}
			this._waiters.add(done);
		});
	}
	saveSettings() {
		fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		fs.writeFileSync(path.join(this.dir, 'settings.json'), JSON.stringify(this.settings, null, 1));
	}
	saveReceived() {
		this.received = this.received.slice(0, HISTORY);
		fs.writeFileSync(path.join(this.dir, 'received.json'), JSON.stringify(this.received));
	}

	get info() {
		return {
			alias: this.settings.alias,
			version: PROTOCOL_VERSION,
			deviceModel: this.deviceModel,
			deviceType: this.deviceType,
			fingerprint: this.identity.fingerprint,
			download: false,
		};
	}
	get registerDto() {
		return { ...this.info, port: this.port, protocol: 'https' };
	}

	state() {
		const t = now();
		return {
			version: this.version,
			me: { ...this.registerDto, addresses: lanAddresses().map((a) => a.address) },
			settings: { alias: this.settings.alias, receive: this.settings.receive, knownOnly: this.settings.knownOnly, dest: this.settings.dest },
			known: Object.entries(this.settings.known).map(([fingerprint, k]) => ({ fingerprint, ...k })),
			peers: [...this.peers.values()]
				.filter((p) => t - p.lastSeen < PEER_TTL_MS)
				.sort((a, b) => a.alias.localeCompare(b.alias))
				.map(({ refreshing, ...p }) => ({ ...p, known: !!this.settings.known[p.fingerprint] })),
			incoming: this.pending ? [this.publicPending()] : [],
			transfers: this.transfers.map((x) => ({ ...x, abort: undefined, files: undefined })),
			received: this.received.slice(0, 50),
		};
	}
	publicPending() {
		const p = this.pending;
		return { id: p.id, at: p.at, from: p.from, files: p.files, count: p.files.length, totalSize: p.totalSize, text: p.text, freeBytes: p.freeBytes, known: !!this.settings.known[p.from.fingerprint] };
	}

	addPeer(info, ip, { verified, via }) {
		if (!info.fingerprint || info.fingerprint.toUpperCase() === this.identity.fingerprint) return null;
		const fp = info.fingerprint.toUpperCase();
		const prev = this.peers.get(fp);
		const p = {
			fingerprint: fp,
			alias: info.alias,
			deviceModel: info.deviceModel,
			deviceType: info.deviceType,
			version: info.version,
			ip: normIp(ip),
			port: info.port,
			protocol: info.protocol,
			verified: verified || !!prev?.verified,
			via,
			lastSeen: now(),
		};
		this.peers.set(fp, p);
		if (this.settings.known[fp]) this.settings.known[fp] = { ...this.settings.known[fp], alias: p.alias, deviceType: p.deviceType, deviceModel: p.deviceModel };
		if (!prev || prev.alias !== p.alias || prev.ip !== p.ip || prev.port !== p.port || prev.verified !== p.verified) this.bump();
		else if (now() - (prev.lastSeen || 0) > 30_000) this.bump(true);
		return p;
	}

	addTransfer(t) {
		const x = { id: uid(), at: now(), done: 0, total: 0, state: 'waiting', error: null, ...t };
		this.transfers = [x, ...this.transfers].slice(0, 20);
		this.bump();
		return x;
	}

	// ─────────────── start / stop ───────────────
	async start() {
		this.server = https.createServer(
			{ key: this.identity.key, cert: this.identity.cert, requestCert: true, rejectUnauthorized: false, requestTimeout: 0, headersTimeout: 30_000, keepAliveTimeout: 10_000 },
			(req, res) => this.handleLocalSend(req, res).catch((e) => this.httpError(res, e)),
		);
		this.server.on('tlsClientError', () => {});
		await new Promise((resolve, reject) => {
			this.server.once('error', reject);
			this.server.listen(this.port, this.host, () => (this.server.off('error', reject), resolve()));
		});
		this.port = this.server.address().port;

		if (this.controlPort !== null) {
			this.control = http.createServer((req, res) => this.handleControl(req, res).catch((e) => this.httpError(res, e)));
			await new Promise((resolve, reject) => {
				this.control.once('error', reject);
				this.control.listen(this.controlPort, '127.0.0.1', () => (this.control.off('error', reject), resolve()));
			});
			this.controlPort = this.control.address().port;
		}
		if (this.useMulticast) await this.startMulticast().catch((e) => this.log('multicast unavailable:', e.message));
		this._timers.push(setInterval(() => this.housekeeping(), 30_000));
		this.log(`"${this.settings.alias}" on https://${this.host}:${this.port} (fingerprint ${this.identity.fingerprint.slice(0, 16)}…)` + (this.control ? `, control on http://127.0.0.1:${this.controlPort}` : ''));
		return this;
	}

	async stop() {
		for (const t of this._timers) clearInterval(t);
		clearTimeout(this._bumpTimer);
		for (const w of this._waiters) w();
		if (this.pending) this.pending.resolve({ accept: false, reason: 'stopping' });
		for (const x of this.transfers) x.abort?.();
		try {
			this.udp?.close();
		} catch {
			/* closed */
		}
		await Promise.all(
			[this.server, this.control].filter(Boolean).map(
				(s) =>
					new Promise((r) => {
						s.close(() => r());
						s.closeAllConnections?.();
					}),
			),
		);
	}

	housekeeping() {
		const t = now();
		let changed = false;
		for (const [fp, p] of this.peers) if (t - p.lastSeen > PEER_TTL_MS) (this.peers.delete(fp), (changed = true));
		// LocalSend devices only announce when they start or refresh: ask the quiet ones directly
		// (a pinned register refreshes them), and re-announce now and then so others refresh us
		for (const p of this.peers.values()) {
			if (t - p.lastSeen > PEER_REFRESH_MS && !p.refreshing) {
				p.refreshing = true;
				this.register(p.ip, p.port, p.protocol, p.protocol === 'https' ? p.fingerprint : null, p.via, 2000)
					.catch(() => {})
					.finally(() => (p.refreshing = false));
			}
		}
		if (t - this.lastAnnounce > ANNOUNCE_EVERY_MS) this.announce();
		if (this.rx && t - this.rx.lastActivity > SESSION_IDLE_MS) {
			this.endSession('failed', 'The sender stopped');
			changed = true;
		}
		if (this.udp) this.joinGroups();
		if (changed) this.bump();
	}

	// ─────────────── multicast discovery ───────────────
	startMulticast() {
		return new Promise((resolve, reject) => {
			const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
			s.once('error', reject);
			s.on('message', (msg, rinfo) => this.onMulticast(msg, rinfo));
			s.bind(this.multicastPort, () => {
				s.off('error', reject);
				s.on('error', (e) => this.log('udp:', e.message));
				this.udp = s;
				try {
					s.setMulticastTTL(4);
					s.setMulticastLoopback(true);
				} catch {
					/* best effort */
				}
				this.joinGroups();
				this.announce();
				resolve();
			});
		});
	}
	joinGroups() {
		const addrs = lanAddresses().map((a) => a.address);
		for (const a of addrs) {
			if (this._joined.has(a)) continue;
			try {
				this.udp.addMembership(MULTICAST_GROUP, a);
				this._joined.add(a);
			} catch {
				/* interface not ready */
			}
		}
		if (!addrs.length && !this._joined.has('*')) {
			try {
				this.udp.addMembership(MULTICAST_GROUP);
				this._joined.add('*');
			} catch {
				/* no multicast route yet */
			}
		}
	}
	/** Send our announcement (a short burst, as LocalSend does) on every LAN interface. */
	announce() {
		if (!this.udp) return;
		this.lastAnnounce = now();
		const msg = Buffer.from(JSON.stringify({ ...this.registerDto, announce: true }));
		const send = () => {
			if (!this.udp) return;
			const addrs = lanAddresses().map((a) => a.address);
			for (const a of addrs.length ? addrs : [null]) {
				try {
					if (a) this.udp.setMulticastInterface(a);
					this.udp.send(msg, this.multicastPort, MULTICAST_GROUP, () => {});
				} catch {
					/* interface went away */
				}
			}
		};
		send();
		const t1 = setTimeout(send, 400);
		const t2 = setTimeout(send, 1500);
		t1.unref?.();
		t2.unref?.();
	}
	async onMulticast(buf, rinfo) {
		let m;
		try {
			m = JSON.parse(buf.toString('utf8'));
		} catch {
			return;
		}
		const info = peerInfo(m);
		if (!info || !info.fingerprint || info.fingerprint.toUpperCase() === this.identity.fingerprint) return;
		if (m.announce === false) {
			// legacy UDP answer to our announcement: unverified until it answers a register
			this.addPeer(info, rinfo.address, { verified: false, via: 'multicast' });
			return;
		}
		// an announcement: answer by registering over HTTP(S), pinned to the announced fingerprint
		try {
			await this.register(rinfo.address, info.port, info.protocol, info.fingerprint);
		} catch {
			// fallback (protocol 3.1): answer on multicast and keep it as an unverified peer
			this.addPeer(info, rinfo.address, { verified: false, via: 'multicast' });
			try {
				this.udp?.send(Buffer.from(JSON.stringify({ ...this.registerDto, announce: false })), this.multicastPort, MULTICAST_GROUP, () => {});
			} catch {
				/* ignore */
			}
		}
	}

	/** POST /register to a peer; on success it is a nearby device (verified when over HTTPS). */
	async register(host, port, protocol = 'https', expectFp = null, via = 'register', timeout = 2500) {
		const r = await this.request({ ip: host, port, protocol, fingerprint: expectFp }, 'POST', `${API}/register`, { json: this.registerDto, timeout });
		if (r.status !== 200 || !r.json) throw fail(r.status || 502, 'register failed');
		const info = peerInfo({ ...r.json, port, protocol });
		if (!info) throw fail(502, 'bad register answer');
		if (r.certFp) info.fingerprint = r.certFp; // the certificate, not the body, identifies the peer
		return this.addPeer(info, host, { verified: !!r.certFp, via });
	}

	/** Refresh: announce, re-register the devices we know, and (deep) sweep the /24 subnets. */
	async scan({ deep = false } = {}) {
		this.announce();
		const known = [...this.peers.values()];
		await Promise.allSettled(known.map((p) => this.register(p.ip, p.port, p.protocol, p.protocol === 'https' ? p.fingerprint : null, p.via, 1500)));
		if (!deep) return;
		const targets = [];
		for (const { address, netmask } of lanAddresses()) {
			if (netmask !== '255.255.255.0' && !netmask.startsWith('255.255.')) continue;
			const base = address.split('.').slice(0, 3).join('.');
			for (let i = 1; i < 255; i++) if (`${base}.${i}` !== address) targets.push(`${base}.${i}`);
		}
		const queue = targets.slice(0, 1024);
		const worker = async () => {
			while (queue.length) {
				const ip = queue.shift();
				await this.register(ip, DEFAULT_PORT, 'https', null, 'scan', 700).catch(() => {});
			}
		};
		await Promise.all(Array.from({ length: 48 }, worker));
	}

	// ─────────────── outgoing HTTP(S) to a peer ───────────────
	/** Open a TLS socket to the peer with our certificate as client certificate (mTLS); pin when `expectFp`. */
	tlsConnect(ip, port, expectFp, timeout) {
		return new Promise((resolve, reject) => {
			const sock = tls.connect({ host: ip, port, key: this.identity.key, cert: this.identity.cert, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] });
			const t = setTimeout(() => (sock.destroy(), reject(fail(504, 'connection timed out'))), timeout);
			sock.once('error', (e) => (clearTimeout(t), reject(e)));
			sock.once('secureConnect', () => {
				clearTimeout(t);
				const c = sock.getPeerCertificate(false);
				const fp = c?.raw ? fingerprintOf(c.raw) : null;
				if (expectFp && fp !== String(expectFp).toUpperCase()) {
					sock.destroy();
					return reject(fail(495, 'certificate does not match this device'));
				}
				resolve({ sock, fp });
			});
		});
	}
	/**
	 * One request to a peer. `json` sends a JSON body, `raw` a Buffer, `file` streams
	 * {path, size, type, onProgress}; `timeout` limits connecting and (unless `waitAnswer`) the
	 * whole exchange.
	 */
	async request(peer, method, p, { json, raw, type, file, timeout = 10_000, waitAnswer = false, onRequest } = {}) {
		const headers = {};
		let body = null;
		if (json !== undefined) {
			body = Buffer.from(JSON.stringify(json));
			headers['content-type'] = 'application/json';
			headers['content-length'] = body.length;
		} else if (raw) {
			body = raw;
			headers['content-type'] = type || 'application/octet-stream';
			headers['content-length'] = body.length;
		} else if (file) {
			headers['content-type'] = file.type || 'application/octet-stream';
			headers['content-length'] = file.size;
		} else headers['content-length'] = 0;
		const https_ = peer.protocol !== 'http';
		let certFp = null;
		let sock = null;
		if (https_) ({ sock, fp: certFp } = await this.tlsConnect(peer.ip, peer.port, peer.fingerprint, Math.min(timeout, 8000)));
		return new Promise((resolve, reject) => {
			const opts = { host: peer.ip, port: peer.port, method, path: p, headers };
			if (sock) opts.createConnection = () => sock; // no agent: this socket only
			else opts.agent = false;
			// over our already-verified TLS socket, plain http.request is the HTTP layer
			const req = http.request(opts, (res) => {
				const chunks = [];
				res.on('data', (c) => chunks.push(c));
				res.on('end', () => {
					clearTimeout(timer);
					const buf = Buffer.concat(chunks);
					let parsed = null;
					try {
						parsed = buf.length ? JSON.parse(buf.toString('utf8')) : null;
					} catch {
						/* not JSON */
					}
					resolve({ status: res.statusCode, json: parsed, text: buf.toString('utf8').slice(0, 300), certFp });
				});
				res.on('error', reject);
			});
			const timer = waitAnswer ? null : setTimeout(() => req.destroy(fail(504, 'timed out')), timeout);
			req.on('error', (e) => (clearTimeout(timer), reject(e)));
			onRequest?.(req);
			if (body) req.end(body);
			else if (file) {
				const rs = fs.createReadStream(file.path);
				let sent = 0;
				rs.on('data', (c) => {
					sent += c.length;
					file.onProgress?.(c.length, sent);
				});
				rs.on('error', (e) => req.destroy(e));
				rs.pipe(req);
			} else req.end();
		});
	}

	// ─────────────── send (client side) ───────────────
	resolvePeer(fp) {
		const p = this.peers.get(String(fp || '').toUpperCase());
		if (!p) throw fail(404, 'That device is no longer nearby');
		return p;
	}
	async collectFiles(paths) {
		if (!Array.isArray(paths) || !paths.length) throw fail(400, 'No files chosen');
		const out = [];
		const add = async (abs, rel) => {
			if (out.length >= MAX_FILES) throw fail(400, 'Too many files');
			const st = await fsp.stat(abs);
			if (st.isDirectory()) {
				for (const e of (await fsp.readdir(abs)).sort()) if (!e.startsWith('.')) await add(path.join(abs, e), `${rel}/${e}`);
			} else if (st.isFile()) out.push({ path: abs, name: rel, size: st.size, mtime: st.mtime });
		};
		for (const p0 of paths) {
			const abs = path.resolve(String(p0));
			if (!this.roots.some((r) => within(abs, r))) throw fail(403, 'Only files in your home folder or on a USB drive can be sent');
			await add(abs, path.basename(abs)).catch((e) => {
				throw e.status ? e : fail(404, `Cannot read ${path.basename(abs)}`);
			});
		}
		if (!out.length) throw fail(400, 'Nothing to send in that folder');
		return out;
	}

	/** Send files (paths) to a nearby peer. Resolves with the transfer once it has started. */
	async sendFiles(fp, paths) {
		const peer = this.resolvePeer(fp);
		const list = await this.collectFiles(paths);
		const files = {};
		const byId = new Map();
		for (const f of list) {
			const id = uid();
			const dto = { id, fileName: f.name, size: f.size, fileType: mimeOf(f.name), sha256: null, preview: null, metadata: { modified: f.mtime.toISOString() } };
			files[id] = dto;
			byId.set(id, f);
		}
		const total = list.reduce((s, f) => s + f.size, 0);
		const x = this.addTransfer({ direction: 'out', peer: peer.alias, peerType: peer.deviceType, peerModel: peer.deviceModel, name: list.length === 1 ? path.basename(list[0].name) : `${list.length} files`, count: list.length, total, state: 'preparing' });
		this.runSend(x, peer, files, byId).catch((e) => this.finishTransfer(x, 'failed', e.message || String(e)));
		return x;
	}
	/** Send a text message (LocalSend shows it as a message: a text/plain file with a preview). */
	async sendText(fp, text) {
		const peer = this.resolvePeer(fp);
		text = String(text ?? '');
		if (!text.trim()) throw fail(400, 'Nothing to send');
		if (text.length > 100_000) throw fail(400, 'Text is too long');
		const id = uid();
		const bytes = Buffer.from(text, 'utf8');
		const files = { [id]: { id, fileName: `${id}.txt`, size: bytes.length, fileType: 'text/plain', sha256: crypto.createHash('sha256').update(bytes).digest('hex'), preview: text } };
		const x = this.addTransfer({ direction: 'out', peer: peer.alias, peerType: peer.deviceType, peerModel: peer.deviceModel, name: text.length > 60 ? text.slice(0, 57) + '…' : text, count: 1, total: bytes.length, state: 'waiting', kind: 'text' });
		this.runSend(x, peer, files, new Map([[id, { bytes }]])).catch((e) => this.finishTransfer(x, 'failed', e.message || String(e)));
		return x;
	}
	async runSend(x, peer, files, byId) {
		let aborted = false;
		let current = null;
		let sessionId = null;
		x.abort = () => {
			aborted = true;
			current?.destroy(fail(499, 'cancelled'));
			if (sessionId) this.request(peer, 'POST', `${API}/cancel?sessionId=${encodeURIComponent(sessionId)}`, { timeout: 3000 }).catch(() => {});
			this.finishTransfer(x, 'cancelled');
		};
		// checksums let the receiver verify each file (skipped for very large files: reading them twice is slow here)
		for (const [id, dto] of Object.entries(files)) {
			const f = byId.get(id);
			if (f.path && f.size <= HASH_LIMIT) dto.sha256 = await fileSha256(f.path);
			if (aborted) return;
		}
		x.state = 'waiting';
		this.bump();
		const prep = await this.request(peer, 'POST', `${API}/prepare-upload`, { json: { info: this.registerDto, files }, timeout: 8000, waitAnswer: true, onRequest: (r) => (current = r) });
		if (aborted) return;
		if (prep.status === 204) return this.finishTransfer(x, 'done'); // nothing to transfer (e.g. a message shown)
		if (prep.status === 403) return this.finishTransfer(x, 'declined', 'Declined');
		if (prep.status === 409) return this.finishTransfer(x, 'failed', 'That device is busy with another transfer');
		if (prep.status === 401) return this.finishTransfer(x, 'failed', 'That device asks for a PIN. Turn off "Require PIN" in its LocalSend settings.');
		if (prep.status === 429) return this.finishTransfer(x, 'failed', 'That device is getting too many requests');
		if (prep.status !== 200 || !prep.json?.sessionId) return this.finishTransfer(x, 'failed', `That device answered ${prep.status}`);
		sessionId = String(prep.json.sessionId);
		const tokens = prep.json.files || {};
		x.state = 'sending';
		x.total = Object.keys(tokens).reduce((s, id) => s + (files[id]?.size || 0), 0);
		this.bump();
		for (const [id, token] of Object.entries(tokens)) {
			if (aborted) return;
			const f = byId.get(id);
			if (!f) continue;
			const q = `sessionId=${encodeURIComponent(sessionId)}&fileId=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`;
			let r;
			if (f.bytes) {
				r = await this.request(peer, 'POST', `${API}/upload?${q}`, { raw: f.bytes, type: 'text/plain', timeout: 30_000, onRequest: (req) => (current = req) });
				x.done += f.bytes.length;
			} else {
				r = await this.request(peer, 'POST', `${API}/upload?${q}`, {
					file: { path: f.path, size: f.size, type: files[id].fileType, onProgress: (n) => ((x.done += n), this.bump(true)) },
					waitAnswer: true,
					timeout: 8000,
					onRequest: (req) => (current = req),
				});
			}
			if (aborted) return;
			if (r.status === 422) return this.finishTransfer(x, 'failed', `${path.basename(files[id].fileName)} arrived damaged`);
			if (r.status !== 200 && r.status !== 204) return this.finishTransfer(x, 'failed', `That device stopped the transfer (${r.status})`);
		}
		this.finishTransfer(x, 'done');
	}
	finishTransfer(x, state, error = null) {
		if (['done', 'declined', 'failed', 'cancelled'].includes(x.state)) return;
		x.state = state;
		x.error = error;
		x.finishedAt = now();
		x.abort = undefined;
		if (state === 'done') x.done = x.total;
		this.bump();
		this.emit('transfer', x);
	}
	cancelTransfer(id) {
		const x = this.transfers.find((t) => t.id === id);
		if (!x) throw fail(404, 'No such transfer');
		if (x.direction === 'in' && this.rx?.transferId === id) {
			this.endSession('cancelled');
			return;
		}
		if (x.abort) x.abort();
		else this.finishTransfer(x, 'cancelled');
	}

	// ─────────────── receive (server side) ───────────────
	clientFp(req) {
		try {
			const c = req.socket.getPeerCertificate?.(false);
			return c?.raw ? fingerprintOf(c.raw) : null;
		} catch {
			return null;
		}
	}

	async handleLocalSend(req, res) {
		const url = new URL(req.url, 'https://x');
		const ip = normIp(req.socket.remoteAddress);
		const route = url.pathname.replace(/\/+$/, '');
		if (route === `${API}/info` && req.method === 'GET') return reply(res, 200, this.info);
		if (req.method !== 'POST') return reply(res, 404, { message: 'Not found' });
		switch (route) {
			case `${API}/register`: {
				const info = peerInfo(await readJson(req, 64 << 10));
				if (!info) throw fail(400, 'Invalid body');
				const certFp = this.clientFp(req);
				// a client certificate proves the fingerprint; without one it is only a claim
				if (certFp && info.fingerprint && certFp !== info.fingerprint.toUpperCase()) this.log(`register from ${ip}: fingerprint does not match its certificate`);
				else {
					if (certFp) info.fingerprint = certFp;
					const peer = this.addPeer(info, ip, { verified: !!certFp, via: 'register' });
					// learn whether we can reach it back (the protocol's two-way discovery)
					if (peer && !peer.verified && info.protocol === 'https') this.register(ip, info.port, 'https', info.fingerprint).catch(() => {});
				}
				return reply(res, 200, this.info);
			}
			case `${API}/prepare-upload`:
				return this.prepareUpload(req, res, ip);
			case `${API}/upload`:
				return this.upload(req, res, ip, url.searchParams);
			case `${API}/cancel`: {
				const sid = url.searchParams.get('sessionId');
				if (this.rx && this.rx.ip === ip && (!sid || this.rx.sessionId === sid)) this.endSession('cancelled', 'The sender cancelled');
				else if (this.pending && this.pending.ip === ip) this.pending.resolve({ accept: false, reason: 'cancelled' });
				return reply(res, 200);
			}
			case `${API}/prepare-download`:
				return reply(res, 403, { message: 'Download API is not active' });
			default:
				return reply(res, 404, { message: 'Not found' });
		}
	}

	async prepareUpload(req, res, ip) {
		const body = await readJson(req);
		const info = peerInfo(body.info);
		if (!info || !body.files || typeof body.files !== 'object') throw fail(400, 'Invalid body');
		const entries = Object.entries(body.files);
		if (!entries.length || entries.length > MAX_FILES) throw fail(400, 'Invalid body');
		const files = [];
		for (const [key, f] of entries) {
			const size = Number(f?.size);
			if (!f || typeof f.fileName !== 'string' || !Number.isSafeInteger(size) || size < 0) throw fail(400, 'Invalid body');
			files.push({
				id: String(f.id ?? key).slice(0, 128),
				fileName: f.fileName.slice(0, 1000),
				size,
				fileType: typeof f.fileType === 'string' ? f.fileType.slice(0, 120) : 'application/octet-stream',
				sha256: typeof f.sha256 === 'string' && /^[0-9a-fA-F]{64}$/.test(f.sha256) ? f.sha256.toLowerCase() : null,
				preview: typeof f.preview === 'string' && f.preview.length <= 200_000 ? f.preview : null,
			});
		}
		const certFp = this.clientFp(req);
		if (certFp && info.fingerprint && certFp !== info.fingerprint.toUpperCase()) throw fail(403, 'Fingerprint does not match the certificate');
		const fingerprint = (certFp || info.fingerprint || '').toUpperCase();
		const verified = !!certFp;
		if (fingerprint === this.identity.fingerprint) throw fail(403, 'Rejected');
		if (!this.settings.receive) throw fail(403, 'Rejected');
		if (this.settings.knownOnly && !(verified && this.settings.known[fingerprint])) throw fail(403, 'Rejected');
		if (this.pending || this.rx) throw fail(409, 'Blocked by another session');
		if (fingerprint) this.addPeer({ ...info, fingerprint }, ip, { verified, via: 'register' });

		const isText = files.length === 1 && files[0].preview !== null && /^text\//.test(files[0].fileType);
		const totalSize = files.reduce((s, f) => s + f.size, 0);
		let freeBytes = null;
		try {
			fs.mkdirSync(this.settings.dest, { recursive: true });
			const st = fs.statfsSync(this.settings.dest);
			freeBytes = st.bavail * st.bsize;
		} catch {
			/* unknown */
		}
		const decision = await new Promise((resolve) => {
			const timer = setTimeout(() => resolve({ accept: false, reason: 'timeout' }), this.decisionTimeout);
			const onClose = () => resolve({ accept: false, reason: 'gone' });
			res.on('close', onClose);
			this.pending = {
				id: uid(),
				at: now(),
				ip,
				from: { alias: info.alias, deviceModel: info.deviceModel, deviceType: info.deviceType, fingerprint, verified },
				files: files.map(({ id, fileName, size, fileType }) => ({ id, fileName, size, fileType })),
				totalSize,
				freeBytes,
				text: isText ? files[0].preview : null,
				resolve: (d) => {
					clearTimeout(timer);
					res.off('close', onClose);
					resolve(d);
				},
			};
			this.bump();
			this.emit('incoming', this.publicPending());
		});
		const p = this.pending;
		this.pending = null;
		this.bump();
		if (!decision.accept) {
			if (decision.reason === 'gone') return;
			throw fail(403, decision.reason === 'cancelled' ? 'Cancelled by sender' : 'Rejected');
		}
		if (decision.remember && fingerprint) {
			this.settings.known[fingerprint] = { alias: info.alias, deviceType: info.deviceType, deviceModel: info.deviceModel, at: now() };
			this.saveSettings();
		}
		if (isText) {
			this.received.unshift({ id: uid(), at: now(), from: info.alias, fromType: info.deviceType, kind: 'text', text: files[0].preview, size: files[0].size });
			this.saveReceived();
			this.bump();
			this.emit('received', this.received[0]);
			return reply(res, 204);
		}
		const accepted = files.filter((f) => !decision.fileIds || decision.fileIds.includes(f.id));
		if (!accepted.length) return reply(res, 204);
		const sessionId = uid();
		const x = this.addTransfer({ direction: 'in', peer: info.alias, peerType: info.deviceType, peerModel: info.deviceModel, name: accepted.length === 1 ? path.basename(safeRelPath(accepted[0].fileName)) : `${accepted.length} files`, count: accepted.length, total: accepted.reduce((s, f) => s + f.size, 0), state: 'receiving' });
		this.rx = {
			sessionId,
			ip,
			from: p.from,
			transferId: x.id,
			lastActivity: now(),
			reserved: new Set(),
			reqs: new Set(),
			files: new Map(accepted.map((f) => [f.id, { ...f, token: uid(), status: 'pending', received: 0, path: null, tmp: null }])),
		};
		const tokens = {};
		for (const [id, f] of this.rx.files) tokens[id] = f.token;
		return reply(res, 200, { sessionId, files: tokens });
	}

	/** A free destination for `rel` under the destination folder: "name (1).ext" when taken. */
	targetFor(rel) {
		const dest = path.resolve(this.settings.dest);
		let target = path.resolve(dest, rel);
		if (!within(target, dest) || target === dest) target = path.join(dest, 'file');
		const dir = path.dirname(target);
		const ext = path.extname(target);
		const stem = path.basename(target, ext);
		for (let i = 1; fs.existsSync(target) || this.rx?.reserved.has(target); i++) target = path.join(dir, `${stem} (${i})${ext}`);
		this.rx?.reserved.add(target);
		return target;
	}

	async upload(req, res, ip, q) {
		const sessionId = q.get('sessionId');
		const fileId = q.get('fileId');
		const token = q.get('token');
		if (!sessionId || !fileId || !token) throw fail(400, 'Missing parameters');
		const s = this.rx;
		if (!s) throw fail(403, 'No session');
		if (s.sessionId !== sessionId) throw fail(409, 'Blocked by another session');
		if (s.ip !== ip) throw fail(403, 'Invalid token or IP address');
		const f = s.files.get(fileId);
		if (!f || f.token !== token) throw fail(403, 'Invalid token or IP address');
		if (f.status === 'done' || f.status === 'receiving') throw fail(409, 'Already received');
		const x = this.transfers.find((t) => t.id === s.transferId);
		f.path = this.targetFor(safeRelPath(f.fileName));
		f.tmp = `${f.path}.orbit-part`;
		f.status = 'receiving';
		s.reqs.add(req);
		req.on('close', () => s.reqs.delete(req));
		await fsp.mkdir(path.dirname(f.path), { recursive: true });
		const hash = crypto.createHash('sha256');
		const out = fs.createWriteStream(f.tmp, { mode: 0o644 });
		let n = 0;
		let tooBig = false;
		const ok = await new Promise((resolve) => {
			const finish = (v) => resolve(v);
			req.on('data', (c) => {
				n += c.length;
				s.lastActivity = now();
				if (n > f.size) {
					tooBig = true;
					req.unpipe(out);
					req.destroy();
					return finish(false);
				}
				hash.update(c);
				if (x) x.done += c.length;
				this.bump(true);
			});
			req.on('aborted', () => finish(false));
			req.on('error', () => finish(false));
			out.on('error', () => finish(false));
			out.on('finish', () => finish(true));
			req.pipe(out);
		});
		await new Promise((r) => (out.writableFinished || out.destroyed ? r() : out.end(r)));
		if (this.rx !== s || f.status !== 'receiving') {
			// cancelled meanwhile
			await fsp.rm(f.tmp, { force: true });
			return reply(res, 409, { message: 'Cancelled' });
		}
		const digest = hash.digest('hex');
		let status = 200;
		if (!ok || tooBig || n !== f.size) status = tooBig ? 400 : 500;
		else if (f.sha256 && digest !== f.sha256) status = 422;
		if (status !== 200) {
			await fsp.rm(f.tmp, { force: true });
			f.status = 'failed';
			if (x) x.done = Math.max(0, x.done - n);
			s.reserved.delete(f.path);
			this.checkSessionDone();
			return reply(res, status, { message: status === 422 ? 'Checksum mismatch' : 'Upload failed' });
		}
		await fsp.rename(f.tmp, f.path);
		f.status = 'done';
		f.received = n;
		this.checkSessionDone();
		return reply(res, 200);
	}

	checkSessionDone() {
		const s = this.rx;
		if (!s) return;
		const files = [...s.files.values()];
		if (files.some((f) => f.status === 'pending' || f.status === 'receiving')) return this.bump(true);
		const done = files.filter((f) => f.status === 'done');
		this.endSession(done.length === files.length ? 'done' : done.length ? 'partial' : 'failed', done.length === files.length ? null : `${files.length - done.length} of ${files.length} files did not arrive`);
	}

	endSession(state, error = null) {
		const s = this.rx;
		if (!s) return;
		this.rx = null;
		for (const r of s.reqs) r.destroy();
		for (const f of s.files.values()) {
			if (f.status === 'receiving' || f.status === 'pending') {
				f.status = state === 'cancelled' ? 'cancelled' : 'failed';
				if (f.tmp) fs.rmSync(f.tmp, { force: true });
			}
		}
		const done = [...s.files.values()].filter((f) => f.status === 'done');
		for (const f of done.reverse()) {
			this.received.unshift({ id: uid(), at: now(), from: s.from.alias, fromType: s.from.deviceType, kind: 'file', name: path.basename(f.path), path: f.path, size: f.received, fileType: f.fileType });
		}
		if (done.length) this.saveReceived();
		const x = this.transfers.find((t) => t.id === s.transferId);
		if (x) this.finishTransfer(x, state === 'partial' ? 'done' : state, error);
		this.bump();
		if (done.length) this.emit('received', { from: s.from.alias, count: done.length });
	}

	decide(id, accept, { fileIds, remember } = {}) {
		if (!this.pending || this.pending.id !== id) throw fail(404, 'That request is no longer waiting');
		if (accept && this.pending.freeBytes !== null && this.pending.totalSize > this.pending.freeBytes) throw fail(507, 'Not enough space on the tablet');
		this.pending.resolve({ accept, fileIds: Array.isArray(fileIds) ? fileIds.map(String) : null, remember: !!remember });
	}

	// ─────────────── settings ───────────────
	updateSettings(b) {
		const s = this.settings;
		if (b.alias !== undefined) {
			const a = String(b.alias).trim().slice(0, 60);
			if (!a) throw fail(400, 'The name cannot be empty');
			s.alias = a;
		}
		if (b.receive !== undefined) s.receive = !!b.receive;
		if (b.knownOnly !== undefined) s.knownOnly = !!b.knownOnly;
		if (b.dest !== undefined) {
			const d = path.resolve(String(b.dest).replace(/^~(?=$|\/)/, this.home));
			if (!this.roots.some((r) => within(d, r))) throw fail(400, 'Choose a folder in your home folder or on a USB drive');
			fs.mkdirSync(d, { recursive: true });
			s.dest = d;
		}
		this.saveSettings();
		if (b.alias !== undefined) this.announce();
		this.bump();
	}
	setKnown(fp, known) {
		fp = String(fp || '').toUpperCase();
		if (!fp) throw fail(400, 'fingerprint required');
		if (known) {
			const p = this.peers.get(fp);
			this.settings.known[fp] = { alias: p?.alias || this.settings.known[fp]?.alias || 'Device', deviceType: p?.deviceType || null, deviceModel: p?.deviceModel || null, at: now() };
		} else delete this.settings.known[fp];
		this.saveSettings();
		this.bump();
	}

	// ─────────────── control API (127.0.0.1, for the native shell) ───────────────
	async handleControl(req, res) {
		const origin = req.headers.origin;
		const fromClient = origin && CLIENT_ORIGINS.has(origin);
		const cors = fromClient ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
		if (req.method === 'OPTIONS') {
			if (!fromClient) return reply(res, 403, { error: 'origin not allowed' });
			res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, x-orbit-device', 'access-control-max-age': '600' });
			return res.end();
		}
		if (origin && !fromClient) return reply(res, 403, { error: 'origin not allowed' });
		if (req.headers['x-orbit-device'] !== '1') return reply(res, 403, { error: 'missing X-Orbit-Device header' }, cors);
		const url = new URL(req.url, 'http://127.0.0.1');
		const p = url.pathname;
		const ok = (body) => reply(res, 200, body ?? { ok: true }, cors);
		try {
			if (req.method === 'GET') {
				if (p === '/state') {
					const since = Number(url.searchParams.get('since') || 0);
					const wait = Math.min(Number(url.searchParams.get('wait') || 0), 30) * 1000;
					if (wait > 0) {
						let closed = false;
						res.on('close', () => (closed = true));
						await this.waitChange(since, wait);
						if (closed) return;
					}
					return ok(this.state());
				}
				if (p === '/peers') return ok({ peers: this.state().peers });
				return reply(res, 404, { error: 'not found' }, cors);
			}
			if (req.method !== 'POST') return reply(res, 404, { error: 'not found' }, cors);
			const b = await readJson(req, 256 << 10);
			let m;
			if (p === '/scan') {
				const job = this.scan({ deep: !!b.deep });
				if (b.deep) await job;
				return ok();
			}
			if (p === '/connect') {
				const host = String(b.host || '').trim();
				if (!/^[0-9a-zA-Z.:-]{1,253}$/.test(host)) throw fail(400, 'Enter an IP address');
				const peer = await this.register(host, Number(b.port) || DEFAULT_PORT, b.protocol === 'http' ? 'http' : 'https', null, 'manual', 4000).catch((e) => {
					throw fail(502, `No LocalSend device answered at ${host}${e.message ? '' : ''}`);
				});
				return ok({ peer });
			}
			if (p === '/send') return ok({ transfer: { ...(await this.sendFiles(b.peer, b.paths)), abort: undefined } });
			if (p === '/send-text') return ok({ transfer: { ...(await this.sendText(b.peer, b.text)), abort: undefined } });
			if ((m = /^\/incoming\/([\w-]+)\/(accept|decline)$/.exec(p))) {
				this.decide(m[1], m[2] === 'accept', b);
				return ok();
			}
			if ((m = /^\/transfers\/([\w-]+)\/cancel$/.exec(p))) {
				this.cancelTransfer(m[1]);
				return ok();
			}
			if (p === '/transfers/clear') {
				this.transfers = this.transfers.filter((t) => !['done', 'declined', 'failed', 'cancelled'].includes(t.state));
				this.bump();
				return ok();
			}
			if (p === '/settings') {
				this.updateSettings(b);
				return ok({ settings: this.state().settings });
			}
			if (p === '/known') {
				this.setKnown(b.fingerprint, b.known !== false);
				return ok();
			}
			if (p === '/received/clear') {
				this.received = [];
				this.saveReceived();
				this.bump();
				return ok();
			}
			if (p === '/received/remove') {
				this.received = this.received.filter((r) => r.id !== b.id);
				this.saveReceived();
				this.bump();
				return ok();
			}
			return reply(res, 404, { error: 'not found' }, cors);
		} catch (e) {
			return reply(res, e.status && e.status < 600 ? e.status : 500, { error: e.message || String(e) }, cors);
		}
	}

	httpError(res, e) {
		if (!e.status) this.log('error:', e?.stack || e);
		const status = e.status && e.status < 600 ? e.status : 500;
		reply(res, status, { message: e.message || 'Unknown error' });
	}
}

// ───────────────────────────── main ─────────────────────────────

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const env = process.env;
	const home = env.HOME || os.homedir();
	const peer = new DropPeer({
		home,
		dir: env.ORBIT_DROP_DIR || path.join(home, '.config', 'orbit-drop'),
		dest: env.ORBIT_DROP_DEST || undefined,
		port: Number(env.ORBIT_DROP_PORT || DEFAULT_PORT),
		multicastPort: Number(env.ORBIT_DROP_MULTICAST_PORT || DEFAULT_PORT),
		controlPort: Number(env.ORBIT_DROP_CONTROL_PORT || DEFAULT_CONTROL_PORT),
		multicast: env.ORBIT_DROP_MULTICAST !== '0',
		alias: env.ORBIT_DROP_ALIAS || undefined,
		deviceModel: env.ORBIT_DROP_MODEL || undefined,
		deviceType: env.ORBIT_DROP_TYPE || undefined,
		roots: env.ORBIT_DROP_ROOTS ? env.ORBIT_DROP_ROOTS.split(':') : undefined,
	});
	peer.on('incoming', (p) => peer.log(`request from "${p.from.alias}" (${p.from.verified ? 'verified' : 'unverified'}): ${p.count} item(s), ${p.totalSize} bytes`));
	peer.on('transfer', (x) => peer.log(`${x.direction === 'in' ? 'from' : 'to'} "${x.peer}": ${x.state}${x.error ? ` (${x.error})` : ''}`));
	await peer.start();
	const bye = () => peer.stop().then(() => process.exit(0));
	process.on('SIGTERM', bye);
	process.on('SIGINT', bye);
}
