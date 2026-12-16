/// <reference lib="webworker" />
/**
 * Badge render worker: loads the Inter faces once, then renders previews and print pages with
 * @orbit/badge-core — the exact renderer the station uses, so the preview equals the printout.
 * Keeps the UI thread free (the Snapdragon 625 needs ~100 ms for an A6 page at 300 dpi).
 */
import {
  contentScaleFor,
  createFontSet,
  decodePng,
  encodePng,
  getBuiltinTemplate,
  grayToRgba,
  loadFont,
  renderBadge,
  renderFace,
  scaleBitmap,
  validateTemplate,
  type BadgeTemplate,
  type FontSet,
  type GrayBitmap,
} from '@orbit/badge-core';
import { buildTemplate, prepareAttendee, templateForAttendee } from '../lib/design.ts';
import { calibrate } from '../lib/calibrate.ts';
import { PANTUM_DPI, PANTUM_MARGIN_MM } from '../lib/pantum-map.ts';
import { buildPantumJob } from '../lib/pantum-job.ts';
import type { RenderRequest, RenderResult, WorkerIn, WorkerOut } from './protocol.ts';

let fonts: Promise<FontSet> | null = null;
let fontMs = 0;
const logoCache = new Map<string, GrayBitmap>();

function initFonts(list: Array<{ url: string; weight: number }>): Promise<FontSet> {
  if (!fonts) {
    const t0 = performance.now();
    fonts = Promise.all(
      list.map(async (f) => {
        const r = await fetch(f.url);
        if (!r.ok) throw new Error(`font ${f.url}: HTTP ${r.status}`);
        return loadFont(await r.arrayBuffer(), { family: 'Inter', weight: f.weight });
      }),
    ).then((faces) => {
      fontMs = performance.now() - t0;
      return createFontSet(faces);
    });
    fonts.catch(() => {
      fonts = null;
    });
  }
  return fonts;
}

function decodeLogo(dataUrl: string | null | undefined): GrayBitmap | null {
  if (!dataUrl) return null;
  const hit = logoCache.get(dataUrl);
  if (hit) return hit;
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = decodePng(bytes);
  if (logoCache.size > 4) logoCache.clear();
  logoCache.set(dataUrl, bmp);
  return bmp;
}

function resolveTemplate(req: RenderRequest): BadgeTemplate {
  if (typeof req.template === 'object') {
    const v = validateTemplate(req.template);
    if (!v.ok) throw new Error(`invalid template: ${v.errors.slice(0, 3).join('; ')}`);
    return v.template;
  }
  if (req.design && req.design.baseId === req.template) return buildTemplate(req.design);
  const t = getBuiltinTemplate(req.template);
  if (!t) throw new Error(`unknown template ${req.template}`);
  return t;
}

function fit(b: GrayBitmap, maxW?: number, maxH?: number): GrayBitmap {
  if (!maxW && !maxH) return b;
  const s = Math.min(1, (maxW ?? Infinity) / b.width, (maxH ?? Infinity) / b.height);
  // ≤2% oversize (rounding of a preview dpi) is left to the canvas' CSS scaling.
  if (s >= 0.98) return b;
  return scaleBitmap(b, b.width * s, b.height * s);
}

/**
 * Previews are rendered straight at the canvas' pixel size instead of 300 dpi + downscale: the
 * layout is in mm/pt so it is identical, and the area-averaging downscale was ~75% of the cost
 * (≈45 of 60 ms for an A6 face on a desktop core; several times that on the tablet).
 */
function previewDpi(mm: { width: number; height: number }, maxW?: number, maxH?: number): number {
  if (!maxW && !maxH) return 300;
  const d = 25.4 * Math.min((maxW ?? Infinity) / mm.width, (maxH ?? Infinity) / mm.height);
  return Math.max(72, Math.min(300, Math.floor(d)));
}

async function render(req: RenderRequest): Promise<RenderResult> {
  const t0 = performance.now();
  const fontSet = await (fonts ?? Promise.reject(new Error('worker not initialised')));
  const tf = performance.now();
  const base = resolveTemplate(req);
  const template = templateForAttendee(base, req.design, req.attendee.category);
  const attendee = prepareAttendee(req.attendee, req.design);
  const dpi =
    req.mode === 'pantum'
      ? PANTUM_DPI
      : (req.dpi ??
        (req.mode === 'face'
          ? previewDpi(template.badge, req.maxW, req.maxH)
          : req.mode === 'page'
            ? previewDpi(template.page, req.maxW, req.maxH)
            : 300));
  const context = { ...(req.context ?? {}) };
  if (req.design?.backText) context.backText = req.design.backText;
  const opts = {
    fonts: fontSet,
    dpi,
    logo: decodeLogo(req.design?.logo),
    context,
    slot: req.slot ?? 0,
    printerMarginMm: req.mode === 'pantum' ? Math.max(PANTUM_MARGIN_MM, req.printerMarginMm ?? 0) : req.printerMarginMm,
  };
  const pageMm = { width: template.page.width, height: template.page.height };
  if (req.mode === 'face') {
    const m = req.printerMarginMm ?? 4;
    const scale = contentScaleFor(template, { top: m, right: m, bottom: m, left: m });
    const warnings: string[] = [];
    const face = renderFace(template, req.face ?? 'front', attendee, opts, scale, warnings);
    const tr = performance.now();
    const small = fit(face, req.maxW, req.maxH);
    const rgba = grayToRgba(small);
    const te = performance.now();
    return { width: small.width, height: small.height, rgba, pageMm, warnings, ms: { fonts: tf - t0 + fontMs, render: tr - tf, encode: te - tr, total: te - t0 } };
  }
  const page = renderBadge(template, attendee, opts);
  const tr = performance.now();
  if (req.mode === 'page') {
    const small = fit(page, req.maxW, req.maxH);
    const rgba = grayToRgba(small);
    const te = performance.now();
    return { width: small.width, height: small.height, rgba, pageMm, warnings: page.warnings, ms: { fonts: tf - t0, render: tr - tf, encode: te - tr, total: te - t0 } };
  }
  if (req.mode === 'pantum') {
    const page2 = req.calibration ? calibrate(page, dpi, req.calibration) : page;
    const r = buildPantumJob(page2, pageMm, req.pantum?.profile ?? null);
    const te = performance.now();
    return { width: r.sheet.width, height: r.sheet.height, job: r.job, pageMm, warnings: [...page.warnings, ...r.warnings], ms: { fonts: tf - t0, render: tr - tf, encode: te - tr, total: te - t0 } };
  }
  const out = req.calibration ? calibrate(page, dpi, req.calibration) : page;
  const png = encodePng(out, { dpi, level: 6 });
  const te = performance.now();
  return { width: out.width, height: out.height, png, pageMm, warnings: page.warnings, ms: { fonts: tf - t0, render: tr - tf, encode: te - tr, total: te - t0 } };
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      await initFonts(msg.fonts);
      scope.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerOut);
      return;
    }
    const result = await render(msg.req);
    const transfer: Transferable[] = [];
    if (result.rgba) transfer.push(result.rgba.buffer as ArrayBuffer);
    if (result.png) transfer.push(result.png.buffer as ArrayBuffer);
    if (result.job) transfer.push(result.job.buffer as ArrayBuffer);
    scope.postMessage({ id: msg.id, ok: true, result } satisfies WorkerOut, transfer);
  } catch (e) {
    scope.postMessage({ id: msg.id, ok: false, error: (e as Error).message || String(e) } satisfies WorkerOut);
  }
};
