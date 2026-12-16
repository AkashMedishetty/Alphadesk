/**
 * Template designer model. A design is a small set of options layered on a built-in core template:
 * hidden elements, field re-mapping, a font scale, category band labels, which categories get an
 * outlined (not solid black) band, the a4-fold back text and a grayscale logo.
 *
 * `buildTemplate()` bakes the static options into a plain core BadgeTemplate (saved to the station
 * so it renders identically there); `templateForAttendee()` + `prepareAttendee()` apply the
 * per-category options at render time. Pure + isomorphic: used by the preview worker and the
 * staff designer, and importable by the station.
 */
import { getBuiltinTemplate, type BadgeTemplate, type TemplateElement } from '../../../core/src/templates.ts';
import type { DesignOptions } from './types.ts';

export const BUILTIN_IDS = ['a6-portrait', 'a4-fold', 'a4-4up', 'insert-4x3'] as const;

/** Fields a text element can be bound to in the designer. */
export const BINDABLE_FIELDS: Array<{ value: string; label: string }> = [
  { value: 'first', label: 'First name' },
  { value: 'last', label: 'Last name' },
  { value: 'fullName', label: 'Full name' },
  { value: 'company', label: 'Company' },
  { value: 'title', label: 'Job title' },
  { value: 'category', label: 'Category' },
  { value: 'code', label: 'Attendee ID' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
  { value: 'event', label: 'Event name' },
  { value: 'eventDate', label: 'Event date' },
  { value: 'venue', label: 'Venue' },
];

export const ELEMENT_LABELS: Record<string, string> = {
  event: 'Event name',
  eventDate: 'Event date',
  logo: 'Logo',
  rule: 'Divider line',
  first: 'First name',
  last: 'Last name',
  fullName: 'Full name',
  company: 'Company',
  title: 'Job title',
  qr: 'QR code',
  codeLabel: '“ID” label',
  code: 'Attendee ID',
  band: 'Category band',
  backText: 'Back text',
};

/** Elements the designer lets staff hide (never the QR — check-in depends on it). */
export function isToggleable(el: TemplateElement): boolean {
  return el.type !== 'qr';
}

export function defaultDesign(baseId = 'a6-portrait'): DesignOptions {
  return { baseId, hidden: [], fieldMap: {}, fontScale: 1, categoryLabels: {}, outlined: [], backText: '', logo: null };
}

export function normalizeDesign(d: Partial<DesignOptions> | null | undefined): DesignOptions {
  const base = defaultDesign(d?.baseId && getBuiltinTemplate(d.baseId) ? d.baseId : 'a6-portrait');
  if (!d) return base;
  return {
    baseId: base.baseId,
    hidden: Array.isArray(d.hidden) ? d.hidden.map(String) : [],
    fieldMap: d.fieldMap && typeof d.fieldMap === 'object' ? { ...d.fieldMap } : {},
    fontScale: clamp(Number(d.fontScale) || 1, 0.6, 1.4),
    categoryLabels: d.categoryLabels && typeof d.categoryLabels === 'object' ? { ...d.categoryLabels } : {},
    outlined: Array.isArray(d.outlined) ? d.outlined.map(String) : [],
    backText: typeof d.backText === 'string' ? d.backText : '',
    logo: typeof d.logo === 'string' && d.logo.startsWith('data:image/') ? d.logo : null,
  };
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function elementKey(face: 'front' | 'back', el: TemplateElement, i: number): string {
  return `${face}:${el.id ?? `${el.type}${i}`}`;
}

/** Elements of the base template with designer keys, for the toggle / mapping UI. */
export function designElements(baseId: string): Array<{ key: string; face: 'front' | 'back'; el: TemplateElement; label: string }> {
  const t = getBuiltinTemplate(baseId);
  if (!t) return [];
  const out: Array<{ key: string; face: 'front' | 'back'; el: TemplateElement; label: string }> = [];
  for (const face of ['front', 'back'] as const) {
    const els = face === 'front' ? t.front : (t.back ?? []);
    els.forEach((el, i) => {
      const id = el.id ?? `${el.type}${i}`;
      out.push({ key: elementKey(face, el, i), face, el, label: ELEMENT_LABELS[id] ?? id });
    });
  }
  return out;
}

/** Bake static design options into a core template. */
export function buildTemplate(design: DesignOptions): BadgeTemplate {
  const d = normalizeDesign(design);
  const t = getBuiltinTemplate(d.baseId)!;
  const hidden = new Set(d.hidden);
  const apply = (face: 'front' | 'back', els: TemplateElement[]): TemplateElement[] =>
    els
      .map((el, i) => ({ el, key: elementKey(face, el, i) }))
      .filter(({ key }) => !hidden.has(key))
      .map(({ el, key }) => {
        const e: TemplateElement = { ...el, box: { ...el.box } };
        const f = d.fieldMap[key];
        if (f && (e.type === 'text' || e.type === 'band')) {
          e.field = f;
          delete e.text;
        }
        if ((e.type === 'text' || e.type === 'band') && d.fontScale !== 1) {
          if (e.maxFontPt) e.maxFontPt = round2(e.maxFontPt * d.fontScale);
          if (e.minFontPt) e.minFontPt = round2(Math.min(e.minFontPt * Math.min(1, d.fontScale), e.maxFontPt ?? Infinity));
        }
        return e;
      });
  t.front = apply('front', t.front);
  if (t.back) t.back = apply('back', t.back);
  t.id = `custom-${d.baseId}`;
  t.name = `${t.name} (custom)`;
  return t;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

const normCat = (c: string | undefined) => (c ?? '').trim().toLowerCase();

/** Per-attendee variant: outlined band for categories configured that way. */
export function templateForAttendee(t: BadgeTemplate, design: DesignOptions | null | undefined, category: string | undefined): BadgeTemplate {
  if (!design || !design.outlined.length) return t;
  const c = normCat(category);
  if (!c || !design.outlined.some((x) => normCat(x) === c)) return t;
  const outline = (els: TemplateElement[] | undefined) => {
    if (!els) return els;
    const out: TemplateElement[] = [];
    for (const el of els) {
      if (el.type !== 'band') {
        out.push(el);
        continue;
      }
      const pad = el.padMm ?? 5;
      out.push({ type: 'box', id: `${el.id ?? 'band'}-outline`, box: { ...el.box }, thicknessMm: 0.8, radiusMm: el.radiusMm ?? 0 });
      out.push({
        ...el,
        type: 'text',
        inverted: false,
        box: { x: el.box.x + pad, y: el.box.y + el.box.h * 0.24, w: Math.max(1, el.box.w - 2 * pad), h: el.box.h * 0.52 },
        align: el.align ?? 'center',
        valign: 'middle',
      });
    }
    return out;
  };
  return { ...t, front: outline(t.front)!, back: outline(t.back) };
}

/** Apply category labels (e.g. "vip" → "VIP GUEST"). Returns a shallow copy. */
export function prepareAttendee<A extends { category?: string }>(a: A, design: DesignOptions | null | undefined): A {
  if (!design || !a.category) return a;
  const c = normCat(a.category);
  for (const [k, v] of Object.entries(design.categoryLabels)) {
    if (normCat(k) === c && v.trim()) return { ...a, category: v.trim() };
  }
  return a;
}

/** Media/page summary for UI, e.g. "A6 · 105 × 148 mm · 1 per sheet". */
export function templateSummary(t: BadgeTemplate): string {
  const per = new Set(t.slots.map((s) => s.badge)).size;
  const media = t.page.media.split('_')[1]?.toUpperCase() ?? '';
  return `${media} · ${t.page.width} × ${t.page.height} mm · ${per} per sheet`;
}
