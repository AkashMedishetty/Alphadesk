/**
 * QM adaptive binary arithmetic coder as specified in ITU-T T.82 (JBIG1), section 6.8 / Annex
 * (the same probability-estimation state machine as ITU-T T.81 Annex D).
 *
 * Written from the published standard. The encoder follows the standard's software-convention
 * procedures (ENCODE / RENORME / FLUSH with carry propagation through buffered 0xFF bytes and
 * 0xFF 0x00 byte stuffing) and drops trailing zero bytes at flush — the same observable
 * behaviour as the common free reference encoder, so streams are byte-identical to it
 * (verified by tests against `pbmtojbg` fixtures).
 *
 * Pure TypeScript, isomorphic, no dependencies.
 */

/** Probability estimation table (T.82 Table 24): [Qe (LSZ), NLPS, NMPS, SWITCH]. 113 states. */
const TABLE: ReadonlyArray<readonly [number, number, number, number]> = [
  [0x5a1d, 1, 1, 1], [0x2586, 14, 2, 0], [0x1114, 16, 3, 0], [0x080b, 18, 4, 0],
  [0x03d8, 20, 5, 0], [0x01da, 23, 6, 0], [0x00e5, 25, 7, 0], [0x006f, 28, 8, 0],
  [0x0036, 30, 9, 0], [0x001a, 33, 10, 0], [0x000d, 35, 11, 0], [0x0006, 9, 12, 0],
  [0x0003, 10, 13, 0], [0x0001, 12, 13, 0], [0x5a7f, 15, 15, 1], [0x3f25, 36, 16, 0],
  [0x2cf2, 38, 17, 0], [0x207c, 39, 18, 0], [0x17b9, 40, 19, 0], [0x1182, 42, 20, 0],
  [0x0cef, 43, 21, 0], [0x09a1, 45, 22, 0], [0x072f, 46, 23, 0], [0x055c, 48, 24, 0],
  [0x0406, 49, 25, 0], [0x0303, 51, 26, 0], [0x0240, 52, 27, 0], [0x01b1, 54, 28, 0],
  [0x0144, 56, 29, 0], [0x00f5, 57, 30, 0], [0x00b7, 59, 31, 0], [0x008a, 60, 32, 0],
  [0x0068, 62, 33, 0], [0x004e, 63, 34, 0], [0x003b, 32, 35, 0], [0x002c, 33, 9, 0],
  [0x5ae1, 37, 37, 1], [0x484c, 64, 38, 0], [0x3a0d, 65, 39, 0], [0x2ef1, 67, 40, 0],
  [0x261f, 68, 41, 0], [0x1f33, 69, 42, 0], [0x19a8, 70, 43, 0], [0x1518, 72, 44, 0],
  [0x1177, 73, 45, 0], [0x0e74, 74, 46, 0], [0x0bfb, 75, 47, 0], [0x09f8, 77, 48, 0],
  [0x0861, 78, 49, 0], [0x0706, 79, 50, 0], [0x05cd, 48, 51, 0], [0x04de, 50, 52, 0],
  [0x040f, 50, 53, 0], [0x0363, 51, 54, 0], [0x02d4, 52, 55, 0], [0x025c, 53, 56, 0],
  [0x01f8, 54, 57, 0], [0x01a4, 55, 58, 0], [0x0160, 56, 59, 0], [0x0125, 57, 60, 0],
  [0x00f6, 58, 61, 0], [0x00cb, 59, 62, 0], [0x00ab, 61, 63, 0], [0x008f, 61, 32, 0],
  [0x5b12, 65, 65, 1], [0x4d04, 80, 66, 0], [0x412c, 81, 67, 0], [0x37d8, 82, 68, 0],
  [0x2fe8, 83, 69, 0], [0x293c, 84, 70, 0], [0x2379, 86, 71, 0], [0x1edf, 87, 72, 0],
  [0x1aa9, 87, 73, 0], [0x174e, 72, 74, 0], [0x1424, 72, 75, 0], [0x119c, 74, 76, 0],
  [0x0f6b, 74, 77, 0], [0x0d51, 75, 78, 0], [0x0bb6, 77, 79, 0], [0x0a40, 77, 48, 0],
  [0x5832, 80, 81, 1], [0x4d1c, 88, 82, 0], [0x438e, 89, 83, 0], [0x3bdd, 90, 84, 0],
  [0x34ee, 91, 85, 0], [0x2eae, 92, 86, 0], [0x299a, 93, 87, 0], [0x2516, 86, 71, 0],
  [0x5570, 88, 89, 1], [0x4ca9, 95, 90, 0], [0x44d9, 96, 91, 0], [0x3e22, 97, 92, 0],
  [0x3824, 99, 93, 0], [0x32b4, 99, 94, 0], [0x2e17, 93, 86, 0], [0x56a8, 95, 96, 1],
  [0x4f46, 101, 97, 0], [0x47e5, 102, 98, 0], [0x41cf, 103, 99, 0], [0x3c3d, 104, 100, 0],
  [0x375e, 99, 93, 0], [0x5231, 105, 102, 0], [0x4c0f, 106, 103, 0], [0x4639, 107, 104, 0],
  [0x415e, 103, 99, 0], [0x5627, 105, 106, 1], [0x50e7, 108, 107, 0], [0x4b85, 109, 103, 0],
  [0x5597, 110, 109, 0], [0x504f, 111, 107, 0], [0x5a10, 110, 111, 1], [0x5522, 112, 109, 0],
  [0x59eb, 112, 111, 1],
];

const LSZ = new Uint16Array(113);
const NMPS = new Uint8Array(113);
/** Next state after an LPS; bit 7 set = switch the MPS sense. */
const NLPS = new Uint8Array(113);
for (let i = 0; i < 113; i++) {
  const [qe, nlps, nmps, sw] = TABLE[i]!;
  LSZ[i] = qe;
  NMPS[i] = nmps;
  NLPS[i] = nlps | (sw << 7);
}

export const MARKER_ESC = 0xff;
export const MARKER_STUFF = 0x00;
export const MARKER_SDNORM = 0x02;
export const MARKER_SDRST = 0x03;

/** Growable byte sink. */
export class ByteSink {
  private buf: Uint8Array;
  length = 0;
  constructor(initial = 4096) {
    this.buf = new Uint8Array(initial);
  }
  push(b: number): void {
    if (this.length === this.buf.length) {
      const n = new Uint8Array(this.buf.length * 2);
      n.set(this.buf);
      this.buf = n;
    }
    this.buf[this.length++] = b;
  }
  /**
   * Drops trailing 0x00 bytes (the decoder pads with zeros, T.82 6.8.2.9). If that exposes a
   * final 0xFF, its stuffing byte is restored so the PSCD stays valid.
   */
  removeTrailingZeros(): void {
    const start = this.length;
    while (this.length > 0 && this.buf[this.length - 1] === 0) this.length--;
    if (this.length < start && this.length > 0 && this.buf[this.length - 1] === MARKER_ESC) this.push(MARKER_STUFF);
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/**
 * QM encoder. Context states: one byte per context, bit 7 = MPS value, bits 0..6 = state index.
 */
export class QmEncoder {
  readonly st: Uint8Array;
  private c = 0;
  private a = 0x10000;
  private sc = 0;
  private ct = 11;
  private buffer = -1;
  private readonly out: ByteSink;
  constructor(out: ByteSink, contexts = 4096) {
    this.out = out;
    this.st = new Uint8Array(contexts);
  }

  private emit(b: number): void {
    this.out.push(b);
    if (b === MARKER_ESC) this.out.push(MARKER_STUFF);
  }

  encode(cx: number, pix: number): void {
    const st = this.st;
    const s = st[cx]!;
    const ss = s & 0x7f;
    const lsz = LSZ[ss]!;
    if (((pix << 7) ^ s) & 0x80) {
      // less probable symbol
      this.a -= lsz;
      if (this.a >= lsz) {
        this.c += this.a;
        this.a = lsz;
      }
      st[cx] = (s & 0x80) ^ NLPS[ss]!;
    } else {
      // more probable symbol
      this.a -= lsz;
      if (this.a & 0xffff8000) return;
      if (this.a < lsz) {
        this.c += this.a;
        this.a = lsz;
      }
      st[cx] = (s & 0x80) | NMPS[ss]!;
    }
    // renormalisation
    do {
      this.a *= 2;
      this.c *= 2;
      if (--this.ct === 0) {
        const temp = Math.floor(this.c / 0x80000); // c >> 19
        if (temp > 0xff) {
          // carry into the buffered byte and the pending 0xff run (which become 0x00)
          if (this.buffer >= 0) {
            this.buffer++;
            this.emit(this.buffer);
          }
          for (; this.sc; --this.sc) this.out.push(0x00);
          this.buffer = temp & 0xff;
        } else if (temp === 0xff) {
          ++this.sc;
        } else {
          if (this.buffer >= 0) this.emit(this.buffer);
          for (; this.sc; --this.sc) {
            this.out.push(0xff);
            this.out.push(MARKER_STUFF);
          }
          this.buffer = temp;
        }
        this.c %= 0x80000; // c &= 0x7ffff
        this.ct = 8;
      }
    } while (this.a < 0x8000);
  }

  /** Terminates the arithmetic code segment (FLUSH), omitting trailing 0x00 bytes. */
  flush(): void {
    // choose the value in [c, c + a - 1] with the most trailing zero bits
    const temp = (this.a - 1 + this.c) - ((this.a - 1 + this.c) % 0x10000); // & 0xffff0000
    if (temp < this.c) this.c = temp + 0x8000;
    else this.c = temp;
    this.c *= 2 ** this.ct;
    if (this.c >= 0x8000000) {
      // c & 0xf8000000: one final carry
      if (this.buffer >= 0) this.emit(this.buffer + 1);
      if (this.c % 0x8000000 >= 0x800) {
        // c & 0x7fff800: non-zero bytes follow, so the carried 0xff run is emitted as 0x00
        for (; this.sc; --this.sc) this.out.push(0x00);
      }
    } else {
      if (this.buffer >= 0) this.emit(this.buffer);
      for (; this.sc; --this.sc) {
        this.out.push(0xff);
        this.out.push(MARKER_STUFF);
      }
    }
    const low = this.c % 0x8000000; // c & 0x7ffffff
    if (low >= 0x800) {
      // c & 0x7fff800
      this.emit(Math.floor(low / 0x80000) & 0xff);
      if (low % 0x80000 >= 0x800) this.emit(Math.floor(low / 0x800) & 0xff); // c & 0x7f800
    }
  }
}

/**
 * QM decoder for one stripe data entity's PSCD. Reading stops at a marker (0xFF not followed by
 * 0x00); after that the decoder pads with zero bytes, as the standard requires.
 */
export class QmDecoder {
  readonly st: Uint8Array;
  private c = 0;
  private a = 1;
  private ct = 0;
  private startup = true;
  /** Byte index just after the consumed PSCD (points at the terminating marker once reached). */
  pos: number;
  private readonly data: Uint8Array;
  private readonly end: number;
  constructor(data: Uint8Array, start: number, end: number, contexts = 4096) {
    this.data = data;
    this.end = end;
    this.st = new Uint8Array(contexts);
    this.pos = start;
  }

  decode(cx: number): number {
    while (this.a < 0x8000 || this.startup) {
      while (this.ct <= 8 && this.ct >= 0) {
        if (this.pos >= this.end) {
          // ran out of data without a marker: treat as zero padding
          this.ct = -1;
          break;
        }
        const b = this.data[this.pos]!;
        if (b === 0xff) {
          if (this.pos + 1 < this.end && this.data[this.pos + 1] === MARKER_STUFF) {
            this.c += 0xff * 2 ** (8 - this.ct);
            this.ct += 8;
            this.pos += 2;
          } else {
            this.ct = -1; // marker reached: pad with zeros
          }
        } else {
          this.c += b * 2 ** (8 - this.ct);
          this.ct += 8;
          this.pos++;
        }
      }
      this.c *= 2;
      this.a *= 2;
      if (this.ct >= 0) this.ct--;
      if (this.a === 0x10000) this.startup = false;
    }

    const st = this.st;
    const s = st[cx]!;
    const ss = s & 0x7f;
    const lsz = LSZ[ss]!;
    const mps = s >> 7;
    let pix: number;
    this.a -= lsz;
    if (Math.floor(this.c / 0x10000) < this.a) {
      if (this.a >= 0x8000) return mps;
      if (this.a < lsz) {
        pix = 1 - mps;
        st[cx] = (s & 0x80) ^ NLPS[ss]!;
      } else {
        pix = mps;
        st[cx] = (s & 0x80) | NMPS[ss]!;
      }
    } else {
      this.c -= this.a * 0x10000;
      if (this.a < lsz) {
        this.a = lsz;
        pix = mps;
        st[cx] = (s & 0x80) | NMPS[ss]!;
      } else {
        this.a = lsz;
        pix = 1 - mps;
        st[cx] = (s & 0x80) ^ NLPS[ss]!;
      }
    }
    return pix;
  }
}
