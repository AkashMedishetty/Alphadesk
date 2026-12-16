import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const CORE = here('../core');
const DRIVER = here('../driver');

/**
 * Emits /sw.js from sw-template.js with the exact list of built files to precache: the app shell,
 * every lazily-loaded chunk (staff mode, workers, mock) and the badge fonts, so the kiosk keeps
 * working when the venue Wi-Fi drops and boots instantly on the 2017 tablet.
 */
function serviceWorker(): Plugin {
  return {
    name: 'orbit-kiosk-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js' && f !== 'index.html');
      const version = Date.now().toString(36);
      const tpl = readFileSync(here('./sw-template.js'), 'utf8');
      const src = tpl.replace('__VERSION__', JSON.stringify(version)).replace('__PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  // Relative base: the station serves the kiosk at "/" but staff may also open it from a sub-path.
  base: './',
  plugins: [svelte(), serviceWorker()],
  resolve: {
    alias: [
      { find: /^@orbit\/badge-core$/, replacement: `${CORE}/src/index.ts` },
      // Open Pantum BP2300/BP2310 driver (usb-direct print path): isomorphic encoder + WebUSB transport.
      { find: /^@orbit\/pantum-driver\/webusb$/, replacement: `${DRIVER}/src/transport/webusb.ts` },
      { find: /^@orbit\/pantum-driver$/, replacement: `${DRIVER}/src/index.ts` },
    ],
  },
  server: {
    port: 7310,
    strictPort: true,
    fs: { allow: [here('.'), CORE, DRIVER] },
    proxy: { '/api': { target: 'http://localhost:7300', changeOrigin: true } },
  },
  preview: { port: 7311, strictPort: true, proxy: { '/api': { target: 'http://localhost:7300', changeOrigin: true } } },
  worker: { format: 'es' },
  build: {
    // Chrome on Android 7/8 is evergreen (auto-updated), but keep syntax conservative for old WebViews.
    target: ['es2020', 'chrome87'],
    cssCodeSplit: true,
    modulePreload: { polyfill: false },
    reportCompressedSize: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
