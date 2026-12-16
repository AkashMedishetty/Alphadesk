/**
 * Hardware barcode/QR scanners in "keyboard wedge" mode type the code very fast (typically
 * < 30 ms between keys) and finish with Enter. A human types far slower. This detector buffers
 * printable keys that arrive quickly while focus is NOT in a text field and emits the code on Enter.
 */

export interface WedgeOptions {
  onScan: (code: string) => void;
  /** Max gap between keystrokes of one scan (ms). */
  maxGapMs?: number;
  /** Minimum code length. */
  minLength?: number;
  /** Max average gap across the whole scan (ms) — rejects a fast human typist. */
  maxAvgGapMs?: number;
  now?: () => number;
}

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  target?: unknown;
}

/** True if the event target is something the user types into. */
export function isTextTarget(t: unknown): boolean {
  if (!t || typeof t !== 'object') return false;
  const el = t as { tagName?: string; isContentEditable?: boolean; type?: string; readOnly?: boolean };
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el.type ?? 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file'].includes(type) && !el.readOnly;
  }
  return false;
}

export class WedgeDetector {
  private buf = '';
  private times: number[] = [];
  private readonly maxGap: number;
  private readonly minLen: number;
  private readonly maxAvg: number;
  private readonly now: () => number;

  constructor(private o: WedgeOptions) {
    this.maxGap = o.maxGapMs ?? 60;
    this.minLen = o.minLength ?? 4;
    this.maxAvg = o.maxAvgGapMs ?? 35;
    this.now = o.now ?? (() => performance.now());
  }

  reset(): void {
    this.buf = '';
    this.times = [];
  }

  /** Feed a keydown. Returns true when the key was consumed as part of a scan (caller may preventDefault). */
  handle(e: KeyLike): boolean {
    if (e.ctrlKey || e.altKey || e.metaKey) {
      this.reset();
      return false;
    }
    if (isTextTarget(e.target)) {
      this.reset();
      return false;
    }
    const t = this.now();
    const lastT = this.times.length ? this.times[this.times.length - 1]! : null;
    if (lastT !== null && t - lastT > this.maxGap) this.reset();

    if (e.key === 'Enter' || e.key === 'Tab') {
      const code = this.buf;
      const times = this.times;
      this.reset();
      if (code.length >= this.minLen && times.length >= 2) {
        const avg = (times[times.length - 1]! - times[0]!) / (times.length - 1);
        if (avg <= this.maxAvg) {
          this.o.onScan(code.trim());
          return true;
        }
      }
      return false;
    }
    if (e.key.length === 1) {
      this.buf += e.key;
      this.times.push(t);
      return this.buf.length > 1; // the first key might be a human; swallow from the 2nd fast key
    }
    // Shift and other modifiers between characters are normal for scanners.
    if (e.key === 'Shift') return false;
    this.reset();
    return false;
  }
}

/**
 * Normalise a scanned payload into an attendee code. Accepts the bare code, an Orbit deep link
 * (`…#/print?code=X`, `…/a/X`), or JSON `{"code":"X"}` produced by some registration systems.
 */
export function codeFromScan(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as Record<string, unknown>;
      const c = o.code ?? o.id ?? o.attendee ?? o.ticket;
      if (c !== undefined && c !== null) return String(c).trim();
    } catch {
      /* not JSON */
    }
  }
  if (/^https?:\/\//i.test(s) || s.includes('#/')) {
    const m = /[?&#]code=([^&#]+)/.exec(s);
    if (m) return decodeURIComponent(m[1]!).trim();
    const parts = s.split(/[/#?]/).filter(Boolean);
    return decodeURIComponent(parts[parts.length - 1] ?? s).trim();
  }
  return s;
}
