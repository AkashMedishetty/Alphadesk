/**
 * Font loading (opentype.js) and font sets with weights + fallbacks. Isomorphic.
 *
 * The bundled face is Inter (SIL Open Font License 1.1, see assets/LICENSE-Inter-OFL.txt):
 * Regular 400, SemiBold 600, ExtraBold 800. In Node use `loadDefaultFonts()` from `@orbit/badge-core/node`;
 * in the browser fetch `DEFAULT_FONT_ASSETS` relative to where the kiosk serves `assets/`
 * (see `loadFontsFromUrls`).
 */
import * as ot from 'opentype.js';
import type { OtFont, OtGlyph } from 'opentype.js';
import type { PathCommand } from './raster.ts';

export interface BadgeFont {
  /** Stable id used for caches, e.g. "Inter-800". */
  id: string;
  family: string;
  /** CSS-like weight (100…900). */
  weight: number;
  ot: OtFont;
  unitsPerEm: number;
  /** All metrics below are in em (font units / unitsPerEm). Descent is positive. */
  ascent: number;
  descent: number;
  capHeight: number;
  xHeight: number;
}

export interface FontSet {
  /** Faces of the primary family, any weights. */
  faces: BadgeFont[];
  /** Fallback faces tried (in order) for characters the primary face lacks (e.g. Noto Sans Devanagari). */
  fallbacks: BadgeFont[];
}

/** Bundled font files, relative to the package's `assets/` directory. */
export const DEFAULT_FONT_ASSETS: ReadonlyArray<{ weight: number; file: string }> = [
  { weight: 400, file: 'Inter-Regular.ttf' },
  { weight: 600, file: 'Inter-SemiBold.ttf' },
  { weight: 800, file: 'Inter-ExtraBold.ttf' },
];
/** Path of the asset directory relative to the package root. */
export const FONT_ASSET_DIR = 'assets/';
export const FONT_LICENSE_FILE = 'LICENSE-Inter-OFL.txt';

type ParseFn = (buf: ArrayBuffer, opts?: Record<string, unknown>) => OtFont;
const parseFont: ParseFn = ((ot as unknown as { parse?: ParseFn }).parse ??
  (ot as unknown as { default?: { parse?: ParseFn } }).default?.parse) as ParseFn;

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

let fontCounter = 0;

/** Parse a TTF/OTF/WOFF font. `meta` overrides the family/weight read from the font tables. */
export function loadFont(bytes: ArrayBuffer | Uint8Array, meta: { family?: string; weight?: number } = {}): BadgeFont {
  if (typeof parseFont !== 'function') throw new Error('opentype.js parse() not available');
  const f = parseFont(toArrayBuffer(bytes));
  const upem = f.unitsPerEm || 1000;
  const os2 = f.tables['os2'] as Record<string, number> | undefined;
  const hhea = f.tables['hhea'] as Record<string, number> | undefined;
  const family =
    meta.family ??
    f.names['typographicFamily']?.['en'] ??
    f.names['fontFamily']?.['en'] ??
    `font${++fontCounter}`;
  const weight = meta.weight ?? os2?.['usWeightClass'] ?? 400;
  const ascent = (hhea?.['ascender'] ?? f.ascender) / upem;
  const descent = Math.abs(hhea?.['descender'] ?? f.descender) / upem;
  let capHeight = (os2?.['sCapHeight'] ?? 0) / upem;
  let xHeight = (os2?.['sxHeight'] ?? 0) / upem;
  if (!capHeight) capHeight = glyphHeight(f, 'H') || ascent * 0.7;
  if (!xHeight) xHeight = glyphHeight(f, 'x') || capHeight * 0.72;
  return {
    id: `${family}-${weight}-${++fontCounter}`,
    family,
    weight,
    ot: f,
    unitsPerEm: upem,
    ascent,
    descent,
    capHeight,
    xHeight,
  };
}

function glyphHeight(f: OtFont, ch: string): number {
  const gi = f.charToGlyphIndex(ch);
  if (!gi) return 0;
  const cmds = f.glyphs.get(gi).getPath(0, 0, f.unitsPerEm).commands;
  let minY = 0;
  for (const c of cmds) if (c.y !== undefined && c.y < minY) minY = c.y;
  return -minY / f.unitsPerEm;
}

export function createFontSet(faces: BadgeFont[], fallbacks: BadgeFont[] = []): FontSet {
  if (faces.length === 0) throw new Error('createFontSet: at least one face is required');
  return { faces: [...faces].sort((a, b) => a.weight - b.weight), fallbacks };
}

/** Pick the face closest to `weight` (ties resolve to the heavier face for weight ≥ 500). */
export function pickFace(set: FontSet, weight = 400): BadgeFont {
  let best = set.faces[0]!;
  let bestD = Infinity;
  for (const f of set.faces) {
    const d = Math.abs(f.weight - weight);
    if (d < bestD || (d === bestD && weight >= 500 && f.weight > best.weight)) {
      best = f;
      bestD = d;
    }
  }
  return best;
}

/**
 * Browser/any-runtime loader: fetch the bundled fonts from `baseUrl` (the URL where `assets/` is served).
 * `fetchFn` defaults to the global fetch.
 */
export async function loadFontsFromUrls(
  baseUrl: string,
  fetchFn: (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }> = (u) =>
    fetch(u),
  fallbackUrls: string[] = [],
): Promise<FontSet> {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const get = async (url: string): Promise<ArrayBuffer> => {
    const r = await fetchFn(url);
    if (!r.ok) throw new Error(`font fetch failed ${r.status}: ${url}`);
    return r.arrayBuffer();
  };
  const faces = await Promise.all(
    DEFAULT_FONT_ASSETS.map(async (a) => loadFont(await get(base + a.file), { family: 'Inter', weight: a.weight })),
  );
  const fallbacks = await Promise.all(fallbackUrls.map(async (u) => loadFont(await get(u))));
  return createFontSet(faces, fallbacks);
}

// ---------------------------------------------------------------------------------------------
// Glyph access helpers (cached)

const coverageCache = new WeakMap<BadgeFont, Map<number, boolean>>();

/** True if the face has a real (non-.notdef) glyph for this code point. */
export function hasGlyph(font: BadgeFont, codePoint: number): boolean {
  let m = coverageCache.get(font);
  if (!m) {
    m = new Map();
    coverageCache.set(font, m);
  }
  let v = m.get(codePoint);
  if (v === undefined) {
    v = font.ot.charToGlyphIndex(String.fromCodePoint(codePoint)) > 0;
    m.set(codePoint, v);
  }
  return v;
}

export interface GlyphOutline {
  /** Commands in em units, y down, origin at the glyph's baseline-left. */
  cmds: PathCommand[];
  /** Ink extents in em. */
  xMin: number;
  xMax: number;
}

const outlineCache = new WeakMap<OtGlyph, GlyphOutline>();

export function glyphOutline(font: BadgeFont, g: OtGlyph): GlyphOutline {
  let o = outlineCache.get(g);
  if (o) return o;
  const p = g.getPath(0, 0, 1); // fontSize 1 → coordinates already in em, y flipped (y down)
  const cmds: PathCommand[] = [];
  let xMin = Infinity;
  let xMax = -Infinity;
  const track = (x: number | undefined) => {
    if (x === undefined) return;
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
  };
  for (const c of p.commands) {
    switch (c.type) {
      case 'M':
      case 'L':
        cmds.push({ type: c.type, x: c.x!, y: c.y! });
        track(c.x);
        break;
      case 'Q':
        cmds.push({ type: 'Q', x1: c.x1!, y1: c.y1!, x: c.x!, y: c.y! });
        track(c.x);
        track(c.x1);
        break;
      case 'C':
        cmds.push({ type: 'C', x1: c.x1!, y1: c.y1!, x2: c.x2!, y2: c.y2!, x: c.x!, y: c.y! });
        track(c.x);
        track(c.x1);
        track(c.x2);
        break;
      case 'Z':
        cmds.push({ type: 'Z' });
        break;
    }
  }
  if (xMin === Infinity) {
    xMin = 0;
    xMax = 0;
  }
  o = { cmds, xMin, xMax };
  outlineCache.set(g, o);
  void font;
  return o;
}

const kernCache = new WeakMap<BadgeFont, { tables: unknown }>();

/** Kerning between two glyph indices in em. */
export function kerning(font: BadgeFont, left: number, right: number): number {
  let k = kernCache.get(font);
  if (!k) {
    let tables: unknown = null;
    try {
      tables = font.ot.position.getKerningTables(font.ot.position.getDefaultScriptName());
    } catch {
      tables = null;
    }
    k = { tables };
    kernCache.set(font, k);
  }
  try {
    const v = k.tables
      ? font.ot.position.getKerningValue(k.tables, left, right)
      : font.ot.getKerningValue(left, right);
    return (v || 0) / font.unitsPerEm;
  } catch {
    return 0;
  }
}
