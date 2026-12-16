<script lang="ts">
  import { onMount } from 'svelte';
  import { app, parseHash } from './lib/app.svelte.ts';
  import { installKioskGuards, idleTimer } from './lib/kiosk.ts';
  import { WedgeDetector, codeFromScan } from './lib/wedge.ts';
  import PinPad from './components/PinPad.svelte';
  import Attract from './attendee/Attract.svelte';
  import Search from './attendee/Search.svelte';
  import Confirm from './attendee/Confirm.svelte';
  import Printing from './attendee/Printing.svelte';
  import Success from './attendee/Success.svelte';
  import Pair from './attendee/Pair.svelte';

  const Scan = () => import('./attendee/Scan.svelte');
  const WalkUp = () => import('./attendee/WalkUp.svelte');
  const Staff = () => import('./staff/Staff.svelte');

  const params = new URLSearchParams(location.search);
  const mockParam = params.get('mock');
  let mock = false;
  try {
    if (mockParam !== null) sessionStorage.setItem('orbit.kiosk.mock', mockParam === '0' ? '' : '1');
    mock = sessionStorage.getItem('orbit.kiosk.mock') === '1';
  } catch {
    mock = mockParam === '1';
  }

  const staffMode = $derived(app.route.name === 'staff');

  // theme
  let systemDark = $state(typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
  $effect(() => {
    const dark = app.theme === 'auto' ? systemDark : app.theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]:not([media])')?.setAttribute('content', dark ? '#0c0d10' : '#f3f2ee');
  });

  async function applyRoute(hash: string) {
    const r = parseHash(hash);
    if (r.name === 'staff') {
      if (app.staffUnlocked) app.go(r);
      else {
        app.go({ name: 'attract' });
        await app.enterStaff(r.tab, r.arg);
      }
      return;
    }
    // Transient screens can't be deep-linked (no flow state after a reload).
    if (r.name === 'printing' || r.name === 'success') return app.home();
    if (r.name === 'confirm' && !app.attendee(r.id)) return app.home();
    app.go(r);
  }

  onMount(() => {
    const unguard = installKioskGuards();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onMq = () => (systemDark = mq.matches);
    mq.addEventListener?.('change', onMq);

    // Demo/training mode only: expose the app for scripted walkthroughs (screenshots, perf runs).
    if (mock) (window as unknown as { __kiosk?: typeof app }).__kiosk = app;
    void app.boot({ mock }).then(() => applyRoute(location.hash));
    const onHash = () => {
      const want = parseHash(location.hash);
      if (JSON.stringify(want) !== JSON.stringify(app.route)) void applyRoute(location.hash);
    };
    window.addEventListener('hashchange', onHash);

    // Hardware scanner (keyboard wedge) works from any attendee screen.
    const wedge = new WedgeDetector({
      onScan: (raw) => void handleScan(raw),
    });
    const onKey = (e: KeyboardEvent) => {
      if (app.route.name === 'staff' || app.pinPrompt) return;
      if (wedge.handle(e)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);

    // Attendee screens fall back to the attract screen when left alone.
    const idle = idleTimer(
      () => app.settings.idleTimeoutS * 1000,
      () => {
        const n = app.route.name;
        if (n === 'staff') return;
        if (n === 'printing' && app.flow && !app.flow.error) return idle.reset();
        if (n !== 'attract' && n !== 'pair') {
          app.pinPrompt?.resolve(false);
          app.home();
        }
      },
    );
    const onStaffTouch = () => app.touchStaff();
    document.addEventListener('pointerdown', onStaffTouch, { passive: true });
    document.addEventListener('keydown', onStaffTouch, { passive: true });

    return () => {
      unguard();
      idle.stop();
      mq.removeEventListener?.('change', onMq);
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onStaffTouch);
      document.removeEventListener('keydown', onStaffTouch);
    };
  });

  async function handleScan(raw: string) {
    const code = codeFromScan(raw);
    if (!code) return;
    const a = await app.lookupCode(code);
    if (a) app.go({ name: 'confirm', id: a.id });
    else app.toast('warn', `We couldn’t find “${code}”. Try searching by name.`, 5000);
  }

  function pinResult(ok: boolean) {
    const p = app.pinPrompt;
    app.pinPrompt = null;
    p?.resolve(ok);
  }
</script>

<div class="root" class:kiosk-lock={!staffMode}>
  {#if !app.booted}
    <div class="boot"><div class="spinner"></div></div>
  {:else if app.route.name === 'attract'}
    <Attract />
  {:else if app.route.name === 'search'}
    <Search />
  {:else if app.route.name === 'scan'}
    {#await Scan() then m}<m.default onscan={handleScan} />{/await}
  {:else if app.route.name === 'confirm'}
    {#key app.route.id}<Confirm id={app.route.id} />{/key}
  {:else if app.route.name === 'printing'}
    <Printing />
  {:else if app.route.name === 'success'}
    <Success />
  {:else if app.route.name === 'walkup'}
    {#await WalkUp() then m}<m.default />{/await}
  {:else if app.route.name === 'pair'}
    <Pair />
  {:else if app.route.name === 'staff'}
    {#await Staff() then m}<m.default />{/await}
  {/if}

  {#if app.pinPrompt}
    <PinPad reason={app.pinPrompt.reason} onresult={pinResult} />
  {/if}

  {#if app.toasts.length}
    <div class="toasts" aria-live="polite">
      {#each app.toasts as t (t.id)}
        <div class="toast {t.kind} rise">{t.text}</div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .root {
    height: 100%;
    position: relative;
  }
  .boot {
    height: 100%;
    display: grid;
    place-items: center;
  }
  .spinner {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: 3px solid var(--line);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .toasts {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    z-index: 100;
    pointer-events: none;
    width: max-content;
    max-width: calc(100vw - 32px);
  }
  .toast {
    padding: 13px 20px;
    border-radius: 14px;
    background: var(--ink);
    color: var(--bg);
    font-weight: 600;
    font-size: 15px;
    box-shadow: var(--paper-shadow);
    max-width: 100%;
  }
  .toast.error {
    background: var(--bad);
    color: #fff;
  }
  .toast.warn {
    background: var(--warn);
    color: #fff;
  }
  .toast.ok {
    background: var(--ok);
    color: #fff;
  }
</style>
