import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Emits /sw.js from sw-template.js with the exact list of built files to precache, so every
 * lazily-loaded screen is available offline and on a slow tablet after the first visit.
 */
function serviceWorker(): Plugin {
  return {
    name: 'orbit-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js');
      const version = Date.now().toString(36);
      const tpl = readFileSync(fileURLToPath(new URL('./sw-template.js', import.meta.url)), 'utf8');
      const src = tpl
        .replace('__VERSION__', JSON.stringify(version))
        .replace('__PRECACHE__', JSON.stringify(files.map((f) => '/' + f)));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8')) as { version: string };

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [svelte(), serviceWorker()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  preview: { port: 8802 },
  build: {
    target: ['es2020', 'chrome87', 'safari14'],
    cssCodeSplit: true,
    modulePreload: { polyfill: false },
    reportCompressedSize: true,
  },
});
