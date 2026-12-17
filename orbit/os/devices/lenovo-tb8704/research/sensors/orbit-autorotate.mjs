#!/usr/bin/env node
// orbit-autorotate — tiny auto-rotate daemon for Orbit OS (draft, see ../SENSORS.md).
//
// Reads the accelerometer from IIO (sysfs polling if the driver has *_raw files, else the
// IIO buffer — the ADSP sensor-manager driver "qcom-smgr-accel" is buffer-only), decides the
// orientation with hysteresis and calls the device service: POST /rotate {orientation}.
// No dependencies; runs as root (needs /dev/iio:deviceN) next to orbit-device.
//
//   ORBIT_ACCEL_NAME   IIO device name to use (default: first name matching /accel/)
//   ORBIT_ROTATE_MAP   axis map, default "y+:portrait,y-:portrait-flipped,x+:landscape,x-:landscape-flipped"
//   ORBIT_ROTATE_DEBUG 1 = print x/y/z and the candidate instead of only changes
//   /run/orbit/rotation-lock  if this file exists, the orientation is not changed
//
// Calibrate once on the tablet: ORBIT_ROTATE_DEBUG=1 orbit-autorotate.mjs, hold the tablet in
// each of the four positions and fix ORBIT_ROTATE_MAP so the reported name matches.
import { readFileSync, readdirSync, existsSync, writeFileSync, openSync, readSync, closeSync, constants } from 'node:fs';

const IIO = '/sys/bus/iio/devices';
const DEVICE_URL = process.env.ORBIT_DEVICE_URL || 'http://127.0.0.1:8790/rotate';
const LOCK = '/run/orbit/rotation-lock';
const DEBUG = process.env.ORBIT_ROTATE_DEBUG === '1';
const G = 9.80665;
const PERIOD_MS = 250; // decision rate
const STABLE_MS = 700; // a new orientation must hold this long
const MAP = Object.fromEntries(
	(process.env.ORBIT_ROTATE_MAP || 'y+:portrait,y-:portrait-flipped,x+:landscape,x-:landscape-flipped')
		.split(',')
		.map((kv) => kv.split(':')),
);

const rd = (p) => {
	try {
		return readFileSync(p, 'utf8').trim();
	} catch {
		return null;
	}
};
const wr = (p, v) => {
	try {
		writeFileSync(p, String(v));
		return true;
	} catch {
		return false;
	}
};

function findAccel() {
	const want = process.env.ORBIT_ACCEL_NAME;
	for (const d of readdirSync(IIO).filter((n) => n.startsWith('iio:device')).sort()) {
		const name = rd(`${IIO}/${d}/name`) || '';
		if (want ? name === want : /accel/i.test(name) || existsSync(`${IIO}/${d}/in_accel_x_raw`)) return { dir: `${IIO}/${d}`, dev: `/dev/${d}`, name };
	}
	return null;
}

// "a, b, c; d, e, f; g, h, i" -> 3x3 (identity if absent)
function mountMatrix(dir) {
	const m = rd(`${dir}/in_accel_mount_matrix`) || rd(`${dir}/in_mount_matrix`);
	if (!m) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
	return m.split(/[;,]/).map(Number);
}
const apply = (M, [x, y, z]) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];

// ---- source 1: sysfs polling ----
function sysfsReader(dir) {
	const scaleOf = (a) => Number(rd(`${dir}/in_accel_${a}_scale`) ?? rd(`${dir}/in_accel_scale`) ?? 1);
	const s = ['x', 'y', 'z'].map(scaleOf);
	return () => ['x', 'y', 'z'].map((a, i) => Number(rd(`${dir}/in_accel_${a}_raw`)) * s[i]);
}

// ---- source 2: IIO buffer (e.g. qcom-smgr-accel: le:s32/32, Q16 m/s^2) ----
function bufferReader(dir, dev) {
	const se = `${dir}/scan_elements`;
	for (const f of readdirSync(se)) if (f.endsWith('_en')) wr(`${se}/${f}`, /^in_accel_[xyz]_en$/.test(f) ? 1 : 0);
	wr(`${dir}/buffer/enable`, 0);
	wr(`${dir}/buffer/length`, 32);
	wr(`${dir}/sampling_frequency`, 10); // best effort, the SMGR driver may ignore it
	// layout: channels ordered by scan index, each naturally aligned
	const ch = ['x', 'y', 'z']
		.map((a) => {
			const t = rd(`${se}/in_accel_${a}_type`); // e.g. "le:s32/32>>0"
			const m = /^(le|be):(s|u)(\d+)\/(\d+)>>(\d+)$/.exec(t || '');
			return { a, idx: Number(rd(`${se}/in_accel_${a}_index`)), le: m?.[1] === 'le', signed: m?.[2] === 's', bits: Number(m?.[3] || 32), store: Number(m?.[4] || 32) / 8, shift: Number(m?.[5] || 0), scale: Number(rd(`${dir}/in_accel_${a}_scale`) ?? rd(`${dir}/in_accel_scale`) ?? 1) };
		})
		.sort((p, q) => p.idx - q.idx);
	let off = 0;
	for (const c of ch) {
		off = Math.ceil(off / c.store) * c.store;
		c.off = off;
		off += c.store;
	}
	const rec = Math.ceil(off / Math.max(...ch.map((c) => c.store))) * Math.max(...ch.map((c) => c.store));
	wr(`${dir}/buffer/enable`, 1);
	const fd = openSync(dev, constants.O_RDONLY | constants.O_NONBLOCK);
	process.on('exit', () => {
		closeSync(fd);
		wr(`${dir}/buffer/enable`, 0);
	});
	const buf = Buffer.alloc(rec * 32);
	let last = [0, 0, G];
	return () => {
		// non-blocking read of whatever is queued; keep only the newest sample
		let n = 0;
		try {
			n = readSync(fd, buf, 0, buf.length, null);
		} catch (e) {
			if (e.code !== 'EAGAIN') throw e;
		}
		if (n >= rec) {
			const base = Math.floor(n / rec - 1) * rec;
			const v = {};
			for (const c of ch) {
				let raw = c.store === 4 ? (c.le ? buf.readUInt32LE(base + c.off) : buf.readUInt32BE(base + c.off)) : c.le ? buf.readUInt16LE(base + c.off) : buf.readUInt16BE(base + c.off);
				raw >>>= c.shift;
				if (c.signed && c.bits < 32) raw = (raw << (32 - c.bits)) >> (32 - c.bits);
				else if (c.signed) raw |= 0;
				v[c.a] = raw * c.scale;
			}
			last = [v.x, v.y, v.z];
		}
		return last;
	};
}

function classify([x, y, z]) {
	const g = Math.hypot(x, y, z) || G;
	if (Math.abs(z) / g > 0.85) return null; // lying flat: keep what we have
	const [ax, ay] = [Math.abs(x), Math.abs(y)];
	if (Math.max(ax, ay) / g < 0.55) return null; // too ambiguous
	if (ay > ax * 1.3) return MAP[y > 0 ? 'y+' : 'y-'];
	if (ax > ay * 1.3) return MAP[x > 0 ? 'x+' : 'x-'];
	return null; // near the diagonal: hysteresis
}

async function rotate(orientation) {
	try {
		const r = await fetch(DEVICE_URL, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-orbit-device': '1' },
			body: JSON.stringify({ orientation }),
		});
		return r.ok;
	} catch {
		return false;
	}
}

const acc = findAccel();
if (!acc) {
	console.error('orbit-autorotate: no accelerometer in /sys/bus/iio/devices');
	process.exit(1);
}
const M = mountMatrix(acc.dir);
const read = existsSync(`${acc.dir}/in_accel_x_raw`) ? sysfsReader(acc.dir) : bufferReader(acc.dir, acc.dev);
console.log(`orbit-autorotate: ${acc.name} (${acc.dir}), ${existsSync(`${acc.dir}/in_accel_x_raw`) ? 'sysfs' : 'buffer'} mode`);

let current = null;
let candidate = null;
let since = 0;
setInterval(async () => {
	const v = apply(M, read());
	const c = classify(v);
	if (DEBUG) console.log(v.map((n) => n.toFixed(2)).join(' '), '->', c);
	if (!c || c === current || existsSync(LOCK)) {
		candidate = null;
		return;
	}
	if (c !== candidate) {
		candidate = c;
		since = Date.now();
		return;
	}
	if (Date.now() - since >= STABLE_MS && (await rotate(c))) {
		current = c;
		candidate = null;
		console.log(`orbit-autorotate: ${c}`);
	}
}, PERIOD_MS);
