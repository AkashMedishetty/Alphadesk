/**
 * Text shaping (via opentype.js glyph substitution + GPOS kerning), font fallback, unsupported-character
 * stripping, auto-fit (shrink to fit, wrap up to N lines, ellipsis as a last resort) and drawing.
 * Isomorphic.
 */
import type { OtGlyph } from 'opentype.js';
import { type BadgeFont, type FontSet, glyphOutline, hasGlyph, kerning, pickFace } from './font.ts';
import { Path, appendCommands, fillPath } from './raster.ts';
import type { GrayBitmap, PixelRect } from './bitmap.ts';

export interface PositionedGlyph {
  font: BadgeFont;
  glyph: OtGlyph;
  /** Pen x in em (at font size 1). */
  x: number;
}

export interface ShapedLine {
  glyphs: PositionedGlyph[];
  /** Advance width in em (letter-spacing excluded after the last glyph). */
  width: number;
  /** Ink extents in em: left bearing of first glyph and right edge of last glyph's ink. */
  inkLeft: number;
  inkRight: number;
}

export interface SanitizeResult {
  text: string;
  /** Characters that no font in the set can render (deduplicated, in order of appearance). */
  removed: string[];
}

const SPACE_LIKE = /[\t  -​  　]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩﻿]/g;

/**
 * Normalize text and drop characters that neither the primary face nor any fallback can render,
 * so we never print .notdef boxes. Newlines are preserved; other whitespace collapses to one space.
 */
export function sanitizeText(text: string, fonts: FontSet, weight = 400): SanitizeResult {
  const face = pickFace(fonts, weight);
  const norm = text.normalize('NFC').replace(CONTROL, '').replace(/\r\n?/g, '\n').replace(SPACE_LIKE, ' ');
  const removed: string[] = [];
  let out = '';
  for (const ch of norm) {
    if (ch === '\n' || ch === ' ') {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0)!;
    // combining marks are kept if the preceding base was kept and some font has them
    if (fontFor(cp, face, fonts.fallbacks)) out += ch;
    else if (!removed.includes(ch)) removed.push(ch);
  }
  const cleaned = out
    .split('\n')
    .map((l) => l.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
  return { text: cleaned, removed };
}

function fontFor(cp: number, primary: BadgeFont, fallbacks: BadgeFont[]): BadgeFont | null {
  if (hasGlyph(primary, cp)) return primary;
  for (const f of fallbacks) if (hasGlyph(f, cp)) return f;
  return null;
}

const shapeCache = new Map<string, ShapedLine>();
const SHAPE_CACHE_MAX = 4000;

/**
 * Shape one line of text at font size 1 (em units). Characters are split into runs by the first font
 * that covers them (primary face, then fallbacks). Uncovered characters are skipped.
 */
export function shapeLine(text: string, face: BadgeFont, fallbacks: BadgeFont[] = [], letterSpacingEm = 0): ShapedLine {
  const key = `${face.id}\u0001${letterSpacingEm}\u0001${fallbacks.map((f) => f.id).join(',')}\u0001${text}`;
  const hit = shapeCache.get(key);
  if (hit) return hit;

  // split into runs
  const runs: { font: BadgeFont; text: string }[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const f = ch === ' ' ? (runs.at(-1)?.font ?? face) : fontFor(cp, face, fallbacks);
    if (!f) continue;
    const last = runs.at(-1);
    if (last && last.font === f) last.text += ch;
    else runs.push({ font: f, text: ch });
  }
  const glyphs: PositionedGlyph[] = [];
  let x = 0;
  for (const run of runs) {
    const gs = run.font.ot.stringToGlyphs(run.text);
    const upem = run.font.unitsPerEm;
    for (let i = 0; i < gs.length; i++) {
      const g = gs[i]!;
      if (glyphs.length > 0 && letterSpacingEm) x += letterSpacingEm;
      glyphs.push({ font: run.font, glyph: g, x });
      x += (g.advanceWidth ?? 0) / upem;
      if (i < gs.length - 1) x += kerning(run.font, g.index, gs[i + 1]!.index);
    }
  }
  let inkLeft = 0;
  let inkRight = x;
  if (glyphs.length > 0) {
    const first = glyphs[0]!;
    const o1 = glyphOutline(first.font, first.glyph);
    inkLeft = o1.cmds.length ? first.x + o1.xMin : 0;
    // last glyph with ink
    for (let i = glyphs.length - 1; i >= 0; i--) {
      const g = glyphs[i]!;
      const o = glyphOutline(g.font, g.glyph);
      if (o.cmds.length) {
        inkRight = g.x + o.xMax;
        break;
      }
    }
  }
  const shaped: ShapedLine = { glyphs, width: x, inkLeft, inkRight };
  if (shapeCache.size >= SHAPE_CACHE_MAX) shapeCache.clear();
  shapeCache.set(key, shaped);
  return shaped;
}

export interface FitOptions {
  /** Box size in px. */
  width: number;
  height: number;
  /** Font size bounds in px (em size). */
  maxSize: number;
  minSize: number;
  maxLines?: number;
  /** Line advance as a multiple of font size (default 1.08). */
  lineHeight?: number;
  letterSpacingEm?: number;
  /** Use ink bounds (optical) instead of advance widths when checking width. Default true. */
  optical?: boolean;
  /** Text has no descenders (e.g. all caps): size against cap height only. */
  capsOnly?: boolean;
}

export interface FitResult {
  lines: string[];
  shaped: ShapedLine[];
  /** Chosen font size in px. */
  size: number;
  /** True when text had to be cut with an ellipsis. */
  truncated: boolean;
  /** Height of the text block (cap-top of first line to descender of last) in px. */
  blockHeight: number;
  /** Block height ignores descenders (all-caps). */
  capsOnly?: boolean;
}

function lineInkWidth(s: ShapedLine, optical: boolean): number {
  return optical ? Math.max(0, s.inkRight - s.inkLeft) : s.width;
}

function blockHeightEm(face: BadgeFont, lines: number, lh: number, capsOnly = false): number {
  return face.capHeight + (lines - 1) * lh + (capsOnly ? 0 : face.descent);
}

/**
 * Greedy word wrap at a given size; returns null if a single word does not fit the width.
 * Explicit "\n" always breaks.
 */
function wrapAt(
  paragraphs: string[][],
  widthEm: number,
  face: BadgeFont,
  fallbacks: BadgeFont[],
  ls: number,
  optical: boolean,
): string[] | null {
  const lines: string[] = [];
  for (const words of paragraphs) {
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const cand = cur ? `${cur} ${w}` : w;
      if (lineInkWidth(shapeLine(cand, face, fallbacks, ls), optical) <= widthEm + 1e-9) {
        cur = cand;
        continue;
      }
      if (!cur) return null; // single word too wide
      lines.push(cur);
      if (lineInkWidth(shapeLine(w, face, fallbacks, ls), optical) > widthEm + 1e-9) return null;
      cur = w;
    }
    lines.push(cur);
  }
  return lines;
}

/** Cut `text` and append an ellipsis so it fits `widthEm`. */
export function ellipsize(text: string, widthEm: number, face: BadgeFont, fallbacks: BadgeFont[] = [], ls = 0, optical = true): string {
  if (lineInkWidth(shapeLine(text, face, fallbacks, ls), optical) <= widthEm) return text;
  const ell = hasGlyph(face, 0x2026) ? '…' : '...';
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  // binary search the longest prefix that fits with the ellipsis
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const cand = chars.slice(0, mid).join('').trimEnd() + ell;
    if (lineInkWidth(shapeLine(cand, face, fallbacks, ls), optical) <= widthEm) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? ell : chars.slice(0, lo).join('').trimEnd() + ell;
}

/**
 * Find the largest font size in [minSize, maxSize] such that the text fits the box in at most
 * `maxLines` lines. If even `minSize` doesn't fit, lines are truncated with an ellipsis.
 */
export function fitText(text: string, face: BadgeFont, fallbacks: BadgeFont[], o: FitOptions): FitResult {
  const maxLines = Math.max(1, o.maxLines ?? 1);
  const lh = o.lineHeight ?? 1.08;
  const ls = o.letterSpacingEm ?? 0;
  const optical = o.optical ?? true;
  const caps = o.capsOnly ?? false;
  const paragraphs = text.split('\n').map((p) => p.split(' ').filter(Boolean));
  const minSize = Math.min(o.minSize, o.maxSize);

  const tryAt = (size: number): string[] | null => {
    const lines = wrapAt(paragraphs, o.width / size, face, fallbacks, ls, optical);
    if (!lines || lines.length > maxLines) return null;
    if (blockHeightEm(face, lines.length, lh, caps) * size > o.height + 1e-6) return null;
    return lines;
  };
  const finish = (lines: string[], size: number, truncated: boolean): FitResult => ({
    lines,
    shaped: lines.map((l) => shapeLine(l, face, fallbacks, ls)),
    size,
    truncated,
    blockHeight: blockHeightEm(face, lines.length, lh, caps) * size,
    capsOnly: caps,
  });

  if (!text.trim()) return { lines: [], shaped: [], size: o.maxSize, truncated: false, blockHeight: 0 };

  // Upper bound from height for a single line
  const hiByHeight = o.height / blockHeightEm(face, 1, lh, caps);
  let hi = Math.min(o.maxSize, hiByHeight);
  if (hi >= minSize) {
    const direct = tryAt(hi);
    if (direct) return finish(direct, hi, false);
    if (tryAt(minSize)) {
      let lo = minSize;
      for (let i = 0; i < 18 && hi - lo > 0.05; i++) {
        const mid = (lo + hi) / 2;
        if (tryAt(mid)) lo = mid;
        else hi = mid;
      }
      return finish(tryAt(lo)!, lo, false);
    }
  }

  // Last resort: minSize (or what height allows), wrap greedily, cut to fit with ellipsis
  const size = Math.min(minSize, hiByHeight);
  const widthEm = o.width / size;
  const linesAllowed = Math.max(1, Math.min(maxLines, Math.floor((o.height / size - face.capHeight - (caps ? 0 : face.descent)) / lh) + 1));
  const lines: string[] = [];
  for (const words of paragraphs) {
    let cur = '';
    for (const w of words) {
      const cand = cur ? `${cur} ${w}` : w;
      if (!cur || lineInkWidth(shapeLine(cand, face, fallbacks, ls), optical) <= widthEm) cur = cand;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    lines.push(cur);
  }
  let out = lines;
  if (out.length > linesAllowed) {
    const head = out.slice(0, linesAllowed - 1);
    const rest = out.slice(linesAllowed - 1).join(' ');
    out = [...head, rest];
  }
  out = out.map((l) => ellipsize(l, widthEm, face, fallbacks, ls, optical));
  return finish(out, size, true);
}

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

export interface DrawTextOptions {
  /** Box in px. */
  x: number;
  y: number;
  width: number;
  height: number;
  align?: HAlign;
  valign?: VAlign;
  lineHeight?: number;
  /** Gray value (0 black, 255 white). */
  value?: number;
  clip?: PixelRect;
  /** Align ink edges (not advance boxes) to the box edges. Default true. */
  optical?: boolean;
}

/** Draw a fitted text block into the bitmap. Returns the ink box drawn (px). */
export function drawFitted(b: GrayBitmap, fit: FitResult, face: BadgeFont, o: DrawTextOptions): PixelRect | null {
  if (fit.lines.length === 0) return null;
  const size = fit.size;
  const lh = (o.lineHeight ?? 1.08) * size;
  const optical = o.optical ?? true;
  const capH = face.capHeight * size;
  const n = fit.lines.length;
  let firstBaseline: number;
  switch (o.valign ?? 'middle') {
    case 'top':
      firstBaseline = o.y + capH;
      break;
    case 'bottom':
      firstBaseline = o.y + o.height - face.descent * size - (n - 1) * lh;
      break;
    default: {
      // centre the ink block: cap top → last baseline (+ descender unless all caps)
      const block = capH + (n - 1) * lh + (fit.capsOnly ? 0 : face.descent * size);
      firstBaseline = o.y + (o.height - block) / 2 + capH;
    }
  }
  const path = new Path(Math.max(0.1, Math.min(0.25, size / 400)));
  let ix0 = Infinity;
  let ix1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const s = fit.shaped[i]!;
    if (s.glyphs.length === 0) continue;
    const left = optical ? s.inkLeft : 0;
    const w = (optical ? s.inkRight - s.inkLeft : s.width) * size;
    let x: number;
    switch (o.align ?? 'left') {
      case 'center':
        x = o.x + (o.width - w) / 2;
        break;
      case 'right':
        x = o.x + o.width - w;
        break;
      default:
        x = o.x;
    }
    const originX = x - left * size;
    const baseline = firstBaseline + i * lh;
    for (const pg of s.glyphs) {
      const outline = glyphOutline(pg.font, pg.glyph);
      if (outline.cmds.length === 0) continue;
      appendCommands(path, outline.cmds, size, size, originX + pg.x * size, baseline);
    }
    ix0 = Math.min(ix0, x);
    ix1 = Math.max(ix1, x + w);
  }
  fillPath(b, path, { value: o.value ?? 0, clip: o.clip });
  const top = firstBaseline - capH;
  return { x0: ix0, y0: top, x1: ix1, y1: firstBaseline + (n - 1) * lh + face.descent * size };
}

/** Convenience: draw a single line of text at a baseline (no fitting). Returns the advance width in px. */
export function drawLine(
  b: GrayBitmap,
  text: string,
  face: BadgeFont,
  fallbacks: BadgeFont[],
  x: number,
  baseline: number,
  size: number,
  opts: { value?: number; clip?: PixelRect; letterSpacingEm?: number } = {},
): number {
  const s = shapeLine(text, face, fallbacks, opts.letterSpacingEm ?? 0);
  const path = new Path(0.2);
  for (const pg of s.glyphs) {
    const outline = glyphOutline(pg.font, pg.glyph);
    if (outline.cmds.length) appendCommands(path, outline.cmds, size, size, x + pg.x * size, baseline);
  }
  fillPath(b, path, { value: opts.value ?? 0, clip: opts.clip });
  return s.width * size;
}
