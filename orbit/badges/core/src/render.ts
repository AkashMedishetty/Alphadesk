/**
 * Badge rendering: template + attendee → full-page GrayBitmap at the printer's resolution.
 * Isomorphic; the kiosk preview and the printed page come from the exact same code.
 */
import {
  type GrayBitmap,
  type PixelRect,
  createBitmap,
  cropMarks,
  dashedLine,
  fillRect,
  multiplyInto,
  rotate180,
  rotate90,
  scaleBitmap,
} from './bitmap.ts';
import { type FontSet, pickFace } from './font.ts';
import { encodeQr, drawQr } from './qr.ts';
import { Path, fillPath } from './raster.ts';
import {
  type BadgeSlot,
  type BadgeTemplate,
  type TemplateElement,
  badgesPerSheet,
  slotFootprint,
} from './templates.ts';
import { drawFitted, fitText, sanitizeText } from './text.ts';

export interface Attendee {
  /** Unique attendee code (printed as QR). */
  code: string;
  first?: string;
  last?: string;
  company?: string;
  title?: string;
  category?: string;
  email?: string;
  phone?: string;
  extra?: Record<string, string | number | boolean | null | undefined>;
}

/** Event-level values available to templates (`event`, `eventDate`, `venue`, `backText`, custom keys). */
export interface RenderContext {
  eventName?: string;
  eventDate?: string;
  venue?: string;
  backText?: string;
  [key: string]: string | undefined;
}

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface RenderOptions {
  fonts: FontSet;
  /** Output resolution (dots per inch). Default 300. */
  dpi?: number;
  /** Optional logo (grayscale; white is transparent). */
  logo?: GrayBitmap | null;
  /** Badge position on the sheet for multi-up templates (renderBadge only). Default 0. */
  slot?: number;
  context?: RenderContext;
  /** Printer's unprintable margins (mm). Content is shrunk to stay inside if needed. Default 4 mm. */
  printerMarginMm?: number | Margins;
  /** Override template crop marks (true = template default or 3 mm marks, false = none). */
  cropMarks?: boolean;
  /** Draw fold guides when the template defines them. Default true. */
  foldGuides?: boolean;
}

export interface RenderedPage extends GrayBitmap {
  dpi: number;
  templateId: string;
  /** Non-fatal problems: stripped characters, truncated text, missing QR payload… */
  warnings: string[];
}

export const DEFAULT_PRINTER_MARGIN_MM = 4;

export function mmToPx(mm: number, dpi: number): number {
  return (mm / 25.4) * dpi;
}

export function pageSizePx(t: BadgeTemplate, dpi: number): { width: number; height: number } {
  return { width: Math.round(mmToPx(t.page.width, dpi)), height: Math.round(mmToPx(t.page.height, dpi)) };
}

function normMargins(m: number | Margins | undefined): Margins {
  if (m === undefined) m = DEFAULT_PRINTER_MARGIN_MM;
  if (typeof m === 'number') return { top: m, right: m, bottom: m, left: m };
  return m;
}

/** Resolve a field name against attendee + context. */
export function resolveField(field: string, a: Attendee, ctx: RenderContext = {}): string {
  const s = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();
  switch (field) {
    case 'first':
    case 'last':
    case 'company':
    case 'title':
    case 'category':
    case 'code':
    case 'email':
    case 'phone':
      return s(a[field]);
    case 'fullName':
      return [s(a.first), s(a.last)].filter(Boolean).join(' ');
    case 'initials':
      return [s(a.first), s(a.last)]
        .filter(Boolean)
        .map((x) => Array.from(x)[0]!.toUpperCase())
        .join('');
    case 'event':
    case 'eventName':
      return s(ctx.eventName ?? ctx['event']);
    default:
      if (field.startsWith('extra.')) return s(a.extra?.[field.slice(6)]);
      return s(a.extra?.[field] ?? ctx[field]);
  }
}

function elementValue(el: TemplateElement, a: Attendee, ctx: RenderContext): string {
  let v = '';
  if (el.field) v = resolveField(el.field, a, ctx);
  else if (el.text !== undefined) v = el.text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, f: string) => resolveField(f, a, ctx));
  if (!v && el.fallback) v = el.fallback;
  return v;
}

interface FaceTransform {
  /** px per mm */
  ppm: number;
  /** uniform content scale about the face centre (≤ 1) */
  scale: number;
  cx: number;
  cy: number;
}

function boxPx(t: FaceTransform, b: { x: number; y: number; w: number; h: number }) {
  const s = t.scale;
  return {
    x: t.cx + (b.x * t.ppm - t.cx) * s,
    y: t.cy + (b.y * t.ppm - t.cy) * s,
    w: b.w * t.ppm * s,
    h: b.h * t.ppm * s,
  };
}

const scaledLogoCache = new WeakMap<GrayBitmap, Map<string, GrayBitmap>>();

function scaledLogo(logo: GrayBitmap, w: number, h: number): GrayBitmap {
  let m = scaledLogoCache.get(logo);
  if (!m) {
    m = new Map();
    scaledLogoCache.set(logo, m);
  }
  const key = `${w}x${h}`;
  let s = m.get(key);
  if (!s) {
    s = scaleBitmap(logo, w, h);
    m.set(key, s);
  }
  return s;
}

/** Render one face (front/back) of a badge into its own bitmap (badge size at dpi). */
export function renderFace(
  template: BadgeTemplate,
  face: 'front' | 'back',
  attendee: Attendee,
  opts: RenderOptions,
  contentScale = 1,
  warnings: string[] = [],
): GrayBitmap {
  const dpi = opts.dpi ?? 300;
  const ppm = dpi / 25.4;
  const W = Math.round(template.badge.width * ppm);
  const H = Math.round(template.badge.height * ppm);
  const bmp = createBitmap(W, H);
  const tf: FaceTransform = { ppm, scale: contentScale, cx: W / 2, cy: H / 2 };
  const ctx = opts.context ?? {};
  const els = face === 'front' ? template.front : (template.back ?? []);
  const ptToPx = (pt: number) => (pt / 72) * dpi * contentScale;
  const clip: PixelRect = { x0: 0, y0: 0, x1: W, y1: H };
  for (const el of els) drawElement(bmp, el, attendee, ctx, opts, tf, ptToPx, clip, warnings, face);
  return bmp;
}

function drawElement(
  bmp: GrayBitmap,
  el: TemplateElement,
  attendee: Attendee,
  ctx: RenderContext,
  opts: RenderOptions,
  tf: FaceTransform,
  ptToPx: (pt: number) => number,
  clip: PixelRect,
  warnings: string[],
  where: string,
): void {
  const label = `${where}.${el.id ?? el.field ?? el.type}`;
  const b = boxPx(tf, el.box);
  const gray = el.gray ?? 0;
  const hideIfEmpty = el.hideIfEmpty ?? true;
  switch (el.type) {
    case 'rule': {
      const th = Math.max(1, (el.thicknessMm ?? 0.3) * tf.ppm * tf.scale);
      if (el.box.h > el.box.w) fillRect(bmp, b.x + b.w / 2 - th / 2, b.y, th, b.h, gray, clip);
      else fillRect(bmp, b.x, b.y + b.h / 2 - th / 2, b.w, th, gray, clip);
      return;
    }
    case 'box': {
      const th = Math.max(1, (el.thicknessMm ?? 0.3) * tf.ppm * tf.scale);
      const r = (el.radiusMm ?? 0) * tf.ppm * tf.scale;
      const p = new Path().roundRect(b.x, b.y, b.w, b.h, r);
      // inner contour reversed via even-odd
      p.roundRect(b.x + th, b.y + th, b.w - 2 * th, b.h - 2 * th, Math.max(0, r - th));
      fillPath(bmp, p, { value: gray, clip, fillRule: 'evenodd' });
      return;
    }
    case 'logo': {
      const logo = opts.logo;
      if (!logo) return;
      const s = Math.min(b.w / logo.width, b.h / logo.height);
      const lw = Math.max(1, Math.round(logo.width * s));
      const lh = Math.max(1, Math.round(logo.height * s));
      const al = el.align ?? 'center';
      const va = el.valign ?? 'middle';
      const x = Math.round(al === 'left' ? b.x : al === 'right' ? b.x + b.w - lw : b.x + (b.w - lw) / 2);
      const y = Math.round(va === 'top' ? b.y : va === 'bottom' ? b.y + b.h - lh : b.y + (b.h - lh) / 2);
      multiplyInto(bmp, scaledLogo(logo, lw, lh), x, y, clip);
      return;
    }
    case 'qr': {
      const payload = elementValue(el.field || el.text !== undefined ? el : { ...el, field: 'code' }, attendee, ctx);
      if (!payload) {
        if (!hideIfEmpty) warnings.push(`${label}: no QR payload`);
        else warnings.push(`${label}: attendee has no code; QR omitted`);
        return;
      }
      let m;
      try {
        m = encodeQr(payload, el.ecc ?? 'M');
      } catch (e) {
        warnings.push(`${label}: QR encode failed (${(e as Error).message})`);
        return;
      }
      const drawn = drawQr(bmp, m, b.x, b.y, b.w, b.h, {
        quietZone: el.quietZone ?? 2,
        clip,
        align: el.align ?? 'center',
        valign: el.valign ?? 'middle',
      });
      if (!drawn) warnings.push(`${label}: box too small for QR`);
      else if (drawn.modulePx < 3) warnings.push(`${label}: QR modules only ${drawn.modulePx}px — may not scan`);
      return;
    }
    case 'band':
    case 'text': {
      let raw = elementValue(el, attendee, ctx);
      if (!raw) {
        if (el.type === 'band' && !hideIfEmpty) {
          drawBandShape(bmp, b, el, tf, clip);
        }
        return;
      }
      if (el.uppercase) raw = raw.toUpperCase();
      const weight = el.weight ?? 400;
      const { text, removed } = sanitizeText(raw, opts.fonts, weight);
      if (removed.length) warnings.push(`${label}: removed unsupported characters "${removed.join('')}"`);
      if (!text) {
        if (el.type === 'band') drawBandShape(bmp, b, el, tf, clip);
        return;
      }
      const face = pickFace(opts.fonts, weight);
      let tb = b;
      let value = gray;
      if (el.type === 'band' || el.inverted) {
        if (el.type === 'band') drawBandShape(bmp, b, el, tf, clip);
        else fillRect(bmp, b.x, b.y, b.w, b.h, 0, clip);
        value = 255;
        const padX = (el.padMm ?? (el.type === 'band' ? 5 : 1)) * tf.ppm * tf.scale;
        const padY = el.type === 'band' ? b.h * 0.24 : 0;
        tb = { x: b.x + padX, y: b.y + padY, w: Math.max(1, b.w - 2 * padX), h: Math.max(1, b.h - 2 * padY) };
      }
      const maxPx = ptToPx(el.maxFontPt ?? 12);
      const minPx = ptToPx(el.minFontPt ?? Math.min(6, el.maxFontPt ?? 6));
      const fit = fitText(text, face, opts.fonts.fallbacks, {
        width: tb.w,
        height: tb.h,
        capsOnly: Boolean(el.uppercase) && !/[\p{Ll}]/u.test(text) && !/[,;QJ]/.test(text),
        maxSize: maxPx,
        minSize: minPx,
        maxLines: el.maxLines ?? 1,
        lineHeight: el.lineHeight,
        letterSpacingEm: el.letterSpacing ?? 0,
      });
      if (fit.truncated) warnings.push(`${label}: text truncated to fit`);
      drawFitted(bmp, fit, face, {
        x: tb.x,
        y: tb.y,
        width: tb.w,
        height: tb.h,
        align: el.align ?? (el.type === 'band' ? 'center' : 'left'),
        valign: el.valign ?? 'middle',
        lineHeight: el.lineHeight,
        value,
        clip,
      });
      return;
    }
  }
}

function drawBandShape(
  bmp: GrayBitmap,
  b: { x: number; y: number; w: number; h: number },
  el: TemplateElement,
  tf: FaceTransform,
  clip: PixelRect,
): void {
  const r = (el.radiusMm ?? 0) * tf.ppm * tf.scale;
  if (r > 0) fillPath(bmp, new Path().roundRect(b.x, b.y, b.w, b.h, r), { value: el.gray ?? 0, clip });
  else fillRect(bmp, b.x, b.y, b.w, b.h, el.gray ?? 0, clip);
}

/**
 * Uniform content scale so every slot's safe area fits inside the printer's printable area
 * (1 when the template's safe margins already cover the printer margins).
 */
export function contentScaleFor(t: BadgeTemplate, printerMargins: Margins): number {
  const P = {
    x0: printerMargins.left,
    y0: printerMargins.top,
    x1: t.page.width - printerMargins.right,
    y1: t.page.height - printerMargins.bottom,
  };
  let s = 1;
  for (const slot of t.slots) {
    const f = slotFootprint(t, slot);
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    const hw = f.w / 2 - t.safeMarginMm; // half extents of the safe area
    const hh = f.h / 2 - t.safeMarginMm;
    if (hw <= 0 || hh <= 0) continue;
    const lim = [
      (cx - P.x0) / hw,
      (P.x1 - cx) / hw,
      (cy - P.y0) / hh,
      (P.y1 - cy) / hh,
    ];
    for (const l of lim) if (l < s) s = l;
  }
  return Math.max(0.5, Math.min(1, s));
}

function rotateFace(face: GrayBitmap, rot: BadgeSlot['rotate']): GrayBitmap {
  switch (rot ?? 0) {
    case 90:
      return rotate90(face);
    case 180:
      return rotate180(face);
    case 270:
      return rotate180(rotate90(face));
    default:
      return face;
  }
}

function newPage(t: BadgeTemplate, dpi: number, warnings: string[]): RenderedPage {
  const { width, height } = pageSizePx(t, dpi);
  const b = createBitmap(width, height);
  return { ...b, dpi, templateId: t.id, warnings };
}

function printableClip(t: BadgeTemplate, dpi: number, m: Margins): PixelRect {
  const { width, height } = pageSizePx(t, dpi);
  return {
    x0: Math.round(mmToPx(m.left, dpi)),
    y0: Math.round(mmToPx(m.top, dpi)),
    x1: width - Math.round(mmToPx(m.right, dpi)),
    y1: height - Math.round(mmToPx(m.bottom, dpi)),
  };
}

function drawSlotDecorations(page: RenderedPage, t: BadgeTemplate, slot: BadgeSlot, dpi: number, clip: PixelRect, opts: RenderOptions): void {
  const wantMarks = opts.cropMarks ?? Boolean(t.cropMarks);
  if (!wantMarks) return;
  const cm = t.cropMarks ?? { lengthMm: 3, offsetMm: 1.2 };
  const f = slotFootprint(t, slot);
  const p = (mm: number) => mmToPx(mm, dpi);
  cropMarks(page, p(f.x), p(f.y), p(f.w), p(f.h), p(cm.lengthMm), p(cm.offsetMm), Math.max(1, p(0.12)), clip);
}

function drawSheetDecorations(page: RenderedPage, t: BadgeTemplate, dpi: number, clip: PixelRect, opts: RenderOptions, attendee: Attendee): void {
  const p = (mm: number) => mmToPx(mm, dpi);
  if ((opts.foldGuides ?? true) && t.foldLines) {
    const th = Math.max(1, p(0.15));
    const gray = 150;
    for (const x of t.foldLines.x ?? []) {
      dashedLine(page, 'v', p(x), clip.y0, p(t.page.height), p(2), p(1.5), th, gray, clip);
    }
    for (const y of t.foldLines.y ?? []) {
      dashedLine(page, 'h', p(y), clip.x0, p(t.page.width), p(2), p(1.5), th, gray, clip);
    }
  }
  if (t.sheet?.length) {
    const tf: FaceTransform = { ppm: dpi / 25.4, scale: 1, cx: 0, cy: 0 };
    for (const el of t.sheet) {
      drawElement(page, el, attendee, opts.context ?? {}, opts, tf, (pt) => (pt / 72) * dpi, clip, page.warnings, 'sheet');
    }
  }
}

/**
 * Render one attendee's badge onto a full page (media size) at `dpi`. For multi-up templates
 * `opts.slot` selects the badge position (e.g. one quadrant of an A4 4-up sheet).
 */
export function renderBadge(template: BadgeTemplate, attendee: Attendee, opts: RenderOptions): RenderedPage {
  const dpi = opts.dpi ?? 300;
  const per = badgesPerSheet(template);
  const pos = opts.slot ?? 0;
  if (!Number.isInteger(pos) || pos < 0 || pos >= per) throw new RangeError(`slot ${pos} out of range 0..${per - 1}`);
  return renderSheetPage(template, [{ attendee, pos }], opts, dpi);
}

/** Render many attendees onto as many pages as needed (multi-up fills every slot). */
export function renderSheet(template: BadgeTemplate, attendees: Attendee[], opts: RenderOptions): RenderedPage[] {
  const dpi = opts.dpi ?? 300;
  const per = badgesPerSheet(template);
  const pages: RenderedPage[] = [];
  for (let i = 0; i < attendees.length; i += per) {
    const chunk = attendees.slice(i, i + per).map((attendee, k) => ({ attendee, pos: k }));
    pages.push(renderSheetPage(template, chunk, opts, dpi));
  }
  return pages;
}

function renderSheetPage(
  template: BadgeTemplate,
  items: { attendee: Attendee; pos: number }[],
  opts: RenderOptions,
  dpi: number,
): RenderedPage {
  const warnings: string[] = [];
  const page = newPage(template, dpi, warnings);
  const margins = normMargins(opts.printerMarginMm);
  const clip = printableClip(template, dpi, margins);
  const scale = contentScaleFor(template, margins);
  if (scale < 0.999) warnings.push(`content scaled to ${(scale * 100).toFixed(1)}% to fit printer margins`);
  for (const { attendee, pos } of items) {
    const faceCache = new Map<string, GrayBitmap>();
    for (const slot of template.slots) {
      if (slot.badge !== pos) continue;
      let face = faceCache.get(slot.face);
      if (!face) {
        const fw: string[] = [];
        face = renderFace(template, slot.face, attendee, opts, scale, fw);
        for (const w of fw) if (!warnings.includes(w)) warnings.push(w);
        faceCache.set(slot.face, face);
      }
      const rotated = rotateFace(face, slot.rotate);
      multiplyInto(page, rotated, Math.round(mmToPx(slot.x, dpi)), Math.round(mmToPx(slot.y, dpi)), clip);
      drawSlotDecorations(page, template, slot, dpi, clip, opts);
    }
  }
  drawSheetDecorations(page, template, dpi, clip, opts, items[0]?.attendee ?? { code: '' });
  return page;
}

/** A recognisable test page: crop frame of the printable area, grey ramp, QR, sample text. */
export function renderTestPage(
  page: { width: number; height: number; media: string },
  opts: { fonts: FontSet; dpi?: number; printerName?: string; printerMarginMm?: number },
): RenderedPage {
  const dpi = opts.dpi ?? 300;
  const t: BadgeTemplate = {
    id: 'test-page',
    name: 'Test page',
    version: 1,
    page,
    badge: { width: page.width, height: page.height },
    safeMarginMm: 0,
    slots: [{ x: 0, y: 0, face: 'front', badge: 0 }],
    front: [],
  };
  const warnings: string[] = [];
  const out = newPage(t, dpi, warnings);
  const m = opts.printerMarginMm ?? DEFAULT_PRINTER_MARGIN_MM;
  const p = (mm: number) => mmToPx(mm, dpi);
  const clip = printableClip(t, dpi, normMargins(m));
  const th = Math.max(1, p(0.2));
  // printable-area frame
  const fr = new Path().rect(p(m), p(m), p(page.width - 2 * m), p(page.height - 2 * m));
  fr.rect(p(m) + th, p(m) + th, p(page.width - 2 * m) - 2 * th, p(page.height - 2 * m) - 2 * th);
  fillPath(out, fr, { fillRule: 'evenodd', clip });
  const face = pickFace(opts.fonts, 800);
  const reg = pickFace(opts.fonts, 400);
  const x0 = p(m + 6);
  const w = p(page.width - 2 * m - 12);
  const title = fitText('Orbit Badge Station', face, [], { width: w, height: p(14), maxSize: p(10), minSize: p(4) });
  drawFitted(out, title, face, { x: x0, y: p(m + 6), width: w, height: p(10), valign: 'top', clip });
  const info = [
    `Printer test page — ${opts.printerName ?? 'printer'}`,
    `${page.media} · ${dpi} dpi · margins ${m} mm`,
    `Printed ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC`,
  ].join('\n');
  const infoFit = fitText(info, reg, [], { width: w, height: p(18), maxSize: p(3.6), minSize: p(2), maxLines: 3, lineHeight: 1.4 });
  drawFitted(out, infoFit, reg, { x: x0, y: p(m + 19), width: w, height: p(18), valign: 'top', lineHeight: 1.4, clip });
  // gray ramp
  const steps = 11;
  const rampY = p(m + 40);
  const sw = w / steps;
  for (let i = 0; i < steps; i++) fillRect(out, x0 + i * sw, rampY, sw, p(8), Math.round((i / (steps - 1)) * 255), clip);
  fillRect(out, x0, rampY, w, th, 0, clip);
  fillRect(out, x0, rampY + p(8) - th, w, th, 0, clip);
  // QR
  const qr = encodeQr('ORBIT-TEST-PAGE', 'M');
  drawQr(out, qr, x0, rampY + p(14), p(30), p(30), { align: 'left', valign: 'top', clip });
  return out;
}
