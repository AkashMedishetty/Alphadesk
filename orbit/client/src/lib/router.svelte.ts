/**
 * Tiny hash router: "#/events/01H…" → { path, parts }. No library.
 * Each in-app push stores a depth index in history.state so `back()` never leaves the app from a
 * deep link (it navigates to a parent instead).
 */

function read(): string {
  const h = location.hash.replace(/^#/, '');
  const p = h.split('?')[0];
  return p.startsWith('/') ? p : '/' + p;
}

const depth = () => ((history.state as { orbitDepth?: number } | null)?.orbitDepth ?? 0);

class Router {
  path = $state(read());
  parts = $derived(this.path.split('/').filter(Boolean).map(decodeURIComponent));
  /** Top-level section, e.g. "events" for "/events/123". "" for home. */
  section = $derived(this.parts[0] ?? '');

  constructor() {
    const sync = () => {
      this.path = read();
    };
    addEventListener('hashchange', sync);
    addEventListener('popstate', sync);
  }

  go(path: string, replace = false) {
    const p = path.startsWith('/') ? path : '/' + path;
    if (p === this.path && !replace) return;
    const url = location.pathname + location.search + '#' + p;
    if (replace) history.replaceState({ orbitDepth: depth() }, '', url);
    else history.pushState({ orbitDepth: depth() + 1 }, '', url);
    this.path = p;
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
