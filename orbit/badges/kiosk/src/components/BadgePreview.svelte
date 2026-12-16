<script lang="ts">
  /**
   * Live badge preview: rendered by @orbit/badge-core in the worker (same code as the station) and
   * painted into a canvas. Re-renders when the inputs change; stale renders are dropped.
   */
  import { paint, renderLatest } from '../lib/renderer.ts';
  import type { RenderRequest } from '../worker/protocol.ts';

  let {
    req,
    channel = 'preview',
    maxW = 480,
    maxH = 640,
    label = 'Badge preview',
    onrendered,
  }: {
    req: Omit<RenderRequest, 'maxW' | 'maxH'> | null;
    channel?: string;
    maxW?: number;
    maxH?: number;
    label?: string;
    onrendered?: (info: { ms: number; warnings: string[]; width: number; height: number }) => void;
  } = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  let ready = $state(false);
  let error = $state('');
  let aspect = $state(105 / 148);

  $effect(() => {
    const r = req;
    const c = canvas;
    if (!r || !c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const snapshot = JSON.parse(JSON.stringify(r)) as RenderRequest;
    const t0 = performance.now();
    renderLatest(channel, { ...snapshot, maxW: Math.round(maxW * dpr), maxH: Math.round(maxH * dpr) })
      .then((res) => {
        if (!res) return;
        paint(c, res);
        aspect = res.width / res.height;
        ready = true;
        error = '';
        onrendered?.({ ms: performance.now() - t0, warnings: res.warnings, width: res.width, height: res.height });
      })
      .catch((e: Error) => {
        error = e.message;
      });
  });
</script>

<figure class="paper" class:ready style="--ar:{aspect}; max-width:{maxW}px; max-height:{maxH}px" aria-label={label}>
  <canvas bind:this={canvas} width="10" height="14"></canvas>
  {#if !ready && !error}
    <div class="skeleton" aria-hidden="true">
      <i style="width:40%"></i><i style="width:72%;height:22%"></i><i style="width:55%"></i><i class="band"></i>
    </div>
  {/if}
  {#if error}<figcaption class="err">Preview unavailable — {error}</figcaption>{/if}
</figure>

<style>
  .paper {
    position: relative;
    margin: 0;
    aspect-ratio: var(--ar);
    height: 100%;
    max-width: 100%;
    background: #fff;
    border-radius: 6px;
    box-shadow: var(--paper-shadow);
    overflow: hidden;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity 0.25s ease;
  }
  .ready canvas {
    opacity: 1;
  }
  .skeleton {
    position: absolute;
    inset: 0;
    padding: 9% 8%;
    display: flex;
    flex-direction: column;
    gap: 6%;
  }
  .skeleton i {
    display: block;
    height: 5%;
    border-radius: 4px;
    background: #ecebe6;
    animation: pulse 1.2s ease-in-out infinite alternate;
  }
  .skeleton i.band {
    margin-top: auto;
    width: 100%;
    height: 13%;
    background: #d9d7d0;
  }
  @keyframes pulse {
    to {
      opacity: 0.45;
    }
  }
  .err {
    position: absolute;
    inset: auto 8px 8px;
    font-size: 12px;
    color: #b42318;
  }
</style>
