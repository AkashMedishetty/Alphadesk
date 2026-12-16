/** Node-only font helpers: read the bundled Inter TTFs from the package's assets/ directory. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DEFAULT_FONT_ASSETS, type FontSet, createFontSet, loadFont } from '../font.ts';

/** Absolute path of the package's assets/ directory. */
export const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets');

/** Bytes of the bundled font closest to `weight` (400, 600 or 800). */
export function getDefaultFontBytes(weight = 400): Uint8Array {
  let best = DEFAULT_FONT_ASSETS[0]!;
  for (const a of DEFAULT_FONT_ASSETS) if (Math.abs(a.weight - weight) < Math.abs(best.weight - weight)) best = a;
  return new Uint8Array(readFileSync(join(ASSETS_DIR, best.file)));
}

let cached: FontSet | null = null;

/**
 * Load the bundled Inter faces (cached per process). `fallbackFiles` are extra TTF/OTF paths used for
 * characters Inter lacks (e.g. NotoSansDevanagari-Regular.ttf).
 */
export function loadDefaultFonts(fallbackFiles: string[] = []): FontSet {
  if (cached && fallbackFiles.length === 0) return cached;
  const faces = DEFAULT_FONT_ASSETS.map((a) =>
    loadFont(new Uint8Array(readFileSync(join(ASSETS_DIR, a.file))), { family: 'Inter', weight: a.weight }),
  );
  const fallbacks = fallbackFiles.map((f) => loadFont(new Uint8Array(readFileSync(f))));
  const set = createFontSet(faces, fallbacks);
  if (fallbackFiles.length === 0) cached = set;
  return set;
}
