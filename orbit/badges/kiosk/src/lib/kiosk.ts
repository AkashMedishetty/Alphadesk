/**
 * Kiosk hardening for the tablet: keep the screen on (Wake Lock, re-acquired when the page becomes
 * visible again), block the long-press context menu, pinch-zoom and pull-to-refresh, offer
 * fullscreen on first touch, and register the service worker.
 */

type WakeLockSentinelLike = { release(): Promise<void>; addEventListener?: (t: string, f: () => void) => void };

let sentinel: WakeLockSentinelLike | null = null;
export let wakeLockActive = false;

export async function keepAwake(): Promise<boolean> {
  const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
  if (!wl || document.visibilityState !== 'visible') return false;
  try {
    sentinel = await wl.request('screen');
    wakeLockActive = true;
    sentinel.addEventListener?.('release', () => {
      wakeLockActive = false;
    });
    return true;
  } catch {
    wakeLockActive = false;
    return false;
  }
}

export function installKioskGuards(): () => void {
  const onCtx = (e: Event) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    e.preventDefault();
  };
  const onGesture = (e: Event) => e.preventDefault();
  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length > 1) e.preventDefault(); // no pinch-zoom
  };
  const onVis = () => {
    if (document.visibilityState === 'visible') void keepAwake();
  };
  const onFirstTouch = () => {
    void keepAwake();
    const el = document.documentElement as HTMLElement & { requestFullscreen?: (o?: object) => Promise<void> };
    if (!document.fullscreenElement && el.requestFullscreen && matchMedia('(display-mode: browser)').matches) {
      el.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
    }
  };
  document.addEventListener('contextmenu', onCtx);
  document.addEventListener('gesturestart', onGesture);
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('visibilitychange', onVis);
  document.addEventListener('pointerdown', onFirstTouch, { once: true });
  void keepAwake();
  return () => {
    document.removeEventListener('contextmenu', onCtx);
    document.removeEventListener('gesturestart', onGesture);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('visibilitychange', onVis);
    sentinel?.release().catch(() => undefined);
  };
}

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

/** Calls `onIdle` after `ms` without pointer/key input. Returns a controller. */
export function idleTimer(getMs: () => number, onIdle: () => void): { reset(): void; stop(): void } {
  let t: ReturnType<typeof setTimeout> | null = null;
  const reset = () => {
    if (t) clearTimeout(t);
    t = setTimeout(onIdle, getMs());
  };
  const evs = ['pointerdown', 'keydown', 'input', 'wheel'];
  for (const e of evs) document.addEventListener(e, reset, { passive: true, capture: true });
  reset();
  return {
    reset,
    stop() {
      if (t) clearTimeout(t);
      for (const e of evs) document.removeEventListener(e, reset, { capture: true });
    },
  };
}

export const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
