<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';

  let { onscan }: { onscan: (raw: string) => void } = $props();

  let video: HTMLVideoElement | undefined = $state();
  let cam = $state<'starting' | 'live' | 'denied' | 'unavailable' | 'insecure'>('starting');
  let engine = $state<'native' | 'jsqr' | ''>('');
  let facing = $state<'user' | 'environment'>('user');
  let stream: MediaStream | null = null;
  let stopped = false;
  let found = $state(false);

  type Detector = { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string }>> };

  async function makeDetector(): Promise<(c: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => Promise<string | null>> {
    const BD = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
    if (BD) {
      try {
        const formats = (await BD.getSupportedFormats?.()) ?? ['qr_code'];
        if (formats.includes('qr_code')) {
          const d = new BD({ formats: ['qr_code'] });
          engine = 'native';
          return async (c) => (await d.detect(c))[0]?.rawValue ?? null;
        }
      } catch {
        /* fall back */
      }
    }
    engine = 'jsqr';
    const w = new Worker(new URL('../worker/qr.worker.ts', import.meta.url), { type: 'module', name: 'qr' });
    let seq = 0;
    const waiting = new Map<number, (t: string | null) => void>();
    w.onmessage = (ev: MessageEvent<{ id: number; text: string | null }>) => {
      waiting.get(ev.data.id)?.(ev.data.text);
      waiting.delete(ev.data.id);
    };
    cleanup.push(() => w.terminate());
    return (c, ctx) =>
      new Promise((resolve) => {
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const id = ++seq;
        waiting.set(id, resolve);
        w.postMessage({ id, data: img.data, width: c.width, height: c.height }, [img.data.buffer]);
      });
  }

  const cleanup: Array<() => void> = [];

  async function start() {
    stopStream();
    if (!window.isSecureContext) {
      cam = 'insecure';
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      cam = 'unavailable';
      return;
    }
    cam = 'starting';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (e) {
      cam = (e as DOMException).name === 'NotAllowedError' ? 'denied' : 'unavailable';
      return;
    }
    if (stopped || !video) return stopStream();
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    cam = 'live';
    void loop();
  }

  async function loop() {
    const detect = await makeDetector();
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    while (!stopped && cam === 'live' && video) {
      if (video.readyState >= 2 && video.videoWidth) {
        // Centre crop, downscaled to ~480 px: fast on the tablet and plenty for a phone-screen QR.
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const side = Math.min(vw, vh) * 0.8;
        const s = Math.min(1, 480 / side);
        c.width = Math.round(side * s);
        c.height = Math.round(side * s);
        ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, c.width, c.height);
        try {
          const text = await detect(c, ctx);
          if (text && !stopped) {
            found = true;
            navigator.vibrate?.(40);
            onscan(text);
            return;
          }
        } catch {
          /* keep trying */
        }
      }
      await new Promise((r) => setTimeout(r, engine === 'native' ? 120 : 200));
    }
  }

  function stopStream() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function flip() {
    facing = facing === 'user' ? 'environment' : 'user';
    void start();
  }

  onMount(() => {
    void start();
    return () => {
      stopped = true;
      stopStream();
      cleanup.forEach((f) => f());
    };
  });
</script>

<main class="scan">
  <header>
    <button class="btn lg ghost back" onclick={() => app.home()}><Icon name="back" /> Start over</button>
    <div class="ttl">Scan your QR code</div>
    <StatusPill />
  </header>

  <section class="body">
    <div class="cam" class:found>
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted class:mirror={facing === 'user'}></video>
      {#if cam !== 'live'}
        <div class="placeholder">
          {#if cam === 'starting'}
            <Icon name="camera" size={40} stroke={1.6} /><span>Starting camera…</span>
          {:else if cam === 'denied'}
            <Icon name="camera" size={40} stroke={1.6} /><span>Camera permission is off. Staff can enable it in Chrome site settings.</span>
          {:else if cam === 'insecure'}
            <Icon name="lock" size={40} stroke={1.6} /><span>The camera needs a secure address. Use the barcode scanner, or see Staff → Settings → Kiosk setup.</span>
          {:else}
            <Icon name="camera" size={40} stroke={1.6} /><span>No camera available. Use the barcode scanner or search by name.</span>
          {/if}
        </div>
      {/if}
      <div class="frame" aria-hidden="true"><i></i><i></i><i></i><i></i><div class="laser"></div></div>
    </div>

    <div class="side rise">
      <h1>Hold your QR code up to the camera</h1>
      <p class="muted">Use the code from your confirmation email or ticket. Keep it steady about 20 cm from the screen.</p>
      <ul class="tips">
        <li><Icon name="sun" size={20} /> Turn your phone brightness up</li>
        <li><Icon name="scan" size={20} /> Or hold a printed code under the scanner</li>
      </ul>
      <div class="row">
        <button class="btn lg" onclick={() => app.go({ name: 'search' })}><Icon name="search" /> Search by name</button>
        <button class="btn lg ghost" onclick={flip} aria-label="Switch camera"><Icon name="sync" /> Switch camera</button>
      </div>
      {#if engine}<p class="faint eng">Decoder: {engine === 'native' ? 'built-in' : 'jsQR'}</p>{/if}
    </div>
  </section>
</main>

<style>
  .scan {
    height: 100%;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    background: var(--bg);
  }
  header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    padding: 14px 24px 0 12px;
  }
  header :global(.pill) {
    justify-self: end;
  }
  .back {
    justify-self: start;
    color: var(--ink-2);
  }
  .ttl {
    font-weight: 700;
    font-size: 17px;
  }
  .body {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 40px;
    align-items: center;
    padding: 16px 40px 28px;
    min-height: 0;
  }
  .cam {
    position: relative;
    width: min(440px, calc(100vh - 140px));
    aspect-ratio: 1;
    border-radius: 28px;
    overflow: hidden;
    background: #0b0b0e;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  video.mirror {
    transform: scaleX(-1);
  }
  .placeholder {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 40px;
    text-align: center;
    color: #c9c7c1;
    font-size: 15px;
    line-height: 1.45;
  }
  .frame {
    position: absolute;
    inset: 12%;
  }
  .frame i {
    position: absolute;
    width: 46px;
    height: 46px;
    border: 5px solid #fff;
    opacity: 0.9;
  }
  .frame i:nth-child(1) {
    top: 0;
    left: 0;
    border-right: 0;
    border-bottom: 0;
    border-top-left-radius: 18px;
  }
  .frame i:nth-child(2) {
    top: 0;
    right: 0;
    border-left: 0;
    border-bottom: 0;
    border-top-right-radius: 18px;
  }
  .frame i:nth-child(3) {
    bottom: 0;
    left: 0;
    border-right: 0;
    border-top: 0;
    border-bottom-left-radius: 18px;
  }
  .frame i:nth-child(4) {
    bottom: 0;
    right: 0;
    border-left: 0;
    border-top: 0;
    border-bottom-right-radius: 18px;
  }
  .laser {
    position: absolute;
    left: 8%;
    right: 8%;
    top: 0;
    height: 3px;
    border-radius: 2px;
    background: var(--accent);
    box-shadow: 0 0 12px var(--accent);
    animation: sweep 2.2s ease-in-out infinite alternate;
  }
  @keyframes sweep {
    to {
      transform: translateY(calc(min(440px, 100vh - 140px) * 0.76));
    }
  }
  .found .frame i {
    border-color: var(--ok);
  }
  .side h1 {
    font-size: clamp(28px, 3.8vw, 40px);
    line-height: 1.06;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  .side > p {
    margin-top: 12px;
    font-size: 17px;
  }
  .tips {
    list-style: none;
    padding: 0;
    margin: 22px 0 26px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    color: var(--ink-2);
    font-size: 16px;
  }
  .tips li {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .row {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .eng {
    margin-top: 16px;
    font-size: 12.5px;
  }
  @media (orientation: portrait) {
    header {
      grid-template-columns: 1fr auto;
      padding: 14px 16px 0 4px;
    }
    .ttl {
      display: none;
    }
    .body {
      grid-template-columns: minmax(0, 1fr);
      justify-items: center;
      padding: 8px 24px 28px;
      gap: 24px;
      align-content: center;
    }
    .cam {
      width: min(480px, 100%);
    }
    .side {
      text-align: center;
    }
    .tips {
      align-items: center;
    }
    .row {
      justify-content: center;
    }
  }
</style>
