<script lang="ts">
  import { tick } from 'svelte';
  import { store } from './lib/store.svelte.ts';
  import { router } from './lib/router.svelte.ts';
  import Lazy, { preload, type Loader } from './components/Lazy.svelte';
  import Nav from './components/Nav.svelte';
  import CommandBar from './components/CommandBar.svelte';
  import CommandSheet from './components/CommandSheet.svelte';
  import LiveColumn from './components/LiveColumn.svelte';
  import Toasts from './components/Toasts.svelte';
  import ConnPill from './components/ConnPill.svelte';
  import Now from './screens/Now.svelte';

  const L = {
    approvals: () => import('./screens/Approvals.svelte'),
    inbox: () => import('./screens/Inbox.svelte'),
    events: () => import('./screens/Events.svelte'),
    event: () => import('./screens/EventDetail.svelte'),
    dayof: () => import('./screens/DayOf.svelte'),
    sessions: () => import('./screens/Sessions.svelte'),
    session: () => import('./screens/SessionDetail.svelte'),
    reminders: () => import('./screens/Reminders.svelte'),
    devices: () => import('./screens/Devices.svelte'),
    settings: () => import('./screens/Settings.svelte'),
    more: () => import('./screens/More.svelte'),
    onboarding: () => import('./screens/Onboarding.svelte'),
    tablet: () => import('./screens/Tablet.svelte'),
  } satisfies Record<string, Loader>;

  /** The last non-overlay route: what stays visible under the command sheet. */
  let basePath = $state(router.path.startsWith('/commands/') ? '/' : router.path);
  $effect(() => {
    if (router.section !== 'commands') basePath = router.path;
  });

  const overlayCommand = $derived(router.parts[0] === 'commands' ? (router.parts[1] ?? null) : null);
  const parts = $derived(basePath.split('/').filter(Boolean).map(decodeURIComponent));
  const dayOf = $derived(parts[0] === 'events' && parts[2] === 'live' ? parts[1] : null);

  const view = $derived.by((): { loader: Loader | null; props: Record<string, unknown> } => {
    const [s, a] = parts;
    switch (s) {
      case 'approvals':
        return { loader: L.approvals, props: { id: a } };
      case 'inbox':
        return { loader: L.inbox, props: { thread: a } };
      case 'events':
        return a ? { loader: L.event, props: { id: a } } : { loader: L.events, props: {} };
      case 'sessions':
        return a ? { loader: L.session, props: { id: a } } : { loader: L.sessions, props: {} };
      case 'reminders':
        return { loader: L.reminders, props: {} };
      case 'devices':
        return { loader: L.devices, props: {} };
      case 'settings':
        return { loader: L.settings, props: {} };
      case 'more':
        return { loader: L.more, props: {} };
      case 'tablet':
        return { loader: L.tablet, props: {} };
      default:
        return { loader: null, props: {} };
    }
  });

  /**
   * Keep-alive for the top-level list screens: once mounted they stay in the DOM (display:none when
   * inactive), so switching tabs on the slow tablet is a visibility toggle instead of a full re-mount.
   * Detail routes (/events/:id, /inbox/:thread, …) still mount fresh. The tab-bar screens are pre-mounted
   * when the app is idle so even the first switch is instant.
   */
  const KEEP: Record<string, Loader | null> = {
    '': null,
    approvals: L.approvals,
    inbox: L.inbox,
    events: L.events,
    reminders: L.reminders,
    sessions: L.sessions,
    devices: L.devices,
    more: L.more,
  };
  const keepKey = $derived(!view.loader ? '' : parts.length <= 1 && (parts[0] ?? '') in KEEP ? (parts[0] ?? '') : null);
  let kept = $state<string[]>([]);
  const slots = $derived(keepKey !== null && !kept.includes(keepKey) ? [...kept, keepKey] : kept);
  $effect(() => {
    if (keepKey !== null && !kept.includes(keepKey)) kept.push(keepKey);
  });

  let scroller: HTMLElement | undefined = $state();
  /**
   * Kept-alive screens share one scroller, so remember each route's scroll position: Inbox → thread →
   * Back lands where you were. Fresh (detail) routes start at the top.
   */
  const scrollPos = new Map<string, number>();
  let activeKey = '';
  const routeKey = $derived(parts.join('/'));
  function onScroll() {
    if (scroller) scrollPos.set(activeKey, scroller.scrollTop);
  }
  $effect(() => {
    const key = routeKey;
    const target = keepKey !== null ? (scrollPos.get(key) ?? 0) : 0;
    activeKey = key;
    void tick().then(() =>
      requestAnimationFrame(() => {
        if (activeKey === key) scroller?.scrollTo(0, target);
      }),
    );
  });

  // Warm every lazy screen once idle so later navigation is instant (and SW-cached).
  $effect(() => {
    if (!store.token) return;
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: object) => number }).requestIdleCallback;
    let cancelled = false;
    const later = (fn: () => void, ms: number) => (idle ? idle(fn, { timeout: ms }) : setTimeout(fn, ms));
    // Pre-mount the tab-bar screens one per idle slot (hidden), so the first tab switch is instant too.
    const warm = ['', 'approvals', 'inbox', 'events'];
    const mountNext = () => {
      if (cancelled) return;
      const k = warm.find((w) => !kept.includes(w));
      if (k === undefined) return;
      kept.push(k);
      later(mountNext, 1500);
    };
    const run = () => {
      if (cancelled) return;
      preload(Object.values(L).filter((l) => l !== L.onboarding));
      later(mountNext, 2000);
    };
    later(run, 4000);
    return () => {
      cancelled = true;
    };
  });

  // In-app links (#/…) go through the router so Back stays inside Orbit.
  function onClick(e: MouseEvent) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a');
    const h = a?.getAttribute('href');
    if (!a || !h || !h.startsWith('#/') || a.target) return;
    e.preventDefault();
    router.go(h.slice(1));
  }

  // Notification click from the service worker → navigate.
  $effect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; href?: string } | null;
      if (d?.type === 'navigate' && typeof d.href === 'string') router.go(d.href);
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  });
</script>

<svelte:document onclick={onClick} />

{#if !store.token}
  <Lazy loader={L.onboarding} />
{:else if dayOf}
  <Lazy loader={L.dayof} props={{ id: dayOf }} />
{:else}
  <div class="shell">
    <Nav />
    <div class="main-col">
      <div class="cmd-slot">
        <CommandBar />
      </div>
      <main class="content" bind:this={scroller} onscroll={onScroll} id="main">
        {#if store.conn !== 'live'}
          <div class="conn-float"><ConnPill /></div>
        {/if}
        {#each slots as k (k)}
          {@const loader = KEEP[k]}
          <div class="slot" hidden={k !== keepKey}>
            {#if loader}
              <Lazy {loader} />
            {:else}
              <Now />
            {/if}
          </div>
        {/each}
        {#if keepKey === null && view.loader}
          <Lazy loader={view.loader} props={view.props} />
        {/if}
      </main>
    </div>
    <aside class="live-col" aria-label="Live">
      <LiveColumn />
    </aside>
  </div>
{/if}

{#if overlayCommand && store.token}
  <CommandSheet id={overlayCommand} />
{/if}

<Toasts />

<style>
  .shell {
    display: flex;
    height: 100%;
    min-height: 0;
  }
  .main-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    position: relative;
    /* phone: leave room for the docked command bar + tab bar */
    padding-bottom: calc(var(--tabbar-h) + 72px + var(--safe-b));
    padding-top: var(--safe-t);
  }
  .slot {
    display: contents;
  }
  .slot[hidden] {
    display: none;
  }
  .conn-float {
    position: sticky;
    top: 8px;
    z-index: 5;
    display: flex;
    justify-content: center;
    height: 0;
    overflow: visible;
  }
  .cmd-slot {
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(var(--tabbar-h) + var(--safe-b));
    z-index: 30;
    padding: 8px 12px;
    background: var(--bg);
    border-top: 1px solid var(--line);
  }
  .live-col {
    display: none;
  }

  @media (min-width: 600px) {
    .content {
      padding-bottom: 0;
      padding-top: 0;
    }
    .cmd-slot {
      position: static;
      padding: 14px var(--s6) 0;
      border-top: 0;
      background: transparent;
      padding-top: calc(14px + var(--safe-t));
    }
  }
  @media (min-width: 900px) {
    .cmd-slot {
      padding-left: var(--s7);
      padding-right: var(--s7);
    }
  }
  /* The Live column only from 1100 px: the 960 px tablet keeps the whole width for the main view. */
  @media (min-width: 1100px) {
    .live-col {
      display: block;
      width: 288px;
      flex: none;
      border-left: 1px solid var(--line);
      background: var(--bg-2);
      overflow-y: auto;
      overscroll-behavior: contain;
    }
  }
  @media (min-width: 1200px) {
    .live-col {
      width: var(--live-w);
    }
  }
  @media (min-width: 1360px) {
    .live-col {
      width: 360px;
    }
  }
</style>
