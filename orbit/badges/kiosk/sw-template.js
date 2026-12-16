/* Orbit Badge Kiosk service worker — generated at build time from kiosk/sw-template.js.
   App shell + every built chunk (staff mode, render worker, fonts) are precached so the kiosk
   boots and previews badges with the venue network down. /api is never cached. */
const VERSION = __VERSION__;
const PRECACHE = __PRECACHE__;
const CACHE = 'orbit-kiosk-' + VERSION;
const scopeUrl = (p) => new URL(p, self.registration.scope).href;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => {
        const all = Array.from(new Set(SHELL.concat(PRECACHE).map(scopeUrl)));
        return c.addAll(all).catch(() => c.addAll(SHELL.map(scopeUrl)));
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('orbit-kiosk-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Navigations: network first (fresh deploys win), cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(scopeUrl('./index.html'), copy));
          }
          return res;
        })
        .catch(() => caches.match(scopeUrl('./index.html')).then((r) => r || caches.match(scopeUrl('./')))),
    );
    return;
  }

  // Hashed assets are immutable: cache first.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Icons / manifest: stale-while-revalidate.
  event.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    }),
  );
});
