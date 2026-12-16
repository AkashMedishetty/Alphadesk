import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { registerServiceWorker } from './lib/kiosk.ts';

const target = document.getElementById('app')!;
mount(App, { target });
registerServiceWorker();
