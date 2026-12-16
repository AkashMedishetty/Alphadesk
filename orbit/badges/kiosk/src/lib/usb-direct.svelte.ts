/**
 * `usb-direct` print path: this tablet drives the USB-only Pantum BP2310 itself through WebUSB and
 * our open driver (@orbit/pantum-driver) — no station, no CUPS, no Pantum binary.
 *
 * Flow: staff taps "Connect USB printer" (Chrome's chooser + Android's "allow access" dialog, once)
 * → on later loads `reconnect()` re-opens the remembered device silently → each badge is rendered
 * at 600 dpi and encoded in the render worker → bytes are written over the bulk-OUT pipe.
 *
 * The page stream is one-way: "done" means every byte was accepted by the printer. Paper-out is
 * only visible through the USB port status (`portStatus()`), checked before each job.
 * WebUSB needs a secure context (HTTPS or localhost) — see `usbAvailability()`.
 */
import type { WebUsbPrinterTransport } from '@orbit/pantum-driver/webusb';

export type UsbAvailability = { ok: true } | { ok: false; reason: 'insecure' | 'unsupported'; message: string };

/** Can this browser use WebUSB here? Explains why not, for the setup screen. */
export function usbAvailability(nav: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined, secure = typeof isSecureContext !== 'undefined' ? isSecureContext : false): UsbAvailability {
  if (!secure)
    return {
      ok: false,
      reason: 'insecure',
      message:
        'USB printing needs a secure page (HTTPS or localhost). Open the kiosk over HTTPS, or on this dedicated tablet enable chrome://flags/#unsafely-treat-insecure-origin-as-secure for the station address.',
    };
  if (!nav || !('usb' in nav))
    return { ok: false, reason: 'unsupported', message: 'This browser has no WebUSB. Use Chrome on Android (with a USB-C OTG adapter) or desktop Chrome.' };
  return { ok: true };
}

export interface UsbPortStatus {
  paperEmpty: boolean;
  selected: boolean;
  error: boolean;
}

/** Human message for a port status that blocks printing, or null. Same wording as the station. */
export function blockingProblem(s: UsbPortStatus | null): string | null {
  if (!s) return null;
  if (s.paperEmpty) return 'Out of paper — load paper to continue';
  if (s.error) return 'The printer reports an error — check the paper, the cover and the toner';
  return null;
}

/** Friendly text for WebUSB failures. */
export function usbErrorMessage(e: unknown): string {
  const err = e as { name?: string; message?: string } | undefined;
  const msg = err?.message ?? String(e);
  if (err?.name === 'NotFoundError' || /no device selected/i.test(msg)) return 'No printer was chosen.';
  if (err?.name === 'SecurityError') return 'Chrome blocked USB access on this page (needs HTTPS or localhost).';
  // A stalled bulk pipe is the printer refusing data (paper out / jam / cover open), not an unplug.
  if (/stalled|paper out|jam/i.test(msg)) return 'The printer stopped taking the page — check the paper, a jam and the cover, then press Retry.';
  if (err?.name === 'NetworkError' || /disconnected|transfer|LIBUSB|stall/i.test(msg)) return 'The USB printer was disconnected or stopped answering — check the cable and power, then reconnect.';
  if (/claim|busy|in use/i.test(msg)) return 'The printer is in use by another app — close it (or the Pantum app) and try again.';
  return msg;
}

class UsbDirect {
  connected = $state(false);
  busy = $state(false);
  deviceId = $state<string | null>(null);
  model = $state<string | null>(null);
  lastError = $state<string | null>(null);
  /** Bytes sent / total for the job being written. */
  progress = $state(0);
  private t: WebUsbPrinterTransport | null = null;
  private mod: Promise<typeof import('@orbit/pantum-driver/webusb')> | null = null;

  get availability(): UsbAvailability {
    return usbAvailability();
  }

  /** Load the WebUSB module early (the chooser must open within the tap's user activation). */
  preload(): void {
    if (usbAvailability().ok) this.mod ??= import('@orbit/pantum-driver/webusb');
  }

  private async adopt(t: WebUsbPrinterTransport) {
    this.t = t;
    this.connected = true;
    this.lastError = null;
    try {
      this.deviceId = await t.deviceId();
    } catch {
      this.deviceId = null;
    }
    const m = /(?:^|;)\s*(?:MDL|MODEL):([^;]+)/i.exec(this.deviceId ?? '');
    this.model = m ? m[1]!.trim() : 'Pantum printer';
    this.watchDisconnect();
  }

  private watched = false;
  private watchDisconnect() {
    if (this.watched || typeof navigator === 'undefined' || !('usb' in navigator)) return;
    this.watched = true;
    (navigator as Navigator & { usb: EventTarget }).usb.addEventListener('disconnect', () => {
      // The driver transport doesn't expose its device; any printer unplug drops our session.
      this.connected = false;
      this.t = null;
      this.lastError = 'USB printer disconnected';
    });
    (navigator as Navigator & { usb: EventTarget }).usb.addEventListener('connect', () => void this.reconnect());
  }

  /** Must be called directly from a tap handler (shows Chrome's device chooser). */
  async connect(): Promise<boolean> {
    const av = usbAvailability();
    if (!av.ok) {
      this.lastError = av.message;
      return false;
    }
    try {
      const mod = await (this.mod ??= import('@orbit/pantum-driver/webusb'));
      await this.adopt(await mod.requestPantumPrinter());
      return true;
    } catch (e) {
      this.lastError = usbErrorMessage(e);
      return false;
    }
  }

  /** Re-open a previously allowed printer without a prompt (app start, re-plug). */
  async reconnect(): Promise<boolean> {
    if (!usbAvailability().ok) return false;
    try {
      const mod = await (this.mod ??= import('@orbit/pantum-driver/webusb'));
      const t = await mod.reconnectPantumPrinter();
      if (!t) return false;
      await this.adopt(t);
      return true;
    } catch (e) {
      this.lastError = usbErrorMessage(e);
      return false;
    }
  }

  async portStatus(): Promise<UsbPortStatus | null> {
    if (!this.t) return null;
    try {
      return await this.t.portStatus();
    } catch {
      return null;
    }
  }

  /** Write an encoded job. Throws a friendly Error when the printer is missing or blocked. */
  async write(job: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
    if (!this.t && !(await this.reconnect())) throw new Error('No USB printer connected — staff: Printer → Connect USB printer.');
    const problem = blockingProblem(await this.portStatus());
    if (problem) throw new Error(problem);
    this.busy = true;
    this.progress = 0;
    try {
      await this.t!.write(job, (sent, total) => {
        this.progress = total ? sent / total : 1;
        onProgress?.(this.progress);
      });
    } catch (e) {
      const msg = usbErrorMessage(e);
      this.lastError = msg;
      if (/disconnected/i.test(msg)) {
        this.connected = false;
        this.t = null;
      }
      throw new Error(msg);
    } finally {
      this.busy = false;
    }
  }

  async disconnect(): Promise<void> {
    const t = this.t;
    this.t = null;
    this.connected = false;
    await t?.close().catch(() => undefined);
  }
}

export const usbPrinter = new UsbDirect();
