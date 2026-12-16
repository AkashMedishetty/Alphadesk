/**
 * Minimal PDF writer for the CUPS backend: one page per bitmap, the bitmap embedded as a Flate-compressed
 * DeviceGray image covering the whole page at exact media size (no margins, no scaling).
 * Optionally 1-bit (thresholded) for the crispest output through a mono laser driver.
 */
import type { GrayBitmap } from '@orbit/badge-core';
import { deflateSync } from 'node:zlib';

export interface PdfOptions {
  /** Resolution the bitmaps were rendered at. */
  dpi: number;
  /** 8 (default, gray) or 1 (black/white, threshold 128). */
  bitsPerComponent?: 1 | 8;
  title?: string;
}

function pack1bit(b: GrayBitmap): Uint8Array {
  const rowBytes = Math.ceil(b.width / 8);
  const out = new Uint8Array(rowBytes * b.height);
  for (let y = 0; y < b.height; y++) {
    const ro = y * b.width;
    const oo = y * rowBytes;
    for (let x = 0; x < b.width; x++) {
      // DeviceGray 1-bit: 1 = white, 0 = black
      if (b.data[ro + x]! >= 128) out[oo + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return out;
}

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

function pdfString(s: string): string {
  return '(' + s.replace(/[\\()]/g, (c) => '\\' + c).replace(/[^\x20-\x7e]/g, '?') + ')';
}

/** Build a PDF document. Every page is `width/dpi × height/dpi` inches. */
export function encodePdf(pages: GrayBitmap[], o: PdfOptions): Uint8Array {
  if (pages.length === 0) throw new Error('encodePdf: no pages');
  const bpc = o.bitsPerComponent ?? 8;
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (b: Buffer | string) => {
    const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    chunks.push(buf);
    pos += buf.length;
  };
  const obj = (n: number, body: Buffer | string, stream?: Buffer) => {
    offsets[n] = pos;
    push(`${n} 0 obj\n`);
    push(body);
    if (stream) {
      push('\nstream\n');
      push(stream);
      push('\nendstream');
    }
    push('\nendobj\n');
  };

  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  // object numbers: 1 catalog, 2 pages, 3 info, then per page: page, contents, image
  const n = pages.length;
  const pageObj = (i: number) => 4 + i * 3;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Producer (Orbit Badge Station) /Title ${pdfString(o.title ?? 'Badge')} >>`);
  pages.forEach((p, i) => {
    const wPt = (p.width / o.dpi) * 72;
    const hPt = (p.height / o.dpi) * 72;
    const content = Buffer.from(`q\n${fmt(wPt)} 0 0 ${fmt(hPt)} 0 0 cm\n/Im0 Do\nQ\n`, 'latin1');
    const raw = bpc === 1 ? pack1bit(p) : p.data;
    const img = deflateSync(raw, { level: 6 });
    obj(
      pageObj(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(wPt)} ${fmt(hPt)}] /Resources << /XObject << /Im0 ${pageObj(i) + 2} 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`,
    );
    obj(pageObj(i) + 1, `<< /Length ${content.length} >>`, content);
    obj(
      pageObj(i) + 2,
      `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceGray /BitsPerComponent ${bpc} /Interpolate false /Filter /FlateDecode /Length ${img.length} >>`,
      img,
    );
  });
  const total = 4 + n * 3;
  const xref = pos;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(chunks));
}
