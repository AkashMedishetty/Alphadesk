/**
 * Tiny hash router: "#/events/01H…?f=x" → { path, parts, query }. No library.
 * Each in-app push stores a depth index in history.state so `back()` never leaves the app from a
 * deep link (it navigates to a parent instead).
 */

function readHash(): string {
  const h = location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h : '/' + h;
}

const depth = () => ((history.state as { orbitDepth?: number } | null)?.orbitDepth ?? 0);

class Router {
  full = $state(readHash());
  path = $derived(this.full.split('?')[0]);
  query = $derived(new URLSearchParams(this.full.split('?')[1] ?? ''));
  parts = $derived(this.path.split('/').filter(Boolean).map(decodeURIComponent));
  /** Top-level section, e.g. "events" for "/events/123". "" for home. */
  section = $derived(this.parts[0] ?? '');

  constructor() {
    const sync = () => {
      this.full = readHash();
    };
    addEventListener('hashchange', sync);
    addEventListener('popstate', sync);
  }

  go(path: string, replace = false) {
    const p = path.startsWith('/') ? path : '/' + path;
    if (p === this.full && !replace) return;
    const url = location.pathname + location.search + '#' + p;
    if (replace) history.replaceState({ orbitDepth: depth() }, '', url);
    else history.pushState({ orbitDepth: depth() + 1 }, '', url);
    this.full = p;
  }

  back(fallback = '/') {
    if (depth() > 0) history.back();
    else this.go(fallback, true);
  }
}

export const router = new Router();

export function href(path: string) {
  return '#' + (path.startsWith('/') ? path : '/' + path);
}
