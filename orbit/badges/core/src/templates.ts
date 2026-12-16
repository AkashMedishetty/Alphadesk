/**
 * Badge templates: JSON-serializable layout descriptions (all dimensions in millimetres) and the four
 * built-in designs. Isomorphic.
 */

export type ElementType = 'text' | 'qr' | 'band' | 'logo' | 'rule' | 'box';

export interface BoxMm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TemplateElement {
  type: ElementType;
  /** Optional id for the template designer. */
  id?: string;
  /**
   * Data source: attendee field (`first`, `last`, `fullName`, `company`, `title`, `category`, `code`,
   * `email`, `phone`, `extra.<key>`), or context field (`event`, `eventDate`, `venue`, `backText`, any key).
   */
  field?: string;
  /** Static text; may contain `{{field}}` placeholders. Used when `field` is not set (or as QR payload). */
  text?: string;
  /** Shown when the field resolves empty. */
  fallback?: string;
  /** Box relative to the badge face's top-left corner, mm. */
  box: BoxMm;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  maxFontPt?: number;
  minFontPt?: number;
  /** 400 regular, 600 semibold, 800 extrabold (nearest bundled face is used). */
  weight?: number;
  uppercase?: boolean;
  /** White on black. For `band` this is implied. */
  inverted?: boolean;
  maxLines?: number;
  /** Line advance multiple of the font size. */
  lineHeight?: number;
  /** Extra tracking in em (e.g. 0.12 for spaced-out caps). */
  letterSpacing?: number;
  /** Rule / box border thickness (mm). */
  thicknessMm?: number;
  /** Corner radius for band / box (mm). */
  radiusMm?: number;
  /** Inner horizontal padding for band text (mm). */
  padMm?: number;
  /** Gray level 0 (black) … 255 (white) for rules/boxes/text. Default 0. */
  gray?: number;
  /** QR error-correction level. */
  ecc?: 'L' | 'M' | 'Q' | 'H';
  /** QR quiet zone in modules (default 2). */
  quietZone?: number;
  /** Skip the element when its value is empty (default true for field-bound elements). */
  hideIfEmpty?: boolean;
}

export type SlotRotation = 0 | 90 | 180 | 270;

export interface BadgeSlot {
  /** Top-left of the slot's footprint on the page, mm (after rotation). */
  x: number;
  y: number;
  /** Clockwise rotation of the face on the sheet. */
  rotate?: SlotRotation;
  face: 'front' | 'back';
  /** Which badge (attendee) on the sheet this slot belongs to: 0…badgesPerSheet-1. */
  badge: number;
}

export interface BadgeTemplate {
  id: string;
  name: string;
  description?: string;
  version: 1;
  page: {
    width: number;
    height: number;
    /** PWG self-describing media name, e.g. iso_a6_105x148mm. */
    media: string;
    /** IPP media-type hint (cardstock, stationery…). */
    mediaType?: string;
  };
  badge: { width: number; height: number };
  /** Content safe margin inside the face (mm). Used to shrink content when the printer's margins are larger. */
  safeMarginMm: number;
  slots: BadgeSlot[];
  cropMarks?: { lengthMm: number; offsetMm: number } | null;
  /** Light dashed fold guides at these page coordinates (mm), clipped to the printable area. */
  foldLines?: { x?: number[]; y?: number[] };
  front: TemplateElement[];
  back?: TemplateElement[];
  /** Elements drawn once per page in page coordinates (e.g. folding instructions on hidden panels). */
  sheet?: TemplateElement[];
}

export const PAGE_SIZES = {
  a4: { width: 210, height: 297, media: 'iso_a4_210x297mm' },
  a5: { width: 148, height: 210, media: 'iso_a5_148x210mm' },
  a6: { width: 105, height: 148, media: 'iso_a6_105x148mm' },
  letter: { width: 215.9, height: 279.4, media: 'na_letter_8.5x11in' },
  '4x6': { width: 101.6, height: 152.4, media: 'na_index-4x6_4x6in' },
} as const;

export function badgesPerSheet(t: BadgeTemplate): number {
  let max = -1;
  for (const s of t.slots) if (s.badge > max) max = s.badge;
  return max + 1;
}

/** Footprint of a slot on the page (mm), accounting for rotation. */
export function slotFootprint(t: BadgeTemplate, s: BadgeSlot): BoxMm {
  const rot = s.rotate ?? 0;
  const swap = rot === 90 || rot === 270;
  return { x: s.x, y: s.y, w: swap ? t.badge.height : t.badge.width, h: swap ? t.badge.width : t.badge.height };
}

// ---------------------------------------------------------------------------------------------
// Validation

export function validateTemplate(t: unknown): { ok: true; template: BadgeTemplate } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const o = t as Partial<BadgeTemplate> | null;
  if (!o || typeof o !== 'object') return { ok: false, errors: ['template must be an object'] };
  if (typeof o.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(o.id)) errors.push('id: 1-64 chars [a-z0-9._-]');
  if (typeof o.name !== 'string' || !o.name.trim()) errors.push('name: required');
  if (!o.page || !isNum(o.page.width) || !isNum(o.page.height) || o.page.width <= 0 || o.page.height <= 0)
    errors.push('page: width/height (mm) required');
  else if (typeof o.page.media !== 'string' || !o.page.media) errors.push('page.media: PWG media name required');
  if (!o.badge || !isNum(o.badge.width) || !isNum(o.badge.height) || o.badge.width <= 0 || o.badge.height <= 0)
    errors.push('badge: width/height (mm) required');
  if (!isNum(o.safeMarginMm) || o.safeMarginMm < 0) errors.push('safeMarginMm: number ≥ 0 required');
  if (!Array.isArray(o.slots) || o.slots.length === 0) errors.push('slots: at least one slot required');
  else if (o.page && o.badge && isNum(o.badge.width)) {
    o.slots.forEach((s, i) => {
      if (!isNum(s.x) || !isNum(s.y)) errors.push(`slots[${i}]: x/y required`);
      if (s.face !== 'front' && s.face !== 'back') errors.push(`slots[${i}].face: front|back`);
      if (!Number.isInteger(s.badge) || s.badge < 0) errors.push(`slots[${i}].badge: integer ≥ 0`);
      if (s.rotate !== undefined && ![0, 90, 180, 270].includes(s.rotate)) errors.push(`slots[${i}].rotate: 0|90|180|270`);
      if (s.face === 'back' && !o.back) errors.push(`slots[${i}]: back face used but template.back missing`);
      const f = slotFootprint(o as BadgeTemplate, s);
      if (f.x < -0.01 || f.y < -0.01 || f.x + f.w > o.page!.width + 0.01 || f.y + f.h > o.page!.height + 0.01)
        errors.push(`slots[${i}]: outside the page`);
    });
  }
  const checkEls = (els: unknown, where: string) => {
    if (els === undefined) return;
    if (!Array.isArray(els)) {
      errors.push(`${where}: must be an array`);
      return;
    }
    els.forEach((e: Partial<TemplateElement>, i) => {
      const p = `${where}[${i}]`;
      if (!e || !['text', 'qr', 'band', 'logo', 'rule', 'box'].includes(e.type as string)) errors.push(`${p}.type invalid`);
      if (!e?.box || !isNum(e.box.x) || !isNum(e.box.y) || !isNum(e.box.w) || !isNum(e.box.h) || e.box.w < 0 || e.box.h < 0)
        errors.push(`${p}.box: x,y,w,h (mm) required`);
      if (e?.maxFontPt !== undefined && (!isNum(e.maxFontPt) || e.maxFontPt <= 0)) errors.push(`${p}.maxFontPt invalid`);
      if (e?.minFontPt !== undefined && (!isNum(e.minFontPt) || e.minFontPt <= 0)) errors.push(`${p}.minFontPt invalid`);
      if ((e?.type === 'text' || e?.type === 'band') && !e.field && e.text === undefined)
        errors.push(`${p}: text/band needs field or text`);
    });
  };
  if (!Array.isArray(o.front)) errors.push('front: element array required');
  else checkEls(o.front, 'front');
  checkEls(o.back, 'back');
  checkEls(o.sheet, 'sheet');
  return errors.length ? { ok: false, errors } : { ok: true, template: o as BadgeTemplate };
}

// ---------------------------------------------------------------------------------------------
// Built-in designs

interface PortraitDesign {
  w: number;
  h: number;
  m: number;
  band: 'bleed' | 'inset';
}

/**
 * The house portrait design (A6-ish): event name + date header with optional logo, hairline rule,
 * huge first name, last name, company / title, QR bottom-right with the attendee code, and a solid
 * category band at the bottom.
 */
function portraitFront({ w, h, m, band }: PortraitDesign): TemplateElement[] {
  const cw = w - 2 * m;
  const k = h / 148; // vertical scale vs. A6
  const bandH = 19 * k;
  const bandY = band === 'bleed' ? h - bandH : h - m - bandH + 1.5;
  const qr = 25.5 * Math.min(1, k * 1.02);
  const qrY = bandY - 4 - qr;
  return [
    { id: 'event', type: 'text', field: 'event', box: { x: m, y: m, w: cw - 27, h: 4.2 }, align: 'left', valign: 'top', weight: 800, uppercase: true, letterSpacing: 0.14, maxFontPt: 9, minFontPt: 6 },
    { id: 'eventDate', type: 'text', field: 'eventDate', box: { x: m, y: m + 5.6, w: cw - 27, h: 3.4 }, align: 'left', valign: 'top', weight: 400, uppercase: true, letterSpacing: 0.12, maxFontPt: 7, minFontPt: 5.5, gray: 70 },
    { id: 'logo', type: 'logo', box: { x: w - m - 25, y: m - 0.5, w: 25, h: 10 }, align: 'right', valign: 'top' },
    { id: 'rule', type: 'rule', box: { x: m, y: m + 12.5, w: cw, h: 0 }, thicknessMm: 0.35 },
    { id: 'first', type: 'text', field: 'first', box: { x: m - 0.4, y: 26 * k, w: cw + 0.8, h: 30 * k }, align: 'left', valign: 'bottom', weight: 800, maxFontPt: 78 * k, minFontPt: 20, maxLines: 2, lineHeight: 0.98, letterSpacing: -0.025 },
    { id: 'last', type: 'text', field: 'last', box: { x: m - 0.2, y: 57.5 * k, w: cw + 0.4, h: 12.5 * k }, align: 'left', valign: 'top', weight: 600, maxFontPt: 30 * k, minFontPt: 12, maxLines: 1, letterSpacing: -0.012 },
    { id: 'company', type: 'text', field: 'company', box: { x: m, y: 75 * k, w: cw, h: 7.5 * k }, align: 'left', valign: 'top', weight: 800, maxFontPt: 15 * k, minFontPt: 8, maxLines: 2, lineHeight: 1.1 },
    { id: 'title', type: 'text', field: 'title', box: { x: m, y: 83.5 * k, w: cw, h: 10 * k }, align: 'left', valign: 'top', weight: 400, maxFontPt: 11.5 * k, minFontPt: 7.5, maxLines: 2, lineHeight: 1.2, gray: 40 },
    { id: 'qr', type: 'qr', field: 'code', box: { x: w - m - qr + 1, y: qrY, w: qr, h: qr }, align: 'right', valign: 'bottom', ecc: 'M', quietZone: 1 },
    { id: 'codeLabel', type: 'text', text: 'ID', box: { x: m, y: qrY + qr - 8.3, w: 20, h: 2.6 }, align: 'left', valign: 'bottom', weight: 600, uppercase: true, letterSpacing: 0.16, maxFontPt: 6, minFontPt: 5, gray: 90 },
    { id: 'code', type: 'text', field: 'code', box: { x: m, y: qrY + qr - 4.7, w: cw - qr - 2, h: 4 }, align: 'left', valign: 'bottom', weight: 600, letterSpacing: 0.04, maxFontPt: 9.5, minFontPt: 6 },
    {
      id: 'band', type: 'band', field: 'category',
      box: band === 'bleed' ? { x: 0, y: bandY, w, h: bandH + 0.01 } : { x: m - 2, y: bandY, w: cw + 4, h: bandH },
      radiusMm: band === 'bleed' ? 0 : 1.6, padMm: 6, align: 'center', weight: 800, uppercase: true, letterSpacing: 0.16, maxFontPt: 26 * k, minFontPt: 10,
    },
  ];
}

function portraitBack({ w, h, m }: PortraitDesign): TemplateElement[] {
  const cw = w - 2 * m;
  const bandH = 12;
  const bandY = h - m - bandH + 1.5;
  return [
    { id: 'event', type: 'text', field: 'event', box: { x: m, y: m, w: cw, h: 4.2 }, align: 'left', valign: 'top', weight: 800, uppercase: true, letterSpacing: 0.14, maxFontPt: 9, minFontPt: 6 },
    { id: 'fullName', type: 'text', field: 'fullName', box: { x: m, y: m + 7, w: cw - 22, h: 7 }, align: 'left', valign: 'top', weight: 800, maxFontPt: 18, minFontPt: 9, letterSpacing: -0.01 },
    { id: 'company', type: 'text', field: 'company', box: { x: m, y: m + 15, w: cw - 22, h: 4.5 }, align: 'left', valign: 'top', weight: 400, maxFontPt: 10, minFontPt: 7 },
    { id: 'qr', type: 'qr', field: 'code', box: { x: w - m - 20 + 1, y: m + 5.5, w: 20, h: 20 }, align: 'right', valign: 'top', ecc: 'M', quietZone: 1 },
    { id: 'rule', type: 'rule', box: { x: m, y: m + 27, w: cw, h: 0 }, thicknessMm: 0.35 },
    { id: 'backText', type: 'text', field: 'backText', fallback: 'Keep this badge visible at all times.\nScan the code at session doors and partner stands.', box: { x: m, y: m + 31, w: cw, h: bandY - (m + 31) - 4 }, align: 'left', valign: 'top', weight: 400, maxFontPt: 11, minFontPt: 6.5, maxLines: 40, lineHeight: 1.38 },
    { id: 'band', type: 'band', field: 'category', box: { x: m - 2, y: bandY, w: cw + 4, h: bandH }, radiusMm: 1.6, padMm: 5, align: 'center', weight: 800, uppercase: true, letterSpacing: 0.16, maxFontPt: 16, minFontPt: 8 },
  ];
}

/** Landscape 4×3 in insert. */
function insertFront(w: number, h: number, m: number): TemplateElement[] {
  const cw = w - 2 * m;
  const bandH = 13;
  const qr = 22;
  const leftW = cw - qr - 4;
  return [
    { id: 'event', type: 'text', field: 'event', box: { x: m, y: m, w: cw - 24, h: 3.6 }, align: 'left', valign: 'top', weight: 800, uppercase: true, letterSpacing: 0.14, maxFontPt: 8, minFontPt: 5.5 },
    { id: 'logo', type: 'logo', box: { x: w - m - 22, y: m - 0.5, w: 22, h: 7 }, align: 'right', valign: 'top' },
    { id: 'rule', type: 'rule', box: { x: m, y: m + 7.5, w: cw, h: 0 }, thicknessMm: 0.3 },
    { id: 'first', type: 'text', field: 'first', box: { x: m - 0.3, y: 15, w: leftW + 0.6, h: 17 }, align: 'left', valign: 'bottom', weight: 800, maxFontPt: 46, minFontPt: 14, maxLines: 2, lineHeight: 0.98, letterSpacing: -0.025 },
    { id: 'last', type: 'text', field: 'last', box: { x: m - 0.2, y: 33.5, w: leftW + 0.4, h: 8 }, align: 'left', valign: 'top', weight: 600, maxFontPt: 20, minFontPt: 9, maxLines: 1, letterSpacing: -0.01 },
    { id: 'company', type: 'text', field: 'company', box: { x: m, y: 44, w: leftW, h: 4.6 }, align: 'left', valign: 'top', weight: 800, maxFontPt: 11, minFontPt: 6.5, maxLines: 1 },
    { id: 'title', type: 'text', field: 'title', box: { x: m, y: 49.6, w: leftW, h: 3.8 }, align: 'left', valign: 'top', weight: 400, maxFontPt: 8.5, minFontPt: 6, maxLines: 1, gray: 40 },
    { id: 'qr', type: 'qr', field: 'code', box: { x: w - m - qr + 1, y: 15.5, w: qr, h: qr }, align: 'right', valign: 'top', ecc: 'M', quietZone: 1 },
    { id: 'code', type: 'text', field: 'code', box: { x: w - m - qr, y: 15.5 + qr + 0.8, w: qr - 1, h: 3 }, align: 'center', valign: 'top', weight: 600, letterSpacing: 0.03, maxFontPt: 7, minFontPt: 5 },
    { id: 'band', type: 'band', field: 'category', box: { x: 0, y: h - bandH, w, h: bandH + 0.01 }, padMm: 5, align: 'center', weight: 800, uppercase: true, letterSpacing: 0.18, maxFontPt: 19, minFontPt: 8 },
  ];
}

const FOLD_SHEET_TEXT: TemplateElement[] = [
  {
    id: 'foldHelp', type: 'text',
    text: 'HOW TO FOLD\n1  Fold the right half back along the vertical line.\n2  Fold the bottom half back along the horizontal line.\n3  Slide into the badge holder, name facing out.',
    box: { x: 117, y: 14, w: 80, h: 30 }, align: 'left', valign: 'top', weight: 400, maxFontPt: 8, minFontPt: 6, maxLines: 6, lineHeight: 1.5, gray: 150,
  },
];

export const BUILTIN_TEMPLATES: readonly BadgeTemplate[] = [
  {
    id: 'a6-portrait',
    name: 'A6 portrait',
    description: 'Single badge on A6 card stock (105×148 mm). Best for walk-ups.',
    version: 1,
    page: { ...PAGE_SIZES.a6, mediaType: 'cardstock' },
    badge: { width: 105, height: 148 },
    safeMarginMm: 7.5,
    slots: [{ x: 0, y: 0, face: 'front', badge: 0 }],
    cropMarks: null,
    front: portraitFront({ w: 105, h: 148, m: 7.5, band: 'inset' }),
  },
  {
    id: 'a4-fold',
    name: 'A4 fold (front + back)',
    description: 'Plain A4 folded twice into an A6 badge: front top-left, back upside-down bottom-left.',
    version: 1,
    page: { ...PAGE_SIZES.a4, mediaType: 'stationery' },
    badge: { width: 105, height: 148.5 },
    safeMarginMm: 7.5,
    slots: [
      { x: 0, y: 0, face: 'front', badge: 0 },
      { x: 0, y: 148.5, rotate: 180, face: 'back', badge: 0 },
    ],
    cropMarks: null,
    foldLines: { x: [105], y: [148.5] },
    front: portraitFront({ w: 105, h: 148.5, m: 7.5, band: 'inset' }),
    back: portraitBack({ w: 105, h: 148.5, m: 7.5, band: 'inset' }),
    sheet: FOLD_SHEET_TEXT,
  },
  {
    id: 'a4-4up',
    name: 'A4 4-up',
    description: 'Four 98×138 mm badges per A4 sheet with crop marks — for batch pre-printing.',
    version: 1,
    page: { ...PAGE_SIZES.a4, mediaType: 'cardstock' },
    badge: { width: 98, height: 138 },
    safeMarginMm: 6.5,
    slots: [
      { x: 4, y: 7.5, face: 'front', badge: 0 },
      { x: 108, y: 7.5, face: 'front', badge: 1 },
      { x: 4, y: 151.5, face: 'front', badge: 2 },
      { x: 108, y: 151.5, face: 'front', badge: 3 },
    ],
    cropMarks: { lengthMm: 3, offsetMm: 1.2 },
    front: portraitFront({ w: 98, h: 138, m: 6.5, band: 'bleed' }),
  },
  {
    id: 'insert-4x3',
    name: '4×3 in insert',
    description: '102×76 mm landscape inserts for standard badge holders, four per A4 sheet with crop marks.',
    version: 1,
    page: { ...PAGE_SIZES.a4, mediaType: 'cardstock' },
    badge: { width: 102, height: 76 },
    safeMarginMm: 5,
    slots: [
      { x: 24, y: 41.5, rotate: 90, face: 'front', badge: 0 },
      { x: 110, y: 41.5, rotate: 90, face: 'front', badge: 1 },
      { x: 24, y: 153.5, rotate: 90, face: 'front', badge: 2 },
      { x: 110, y: 153.5, rotate: 90, face: 'front', badge: 3 },
    ],
    cropMarks: { lengthMm: 4, offsetMm: 1.5 },
    front: insertFront(102, 76, 5),
  },
];

export function getBuiltinTemplate(id: string): BadgeTemplate | undefined {
  const t = BUILTIN_TEMPLATES.find((x) => x.id === id);
  return t ? (JSON.parse(JSON.stringify(t)) as BadgeTemplate) : undefined;
}

export const DEFAULT_TEMPLATE_ID = 'a6-portrait';
