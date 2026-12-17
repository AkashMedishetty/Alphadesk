#!/usr/bin/env node
// Orbit OS device service: the tablet's own controls for the Orbit client.
//
// Listens on 127.0.0.1:8790 only. Runs as root (backlight, NetworkManager, reboot), so every
// request must carry the header `X-Orbit-Device: 1` (a custom header forces a CORS preflight)
// and come from an allowed origin:
//   http://127.0.0.1:8787  the Orbit client (everything)
//   chrome-extension://…      the WhatsApp panel extension's "◀ Orbit" button (its background
//                              script makes the call: Chromium's Local Network Access rules
//                              block web.whatsapp.com itself from reaching 127.0.0.1)
//   https://web.whatsapp.com   accepted too, should the page context ever be allowed
// Both of those may only POST /apps/show, and always get "orbit".
// No dependencies: node:http + the system's nmcli/swaymsg.
import http from 'node:http';
import { execFile } from 'node:child_process';
import { readFile, writeFile, readdir, realpath, stat } from 'node:fs/promises';

const HOST = '127.0.0.1';
const PORT = Number(process.env.ORBIT_DEVICE_PORT || 8790);
const CLIENT_ORIGINS = new Set(['http://127.0.0.1:8787', 'http://localhost:8787']);
const WHATSAPP_ORIGIN = 'https://web.whatsapp.com';
const XDG = process.env.ORBIT_XDG || '/run/orbit-xdg';
const HUB_LOG = process.env.ORBIT_HUB_LOG || '/var/log/orbit/hub.log';
const AI_KEY_FILE = '/var/lib/orbit-os/anthropic-key';
const BACKLIGHT_DIR = '/sys/class/backlight';
const BATTERY_DIR = '/sys/class/power_supply/qcom-battery';
const CHARGER_DIR = '/sys/class/power_supply/qcom-smbchg-usb';
// generated on first boot by the orbit-hub service (root only); handed to the local client so
// the first-run "Set up this hub" needs no typing of the secret
const SETUP_SECRET_FILE = process.env.ORBIT_SETUP_SECRET_FILE || '/var/lib/orbit-os/setup-secret';

function run(cmd, args, { timeout = 20000, env } = {}) {
	return new Promise((resolve) => {
		execFile(cmd, args, { timeout, env: { ...process.env, ...env }, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
			resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) });
		});
	});
}
const readTrim = (p) => readFile(p, 'utf8').then((s) => s.trim()).catch(() => null);

async function backlight() {
	const names = await readdir(BACKLIGHT_DIR).catch(() => []);
	if (!names.length) return null;
	const dir = `${BACKLIGHT_DIR}/${names[0]}`;
	const value = Number(await readTrim(`${dir}/brightness`));
	const max = Number(await readTrim(`${dir}/max_brightness`)) || 255;
	return { dir, value, max, percent: Math.round((value / max) * 100) };
}

async function wifi() {
	const radio = await run('nmcli', ['-t', '-f', 'WIFI', 'radio']);
	const active = await run('nmcli', ['-t', '-f', 'ACTIVE,SSID,SIGNAL', 'dev', 'wifi']);
	const cur = active.stdout.split('\n').find((l) => l.startsWith('yes:'));
	const dev = await run('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE', 'dev']);
	const wl = dev.stdout.split('\n').find((l) => l.split(':')[1] === 'wifi');
	return {
		available: Boolean(wl),
		enabled: radio.stdout.trim() === 'enabled',
		state: wl ? wl.split(':')[2] : 'unavailable',
		ssid: cur ? cur.split(':')[1] : null,
		signal: cur ? Number(cur.split(':')[2]) : null,
	};
}

async function status() {
	const [bl, w, release, uptime, cap, bstat, online] = await Promise.all([
		backlight(),
		wifi(),
		readTrim('/etc/orbit-release'),
		readTrim('/proc/uptime'),
		readTrim(`${BATTERY_DIR}/capacity`),
		readTrim(`${BATTERY_DIR}/status`),
		readTrim(`${CHARGER_DIR}/online`),
	]);
	return {
		battery: { percent: cap === null ? null : Number(cap), status: bstat, charging: online === '1' },
		brightness: bl && { percent: bl.percent },
		wifi: w,
		os: { release, uptimeS: uptime ? Math.round(Number(uptime.split(' ')[0])) : null },
	};
}

// nmcli -t escapes ':' inside fields as '\:'
function splitTerse(line) {
	const out = [];
	let cur = '';
	for (let i = 0; i < line.length; i++) {
		if (line[i] === '\\' && i + 1 < line.length) cur += line[++i];
		else if (line[i] === ':') (out.push(cur), (cur = ''));
		else cur += line[i];
	}
	out.push(cur);
	return out;
}

async function networks() {
	const r = await run('nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'dev', 'wifi', 'list', '--rescan', 'auto']);
	const seen = new Map();
	for (const line of r.stdout.split('\n')) {
		if (!line) continue;
		const [inUse, ssid, signal, security] = splitTerse(line);
		if (!ssid) continue;
		const n = { ssid, signal: Number(signal), secure: Boolean(security && security !== '--'), active: inUse === '*' };
		const prev = seen.get(ssid);
		if (!prev || n.signal > prev.signal || n.active) seen.set(ssid, n);
	}
	return [...seen.values()].sort((a, b) => Number(b.active) - Number(a.active) || b.signal - a.signal);
}

async function swaySock() {
	const names = await readdir(XDG).catch(() => []);
	const s = names.find((n) => n.startsWith('sway-ipc.') && n.endsWith('.sock'));
	return s ? `${XDG}/${s}` : null;
}
async function swaymsg(...args) {
	const sock = await swaySock();
	if (!sock) return { ok: false, stderr: 'sway is not running' };
	return run('swaymsg', ['-s', sock, ...args]);
}
// panel is natively portrait (1200x1920)
const TRANSFORMS = { landscape: '90', portrait: 'normal', 'landscape-flipped': '270', 'portrait-flipped': '180' };
const ORIENTATION_FILE = '/var/lib/orbit-os/orientation';
let orientation = 'landscape';
readFile(ORIENTATION_FILE, 'utf8').then((o) => { if (TRANSFORMS[o.trim()]) orientation = o.trim(); }).catch(() => {});
/** Rotation for whatever is on screen: none for Orbit (it rotates itself), the orientation's for others. */
async function applyTransform(ws) {
	let name = ws;
	if (!name) {
		const r = await swaymsg('-t', 'get_workspaces');
		try { name = (JSON.parse(r.stdout).find((w) => w.focused) || {}).name; } catch { name = '1'; }
	}
	return swaymsg('output', 'DSI-1', 'transform', String(name) === '1' ? 'normal' : TRANSFORMS[orientation]);
}

async function showApp(app) {
	const r0 = await showAppInner(app);
	await applyTransform(app === 'orbit' ? '1' : 'other');
	return r0;
}
async function showAppInner(app) {
	if (app === 'orbit') return swaymsg('workspace', 'number', '1');
	if (app === 'whatsapp') {
		// focus the WhatsApp window if it exists, else start it (as the session user, via sway)
		const f = await swaymsg('[app_id="whatsapp"] focus');
		if (f.ok && !/No matching node|error/i.test(f.stdout + f.stderr)) return f;
		await swaymsg('workspace', 'number', '2');
		return swaymsg('exec', '/usr/local/bin/orbit-app whatsapp');
	}
	if (app === 'badges') {
		const f = await swaymsg('[title="Badge"] focus');
		if (f.ok && !/No matching node|error/i.test(f.stdout + f.stderr)) return f;
		await swaymsg('workspace', 'number', '3');
		return swaymsg('exec', '/usr/local/bin/orbit-app badges');
	}
	return { ok: false, stderr: 'unknown app' };
}

/** The newest "[orbit] pairing code for … (orbit-os): 123 456" line in the hub's log. */
async function lastPairCode() {
	try {
		const log = await readFile(HUB_LOG, 'utf8');
		const lines = log.slice(-64 * 1024).split('\n').reverse();
		for (const l of lines) {
			const m = /pairing code for ".*" \(orbit-os\): (\d{3}) ?(\d{3})/.exec(l);
			if (m) return m[1] + m[2];
		}
	} catch {
		/* no log */
	}
	return null;
}

/** Web windows (browser tabs, web apps, badge kiosk, WhatsApp): every view that is not the shell. */
async function webWindows() {
	const r = await swaymsg('-t', 'get_tree');
	if (!r.ok) return [];
	const out = [];
	const walk = (n) => {
		if (n.type === 'con' && n.pid && n.app_id !== 'orbit' && (n.name || n.app_id)) out.push({ id: n.id, title: String(n.name || n.app_id || ''), appId: n.app_id || null, focused: !!n.focused });
		for (const c of [...(n.nodes || []), ...(n.floating_nodes || [])]) walk(c);
	};
	try {
		walk(JSON.parse(r.stdout));
	} catch {
		/* unreadable tree */
	}
	return out;
}

/** A custom web app (Orbit OS app manifest kind "web") in its own Chromium window on workspace 3. */
async function showWeb(url) {
	const r = await showWebInner(url);
	await applyTransform('other');
	return r;
}
async function showWebInner(url) {
	let u;
	try {
		u = new URL(url);
	} catch {
		return { ok: false, stderr: 'invalid url' };
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, stderr: 'http(s) only' };
	await swaymsg('workspace', 'number', '3');
	// single-quoted for sway's exec (a quote in the URL is percent-encoded by URL)
	return swaymsg('exec', `/usr/local/bin/orbit-app web '${u.href.replace(/'/g, '%27')}'`);
}

/**
 * mpv for Videos: a file under /home or /media, or an http(s) URL (YouTube and friends play
 * through mpv's yt-dlp hook when yt-dlp is installed), full screen on workspace 4 with the Venus
 * hardware decoder (orbit-app mpv: `mpv --fs --hwdec=v4l2m2m-copy --keep-open=no …`). mpv quits
 * at the end and orbit-app switches back to workspace 1; the power button (lock, then wake) also
 * brings Orbit back. `{stop: true}` closes it.
 */
const MEDIA_ROOTS = ['/home/', '/media/'];
async function playMpv(body) {
	if (body.stop) return swaymsg('[app_id="mpv"] kill');
	let target;
	if (body.url) {
		let u;
		try {
			u = new URL(String(body.url));
		} catch {
			return { ok: false, stderr: 'That is not a link' };
		}
		if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, stderr: 'Only http(s) links play' };
		// single-quoted for sway's exec (a quote in the URL is percent-encoded by URL)
		target = u.href.replace(/'/g, '%27');
	} else {
		let real;
		try {
			real = await realpath(String(body.path || ''));
		} catch {
			return { ok: false, stderr: 'That file is not there' };
		}
		if (!MEDIA_ROOTS.some((r) => real.startsWith(r))) return { ok: false, stderr: 'Only files in /home or /media play in mpv' };
		if (!(await stat(real)).isFile()) return { ok: false, stderr: 'Not a file' };
		if (/['\n\r]/.test(real)) return { ok: false, stderr: 'Rename the file without quote marks to play it in mpv' };
		target = real;
	}
	await swaymsg('[app_id="mpv"] kill'); // one mpv at a time
	await swaymsg('workspace', 'number', '4');
	await applyTransform('other');
	return swaymsg('exec', `/usr/local/bin/orbit-app mpv '${target}'`);
}

function send(res, code, body, origin) {
	const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'Origin' };
	if (origin) headers['access-control-allow-origin'] = origin;
	res.writeHead(code, headers);
	res.end(JSON.stringify(body));
}
async function readJson(req) {
	let raw = '';
	for await (const c of req) {
		raw += c;
		if (raw.length > 64 * 1024) throw new Error('body too large');
	}
	return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
	const origin = req.headers.origin;
	const fromClient = origin && CLIENT_ORIGINS.has(origin);
	const fromWhatsApp = origin === WHATSAPP_ORIGIN || Boolean(origin && origin.startsWith('chrome-extension://'));
	const url = new URL(req.url, `http://${HOST}`);

	if (req.method === 'OPTIONS') {
		if (!fromClient && !fromWhatsApp) return send(res, 403, { error: 'origin not allowed' });
		res.writeHead(204, {
			'access-control-allow-origin': origin,
			'access-control-allow-methods': 'GET, POST',
			'access-control-allow-headers': 'content-type, x-orbit-device',
			'access-control-max-age': '600',
			'access-control-allow-private-network': 'true',
			vary: 'Origin',
		});
		return res.end();
	}
	// Every request: allowed origin (or none: local tools such as curl) + our header.
	if (origin && !fromClient && !fromWhatsApp) return send(res, 403, { error: 'origin not allowed' });
	if (req.headers['x-orbit-device'] !== '1') return send(res, 403, { error: 'missing X-Orbit-Device header' }, origin);
	// The WhatsApp page may only ask to go back to Orbit.
	if (fromWhatsApp && !(req.method === 'POST' && url.pathname === '/apps/show')) return send(res, 403, { error: 'not allowed' }, origin);

	try {
		if (req.method === 'GET' && url.pathname === '/status') return send(res, 200, await status(), origin);
		if (req.method === 'GET' && url.pathname === '/wifi/networks') return send(res, 200, { networks: await networks() }, origin);
		if (req.method === 'GET' && url.pathname === '/setup-secret') {
			if (origin && !fromClient) return send(res, 403, { error: 'not allowed' }, origin);
			return send(res, 200, { secret: await readTrim(SETUP_SECRET_FILE) }, origin);
		}

		if (req.method === 'GET' && url.pathname === '/pair-code') {
			// The local shell pairing with the hub on this same tablet: the code the hub just printed
			// on its console (as trusted as the setup secret: local processes only, no web origins).
			if (origin) return send(res, 403, { error: 'not allowed' }, origin);
			return send(res, 200, { code: await lastPairCode() }, origin);
		}

		if (req.method === 'GET' && url.pathname === '/assistant/key') {
			if (origin) return send(res, 403, { error: 'not allowed' }, origin);
			return send(res, 200, { set: Boolean(await readTrim(AI_KEY_FILE)) }, origin);
		}
		if (req.method === 'GET' && url.pathname === '/apps/windows') return send(res, 200, { windows: await webWindows() }, origin);

		if (req.method !== 'POST') return send(res, 404, { error: 'not found' }, origin);
		const body = await readJson(req);
		switch (url.pathname) {
			case '/brightness': {
				const bl = await backlight();
				if (!bl) return send(res, 409, { error: 'no backlight' }, origin);
				const pct = Math.min(100, Math.max(3, Number(body.percent)));
				if (!Number.isFinite(pct)) return send(res, 400, { error: 'percent required' }, origin);
				await writeFile(`${bl.dir}/brightness`, String(Math.round((pct / 100) * bl.max)));
				return send(res, 200, { percent: pct }, origin);
			}
			case '/wifi/radio': {
				const r = await run('nmcli', ['radio', 'wifi', body.on ? 'on' : 'off']);
				return send(res, r.ok ? 200 : 500, { ok: r.ok, error: r.ok ? undefined : r.stderr.trim() }, origin);
			}
			case '/wifi/connect': {
				const ssid = String(body.ssid || '');
				if (!ssid || ssid.length > 64) return send(res, 400, { error: 'ssid required' }, origin);
				const args = ['dev', 'wifi', 'connect', ssid];
				if (body.password) args.push('password', String(body.password));
				const r = await run('nmcli', args, { timeout: 45000 });
				return send(res, r.ok ? 200 : 400, { ok: r.ok, error: r.ok ? undefined : (r.stderr || r.stdout).trim() }, origin);
			}
			case '/wifi/forget': {
				const r = await run('nmcli', ['connection', 'delete', 'id', String(body.ssid || '')]);
				return send(res, r.ok ? 200 : 400, { ok: r.ok }, origin);
			}
			case '/apps/show': {
				const app = fromWhatsApp ? 'orbit' : String(body.app || '');
				const r = await showApp(app);
				return send(res, r.ok ? 200 : 500, { ok: r.ok, error: r.ok ? undefined : r.stderr.trim() }, origin);
			}
			case '/assistant/key': {
				// The Claude API key for the hub on this tablet, typed on the tablet itself (native shell only).
				if (origin) return send(res, 403, { error: 'not allowed' }, origin);
				const key = String(body.key ?? '').trim();
				if (key && !/^sk-ant-[A-Za-z0-9_-]{20,200}$/.test(key)) return send(res, 400, { error: 'That does not look like an Anthropic API key' }, origin);
				await writeFile(AI_KEY_FILE, key ? key + '\n' : '', { mode: 0o600 });
				const r = await run('rc-service', ['orbit-hub', 'restart']);
				return send(res, r.ok ? 200 : 500, { ok: r.ok, set: Boolean(key) }, origin);
			}
			case '/apps/focus':
			case '/apps/close': {
				const id = Number(body.id);
				if (!Number.isInteger(id) || !(await webWindows()).some((w) => w.id === id)) return send(res, 404, { error: 'no such window' }, origin);
				const r = await swaymsg(`[con_id=${id}]`, url.pathname === '/apps/focus' ? 'focus' : 'kill');
				return send(res, r.ok ? 200 : 500, { ok: r.ok }, origin);
			}
			case '/rotate': {
				// The wanted orientation. Orbit (workspace 1) turns its own content, so its workspace
				// keeps the panel unrotated (frames go straight to the display); Chromium/mpv workspaces
				// get sway's rotation for this orientation.
				if (!TRANSFORMS[String(body.orientation)]) return send(res, 400, { error: 'orientation must be landscape, portrait, landscape-flipped or portrait-flipped' }, origin);
				orientation = String(body.orientation);
				await writeFile(ORIENTATION_FILE, orientation).catch(() => {});
				const r = await applyTransform();
				return send(res, r.ok ? 200 : 500, { ok: r.ok }, origin);
			}
			case '/screen': {
				// panel power (the shell shows its lock screen first)
				const r = await swaymsg('output', '*', 'power', body.on === false ? 'off' : 'on');
				if (body.on !== false) { await swaymsg('workspace', 'number', '1'); await applyTransform('1'); }
				return send(res, r.ok ? 200 : 500, { ok: r.ok }, origin);
			}
			case '/volume': {
				const pct = Math.max(0, Math.min(100, Math.round(Number(body.percent))));
				if (!Number.isFinite(pct)) return send(res, 400, { error: 'percent required' }, origin);
				// ALSA master (no-op until the sound card is up)
				const r = await run('amixer', ['-q', 'sset', 'Master', `${pct}%`]);
				return send(res, 200, { ok: r.ok, percent: pct }, origin);
			}
			case '/apps/mpv': {
				const r = await playMpv(body);
				return send(res, r.ok ? 200 : 400, { ok: r.ok, error: r.ok ? undefined : (r.stderr || '').trim() || undefined }, origin);
			}
			case '/apps/web': {
				const r = await showWeb(String(body.url || ''));
				return send(res, r.ok ? 200 : 400, { ok: r.ok, error: r.ok ? undefined : r.stderr.trim() }, origin);
			}
			case '/power': {
				const action = body.action === 'poweroff' ? 'poweroff' : body.action === 'restart' ? 'reboot' : null;
				if (!action) return send(res, 400, { error: 'action must be restart or poweroff' }, origin);
				send(res, 200, { ok: true }, origin);
				setTimeout(() => run(action, []), 500);
				return;
			}
			default:
				return send(res, 404, { error: 'not found' }, origin);
		}
	} catch (e) {
		return send(res, 500, { error: String(e?.message || e) }, origin);
	}
});

server.listen(PORT, HOST, () => console.log(`orbit-device listening on http://${HOST}:${PORT}`));
