// orbit-bluetooth.mjs — draft Bluetooth backend for orbit-device (see ../BLUETOOTH.md).
//
// One long-lived `bluetoothctl` process (interactive, so it can be the pairing agent) plus
// short non-interactive `bluetoothctl show|devices|info` calls for state. No dependencies.
// Usage inside orbit-device.mjs:
//   import { Bluetooth } from './orbit-bluetooth.mjs';
//   const bt = new Bluetooth(run);              // run() = orbit-device's execFile wrapper
//   GET  /bluetooth                 -> await bt.state()
//   POST /bluetooth/power  {on}     -> await bt.power(on)
//   POST /bluetooth/scan   {on}     -> await bt.scan(on)          (auto-stops after 30 s)
//   POST /bluetooth/pair   {address}-> await bt.pair(address)     (may end in state().pending)
//   POST /bluetooth/pair/confirm {accept} -> bt.confirm(accept)
//   POST /bluetooth/connect|disconnect|forget {address}
import { spawn } from 'node:child_process';

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const strip = (s) => s.replace(/\x1b\[[0-9;]*m|\x01|\x02/g, '').replace(/\r/g, '');

export class Bluetooth {
	constructor(run) {
		this.run = run;
		this.pending = null; // { address, kind: 'confirm'|'authorize'|'pin', passkey }
		this.lastError = null;
		this.scanTimer = null;
		this.ctl = null;
		this.start();
	}

	start() {
		this.ctl = spawn('bluetoothctl', [], { stdio: ['pipe', 'pipe', 'pipe'] });
		let buf = '';
		this.ctl.stdout.on('data', (d) => {
			buf += strip(String(d));
			// prompts do not end with a newline: look at the whole buffer, then keep the tail
			this.parse(buf);
			const nl = buf.lastIndexOf('\n');
			if (nl >= 0) buf = buf.slice(nl + 1);
		});
		this.ctl.on('exit', () => setTimeout(() => this.start(), 2000)); // restart if bluetoothd restarts
		this.send('agent KeyboardDisplay');
		this.send('default-agent');
	}

	send(line) {
		this.ctl?.stdin.write(line + '\n');
	}

	parse(text) {
		let m;
		if ((m = /Confirm passkey (\d+)/.exec(text))) this.pending = { ...this.pending, kind: 'confirm', passkey: m[1] };
		else if (/Authorize service/.test(text)) this.pending = { ...this.pending, kind: 'authorize' };
		else if (/Enter PIN code/.test(text)) this.pending = { ...this.pending, kind: 'pin' };
		if ((m = /Failed to pair: (\S+)/.exec(text))) {
			this.lastError = m[1];
			this.pending = null;
		}
		if (/Pairing successful/.test(text) && this.pending?.address) {
			const a = this.pending.address;
			this.pending = null;
			this.send(`trust ${a}`);
			this.send(`connect ${a}`);
		}
	}

	async ctlOnce(...args) {
		const r = await this.run('bluetoothctl', args, { timeout: 10000 });
		return strip(r.stdout);
	}

	async state() {
		const show = await this.ctlOnce('show');
		const field = (k) => (new RegExp(`^\\s*${k}: (.*)$`, 'm').exec(show) || [])[1] ?? null;
		const available = /^Controller /m.test(show);
		const devices = [];
		for (const line of (await this.ctlOnce('devices')).split('\n')) {
			const m = /^Device ([0-9A-F:]{17}) (.*)$/.exec(line.trim());
			if (!m) continue;
			const info = await this.ctlOnce('info', m[1]);
			const f = (k) => (new RegExp(`^\\s*${k}: (.*)$`, 'm').exec(info) || [])[1] ?? null;
			devices.push({
				address: m[1],
				name: f('Alias') || m[2],
				icon: f('Icon'), // audio-headphones, input-keyboard, phone, ...
				paired: f('Paired') === 'yes',
				trusted: f('Trusted') === 'yes',
				connected: f('Connected') === 'yes',
				rssi: f('RSSI') ? Number(/-?\d+/.exec(f('RSSI'))[0]) : null,
				battery: f('Battery Percentage') ? Number(/\((\d+)\)/.exec(f('Battery Percentage'))?.[1]) : null,
			});
		}
		devices.sort((a, b) => Number(b.connected) - Number(a.connected) || Number(b.paired) - Number(a.paired) || (b.rssi ?? -999) - (a.rssi ?? -999));
		return {
			available,
			powered: field('Powered') === 'yes',
			discovering: field('Discovering') === 'yes',
			address: (/^Controller ([0-9A-F:]{17})/m.exec(show) || [])[1] ?? null,
			name: field('Alias'),
			pending: this.pending,
			lastError: this.lastError,
			devices,
		};
	}

	async power(on) {
		await this.ctlOnce('power', on ? 'on' : 'off');
		return { ok: true };
	}

	async scan(on) {
		clearTimeout(this.scanTimer);
		this.send(on ? 'scan on' : 'scan off');
		if (on) this.scanTimer = setTimeout(() => this.send('scan off'), 30000);
		return { ok: true };
	}

	check(address) {
		const a = String(address || '').toUpperCase();
		if (!MAC.test(a)) throw Object.assign(new Error('invalid address'), { status: 400 });
		return a;
	}

	async pair(address) {
		const a = this.check(address);
		this.lastError = null;
		this.pending = { address: a, kind: null };
		this.send(`pair ${a}`);
		return { ok: true };
	}

	confirm(accept) {
		if (!this.pending?.kind) return { ok: false, error: 'nothing to confirm' };
		this.send(accept ? 'yes' : 'no');
		if (!accept) this.pending = null;
		return { ok: true };
	}

	async connect(address) {
		const r = await this.ctlOnce('connect', this.check(address));
		return { ok: /Connection successful/.test(r), output: r.trim().split('\n').pop() };
	}

	async disconnect(address) {
		await this.ctlOnce('disconnect', this.check(address));
		return { ok: true };
	}

	async forget(address) {
		await this.ctlOnce('remove', this.check(address));
		return { ok: true };
	}
}
