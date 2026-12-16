/// <reference lib="webworker" />
/** Fallback QR decoder (jsQR) for browsers without BarcodeDetector. Loaded only when needed. */
import jsQR from 'jsqr';

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = (ev: MessageEvent<{ id: number; data: Uint8ClampedArray; width: number; height: number }>) => {
  const { id, data, width, height } = ev.data;
  let text: string | null = null;
  try {
    const r = jsQR(data, width, height, { inversionAttempts: 'dontInvert' });
    text = r?.data ?? null;
  } catch {
    text = null;
  }
  scope.postMessage({ id, text });
};
