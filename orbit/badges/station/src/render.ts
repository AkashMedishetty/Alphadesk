/**
 * Station-side rendering: template + attendee(s) + media profile → final page bitmaps at exact media size
 * (calibration applied), plus the calibration page and the printer test page.
 */
import {
  type Attendee,
  type BadgeTemplate,
  createBitmap,
  dashedLine,
  decodePng,
  drawFitted,
  fillPath,
  fillRect,
  fitText,
  type FontSet,
  type GrayBitmap,
  hline,
  Path,
  pickFace,
  type RenderContext,
  renderBadge,
  renderSheet,
  renderTestPage,
  slotFootprint,
  vline,
} from '@orbit/badge-core';
import { applyCalibration, type MediaProfile, profilePage } from './media.ts';

export type JobKind = 'badge' | 'batch' | 'test' | 'calibration';

export interface RenderRequest {
  kind: JobKind;
  template: BadgeTemplate;
  attendees: Attendee[];
  slot?: number;
  profile: MediaProfile | null;
  dpi: number;
  /** Printer's unprintable margin (mm) when the profile does not set one. */
  printerMarginMm?: number;
  printerName?: string;
  context?: RenderContext;
  logo?: GrayBitmap | null;
}

export interface RenderOutput {
  pages: GrayBitmap[];
  page: { width: number; height: number; media: string };
  warnings: string[];
}

/** Media the job prints on: the profile's page size, else the template's own page. */
export function jobMedia(t: BadgeTemplate, profile: MediaProfile | null): { width: number; height: number; media: string } {
  if (profile) {
    const p = profilePage(profile);
    return { width: p.width, height: p.height, media: p.media };
  }
  return { width: t.page.width, height: t.page.height, media: t.page.media };
}

export function renderJob(r: RenderRequest, fonts: FontSet): RenderOutput {
  const media = jobMedia(r.template, r.profile);
  const warnings: string[] = [];
  const margin = r.profile?.printableMarginMm ?? r.printerMarginMm ?? 4;
  const t: BadgeTemplate = r.profile?.bleedSafeMm != null ? { ...r.template, safeMarginMm: r.profile.bleedSafeMm } : r.template;
  if (Math.abs(media.width - t.page.width) > 1 || Math.abs(media.height - t.page.height) > 1) {
    warnings.push(
      `Template ${t.id} is ${t.page.width}×${t.page.height} mm but the media profile paper is ${media.width}×${media.height} mm — the badge is placed at the top-left.`,
    );
  }
  const cal = (p: GrayBitmap) =>
    applyCalibration(p, r.dpi, {
      offsetXmm: r.profile?.offsetXmm ?? 0,
      offsetYmm: r.profile?.offsetYmm ?? 0,
      scalePct: r.profile?.scalePct ?? 100,
      mediaMm: media,
      orientation: r.profile?.orientation,
    });
  const opts = { fonts, dpi: r.dpi, logo: r.logo ?? null, context: r.context, printerMarginMm: margin };
  let pages: GrayBitmap[];
  switch (r.kind) {
    case 'badge': {
      const a = r.attendees[0];
      if (!a) throw new Error('no attendee to render');
      const p = renderBadge(t, a, { ...opts, slot: r.slot ?? 0 });
      warnings.push(...p.warnings);
      pages = [cal(p)];
      break;
    }
    case 'batch': {
      const ps = renderSheet(t, r.attendees, opts);
      for (const p of ps) warnings.push(...p.warnings);
      pages = ps.map(cal);
      break;
    }
    case 'test': {
      const p = renderTestPage(media, { fonts, dpi: r.dpi, printerName: r.printerName, printerMarginMm: margin });
      pages = [cal(p)];
      break;
    }
    case 'calibration': {
      pages = [cal(renderCalibrationPage(media, t, { fonts, dpi: r.dpi, profile: r.profile }))];
      break;
    }
  }
  return { pages, page: media, warnings: [...new Set(warnings)] };
}

/**
 * Calibration page: mm rulers on all four edges (0 at the paper edge), centre crosshair, the template's slot
 * outlines (dashed) and instructions. Staff measure where marks land and type the offset into the profile.
 */
export function renderCalibrationPage(
  media: { width: number; height: number; media: string },
  t: BadgeTemplate,
  o: { fonts: FontSet; dpi: number; profile: MediaProfile | null },
): GrayBitmap {
  const dpi = o.dpi;
  const px = (mm: number) => (mm * dpi) / 25.4;
  const W = Math.round(px(media.width));
  const H = Math.round(px(media.height));
  const b = createBitmap(W, H);
  const th = Math.max(1, px(0.15));
  const reg = pickFace(o.fonts, 400);
  const bold = pickFace(o.fonts, 800);
  const label = (text: string, x: number, y: number, w: number, h: number, align: 'left' | 'center' | 'right' = 'center', bolder = false) => {
    const face = bolder ? bold : reg;
    const fit = fitText(text, face, [], { width: w, height: h, maxSize: h, minSize: h * 0.4 });
    drawFitted(b, fit, face, { x, y, width: w, height: h, align, valign: 'middle' });
  };

  // rulers: 1 mm ticks, 5 mm medium, 10 mm long + numbers
  const tick = (mm: number) => (mm % 10 === 0 ? 5 : mm % 5 === 0 ? 3 : 1.5);
  for (let mm = 0; mm <= media.width; mm++) {
    const x = px(mm);
    const L = px(tick(mm));
    vline(b, x, 0, L, th);
    vline(b, x, H - L, H, th);
    if (mm % 10 === 0 && mm > 0 && mm < media.width - 3) {
      label(String(mm), x - px(4), px(5.5), px(8), px(2.4));
      label(String(mm), x - px(4), H - px(8), px(8), px(2.4));
    }
  }
  for (let mm = 0; mm <= media.height; mm++) {
    const y = px(mm);
    const L = px(tick(mm));
    hline(b, 0, L, y, th);
    hline(b, W - L, W, y, th);
    if (mm % 10 === 0 && mm > 0 && mm < media.height - 3) {
      label(String(mm), px(5.5), y - px(1.2), px(7), px(2.4), 'left');
      label(String(mm), W - px(12.5), y - px(1.2), px(7), px(2.4), 'right');
    }
  }

  // template slot outlines (dashed) — where badges/perforations should be
  for (const s of t.slots) {
    const f = slotFootprint(t, s);
    const x0 = px(f.x);
    const y0 = px(f.y);
    const x1 = px(f.x + f.w);
    const y1 = px(f.y + f.h);
    const d = px(2);
    const g = px(1.2);
    dashedLine(b, 'h', y0, x0, x1, d, g, th * 1.5);
    dashedLine(b, 'h', y1, x0, x1, d, g, th * 1.5);
    dashedLine(b, 'v', x0, y0, y1, d, g, th * 1.5);
    dashedLine(b, 'v', x1, y0, y1, d, g, th * 1.5);
  }

  // centre crosshair + circle
  const cx = px(media.width / 2);
  const cy = px(media.height / 2);
  hline(b, cx - px(20), cx + px(20), cy, th * 1.5);
  vline(b, cx, cy - px(20), cy + px(20), th * 1.5);
  const ring = new Path().ellipse(cx, cy, px(6), px(6)).ellipse(cx, cy, px(6) - th * 1.5, px(6) - th * 1.5);
  fillPath(b, ring, { fillRule: 'evenodd' });
  fillRect(b, cx - px(0.6), cy - px(0.6), px(1.2), px(1.2), 0);

  // instructions
  const p = o.profile;
  const lines = [
    `Calibration — ${media.width}×${media.height} mm · template ${t.id}${p ? ` · profile “${p.name}”` : ''}`,
    `Current offset X ${p?.offsetXmm ?? 0} mm, Y ${p?.offsetYmm ?? 0} mm, scale ${p?.scalePct ?? 100}%`,
    `The crosshair should be ${media.width / 2} mm from the LEFT edge and ${media.height / 2} mm from the TOP edge.`,
    'Measure both. Offset X = expected − measured from left; Offset Y = expected − measured from top.',
    'Ruler 0 marks are at the paper edges (the first few mm may be cut off by the printer margin).',
  ];
  const tw = px(Math.min(media.width - 30, 170));
  const tx = (W - tw) / 2;
  let ty = cy + px(12);
  const lh = px(media.width < 120 ? 2.6 : 3.4);
  if (ty + lines.length * lh * 1.5 > H - px(12)) ty = cy - px(12) - lines.length * lh * 1.5;
  lines.forEach((l, i) => label(l, tx, ty + i * lh * 1.5, tw, lh, 'center', i === 0));
  return b;
}

/** Decode the configured logo PNG (base64) once. */
export function decodeLogo(base64: string | null): GrayBitmap | null {
  if (!base64) return null;
  try {
    return decodePng(new Uint8Array(Buffer.from(base64.replace(/^data:image\/png;base64,/, ''), 'base64')));
  } catch {
    return null;
  }
}
