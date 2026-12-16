import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { applyTheme, store } from './lib/store.svelte.ts';

applyTheme(store.theme);
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(store.theme));
store.start();

mount(App, { target: document.getElementById('app')! });

if (import.meta.env.PROD && 'serviceWorker' in navigator && !store.demo) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* SW is an enhancement; the app works without it */
    });
  });
}
