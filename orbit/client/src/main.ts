import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { applyTheme, store } from './lib/store.svelte.ts';

applyTheme(store.theme);
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(store.theme));
const mountApp = () => mount(App, { target: document.getElementById('app')! });
// Demo data loads in a lazy chunk: mount once it is in, so the first paint is not an empty-state flash.
const ready = store.start();
if (ready) void ready.catch(() => {}).finally(mountApp);
else mountApp();

if (import.meta.env.PROD && 'serviceWorker' in navigator && !store.demo) {
  addEventListener('load', () => {
    // A page that already had a worker gets a new one only on a new deploy: offer a reload then.
    const hadController = !!navigator.serviceWorker.controller;
    let announced = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || announced) return;
      announced = true;
      store.toast('info', 'Update ready', { label: 'Reload', run: () => location.reload() }, 0);
    });
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        // Kiosks stay open for days: look for new builds when shown and hourly.
        const check = () => void reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
        setInterval(check, 3600_000);
      })
      .catch(() => {
        /* SW is an enhancement; the app works without it */
      });
  });
}
