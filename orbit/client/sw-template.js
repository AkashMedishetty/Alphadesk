/* Orbit service worker — generated at build time from client/sw-template.js. */
/* eslint-disable no-restricted-globals */
const VERSION = __VERSION__;
const PRECACHE = __PRECACHE__;
const CACHE = 'orbit-' + VERSION;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(Array.from(new Set(SHELL.concat(PRECACHE)))).catch(() => c.addAll(SHELL)))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  // Keep the previous version's cache: a page still running the old build may lazy-load one of its
  // hashed chunks after this worker takes over. Older ones go. (CacheStorage keys are in creation order.)
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const old = keys.filter((k) => k.startsWith('orbit-') && k !== CACHE);
        return Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
      })
      .then(() => self.clients.claim()),
  );
});

// The hub sends `Vary: Origin` (CORS) while precache requests carry no Origin and module/CSS requests
// do, so every lookup ignores Vary — otherwise the precache never matches and offline start is blank.
const MATCH = { ignoreVary: true };
/** Venue Wi-Fi can be associated but dead: past this, a cached shell beats waiting for TCP timeouts. */
const NAV_TIMEOUT_MS = 1500;

function cachedShell() {
  return caches.match('/index.html', MATCH).then((r) => r || caches.match('/', MATCH));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws') || url.pathname.startsWith('/webhooks')) return;

  // App shell: network-first (fresh deploys win), but the cached copy after NAV_TIMEOUT_MS or offline.
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    const network = fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put('/index.html', copy)));
      }
      return res;
    });
    event.respondWith(
      new Promise((resolve) => {
        let done = false;
        const settle = (r) => {
          if (!done && r) {
            done = true;
            resolve(r);
          }
        };
        // On timeout with nothing cached, settle() ignores undefined and we keep waiting for the network.
        const timer = setTimeout(() => cachedShell().then(settle), NAV_TIMEOUT_MS);
        network.then(
          (res) => {
            clearTimeout(timer);
            settle(res);
          },
          () => {
            clearTimeout(timer);
            cachedShell().then((r) => settle(r || Response.error()));
          },
        );
      }),
    );
    event.waitUntil(network.catch(() => {}));
    return;
  }

  // Hashed assets are immutable: cache-first (any version's cache).
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req, MATCH).then(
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

  // Everything else (icons, manifest): stale-while-revalidate.
  event.respondWith(
    caches.match(req, MATCH).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit || Response.error());
      return hit || net;
    }),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'Orbit', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Orbit';
  const options = {
    body: data.body || '',
    tag: data.id || undefined,
    renotify: !!data.id,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    requireInteraction: data.level === 'urgent',
    data: { href: data.href || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || '/';
  const route = href.startsWith('#') ? href.slice(1) : href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          client.postMessage({ type: 'navigate', href: route });
          return client.focus();
        }
      }
      return self.clients.openWindow('/#' + (route.startsWith('/') ? route : '/' + route));
    }),
  );
});
