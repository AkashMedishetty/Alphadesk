// Renders the Orbit PNG icons (192, 512, maskable 512) with no dependencies: analytic shapes,
// 4×4 supersampling, PNG encoded with node:zlib. Run: node scripts/gen-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BG = [10, 12, 15];
const ACCENT = [142, 157, 255];
const CORE = [238, 241, 245];

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Color + alpha of the icon at a point in 512-unit space. */
function sample(x, y, maskable) {
  // Background: rounded square (or full bleed for maskable).
  if (!maskable) {
    const r = 112;
    const cx = Math.min(Math.max(x, r), 512 - r);
    const cy = Math.min(Math.max(y, r), 512 - r);
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
  }
  // Content (scaled into the maskable safe zone).
  const s = maskable ? 0.72 : 1;
  const ux = (x - 256) / s + 256;
  const uy = (y - 256) / s + 256;
  const d = Math.hypot(ux - 256, uy - 256);
  if (Math.hypot(ux - 388, uy - 170) <= 38) return ACCENT;
  if (d <= 62) return CORE;
  if (Math.abs(d - 150) <= 15) return ACCENT;
  return BG;
}

function render(size, maskable = false) {
  const out = Buffer.alloc(size * size * 4);
  const N = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const x = ((px + (sx + 0.5) / N) / size) * 512;
          const y = ((py + (sy + 0.5) / N) / size) * 512;
          const c = sample(x, y, maskable);
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a++;
          }
        }
      }
      const i = (py * size + px) * 4;
      out[i] = a ? Math.round(r / a) : 0;
      out[i + 1] = a ? Math.round(g / a) : 0;
      out[i + 2] = a ? Math.round(b / a) : 0;
      out[i + 3] = Math.round((a / (N * N)) * 255);
    }
  }
  return png(size, out);
}

const dir = fileURLToPath(new URL('../public/', import.meta.url));
writeFileSync(dir + 'icon-192.png', render(192));
writeFileSync(dir + 'icon-512.png', render(512));
writeFileSync(dir + 'icon-maskable-512.png', render(512, true));
console.log('icons written to', dir);
