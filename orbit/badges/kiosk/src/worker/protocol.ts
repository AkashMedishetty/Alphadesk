/** Messages between the UI thread and the badge render worker. */
import type { DesignOptions, MediaProfile } from '../lib/types.ts';

export interface RenderAttendee {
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

export interface RenderRequest {
  /** Base template id or a full core BadgeTemplate (already built by the designer). */
  template: string | Record<string, unknown>;
  design?: DesignOptions | null;
  attendee: RenderAttendee;
  context?: Record<string, string | undefined>;
  dpi?: number;
  printerMarginMm?: number;
  /**
   * 'face'  — the badge face only (front), scaled to fit maxW×maxH, RGBA for a canvas.
   * 'page'  — the whole media page (multi-up sheets, fold guides…), scaled, RGBA.
   * 'print' — full page at `dpi` as a grayscale PNG, with calibration offsets applied.
   * 'pantum' — full sheet at 600 dpi encoded for the Pantum BP2310 (usb-direct path), see `pantum`.
   */
  mode: 'face' | 'page' | 'print' | 'pantum';
  /** usb-direct: the media profile; the worker maps it with pantumPlan(). */
  pantum?: { profile: MediaProfile | null };
  face?: 'front' | 'back';
  slot?: number;
  maxW?: number;
  maxH?: number;
  calibration?: { offsetXmm: number; offsetYmm: number; scalePct: number };
}

export interface RenderResult {
  width: number;
  height: number;
  /** RGBA for preview modes */
  rgba?: Uint8ClampedArray;
  /** PNG for print mode */
  png?: Uint8Array;
  /** Encoded printer job (pantum mode) */
  job?: Uint8Array;
  pageMm?: { width: number; height: number };
  warnings: string[];
  ms: { fonts: number; render: number; encode: number; total: number };
}

export type WorkerIn =
  | { id: number; type: 'init'; fonts: Array<{ url: string; weight: number }> }
  | { id: number; type: 'render'; req: RenderRequest };

export type WorkerOut = { id: number; ok: true; result: RenderResult | null } | { id: number; ok: false; error: string };
