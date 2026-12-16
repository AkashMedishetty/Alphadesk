/**
 * UI-thread client for the badge render worker. The worker (core renderer + opentype + fonts,
 * ~1 MB with fonts) is created lazily on first use so the attract screen boots on the initial
 * < 80 KB bundle. Stale preview requests are coalesced: while one render runs, only the newest
 * pending request per channel is kept (typing a typo fix doesn't queue dozens of renders).
 */
import interRegular from '../../../core/assets/Inter-Regular.ttf?url';
import interSemi from '../../../core/assets/Inter-SemiBold.ttf?url';
import interBold from '../../../core/assets/Inter-ExtraBold.ttf?url';
import type { RenderRequest, RenderResult, WorkerIn, WorkerOut } from '../worker/protocol.ts';

export const FONT_URLS = [
  { url: interRegular, weight: 400 },
  { url: interSemi, weight: 600 },
  { url: interBold, weight: 800 },
];

type Pending = { resolve: (r: RenderResult | null) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function abs(u: string): string {
  return new URL(u, location.href).href;
}

function getWorker(): { w: Worker; ready: Promise<void> } {
  if (!worker) {
    worker = new Worker(new URL('../worker/render.worker.ts', import.meta.url), { type: 'module', name: 'badge-render' });
    worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
      const m = ev.data;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error));
    };
    worker.onerror = (ev) => {
      for (const p of pending.values()) p.reject(new Error(ev.message || 'render worker crashed'));
      pending.clear();
      worker?.terminate();
      worker = null;
      ready = null;
    };
    ready = call({ id: 0, type: 'init', fonts: FONT_URLS.map((f) => ({ url: abs(f.url), weight: f.weight })) }).then(() => undefined);
  }
  return { w: worker, ready: ready! };
}

function call(msg: WorkerIn): Promise<RenderResult | null> {
  const id = ++seq;
  const m = { ...msg, id } as WorkerIn;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage(m);
  });
}

/** Start loading the worker + fonts in the background (call when the user is likely to need a preview). */
export function warmRenderer(): Promise<void> {
  return getWorker().ready;
}

export async function render(req: RenderRequest): Promise<RenderResult> {
  const { ready: r } = getWorker();
  await r;
  const res = await call({ id: 0, type: 'render', req });
  if (!res) throw new Error('empty render result');
  return res;
}

const channels = new Map<string, { busy: boolean; next: { req: RenderRequest; resolve: (r: RenderResult | null) => void; reject: (e: Error) => void } | null }>();

/**
 * Render on a named channel; if a render is already running on the channel, the request replaces
 * any queued one and earlier queued callers resolve with null (superseded).
 */
export function renderLatest(channel: string, req: RenderRequest): Promise<RenderResult | null> {
  let ch = channels.get(channel);
  if (!ch) {
    ch = { busy: false, next: null };
    channels.set(channel, ch);
  }
  return new Promise((resolve, reject) => {
    if (ch.next) ch.next.resolve(null);
    ch.next = { req, resolve, reject };
    if (!ch.busy) void pump(ch);
  });
}

async function pump(ch: { busy: boolean; next: { req: RenderRequest; resolve: (r: RenderResult | null) => void; reject: (e: Error) => void } | null }) {
  ch.busy = true;
  while (ch.next) {
    const job = ch.next;
    ch.next = null;
    try {
      job.resolve(await render(job.req));
    } catch (e) {
      job.reject(e as Error);
    }
  }
  ch.busy = false;
}

/** Paint an RGBA render result into a canvas (sized to the result). */
export function paint(canvas: HTMLCanvasElement, r: RenderResult): void {
  if (!r.rgba) return;
  canvas.width = r.width;
  canvas.height = r.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.putImageData(new ImageData(r.rgba as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
}
