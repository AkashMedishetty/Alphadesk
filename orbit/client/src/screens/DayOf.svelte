<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { dayOfFocus, runAt } from '../lib/derive.ts';
  import { countdown, fmtTime } from '../lib/time.ts';
  import { patchRun } from '../lib/actions.ts';
  import Icon from '../components/Icon.svelte';
  import ConnPill from '../components/ConnPill.svelte';

  let { id }: { id: string } = $props();

  // Day-of needs a 1 s clock (the global one ticks every 15 s).
  let now = $state(Date.now());
  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });

  // Keep the screen awake while running an event (where supported).
  $effect(() => {
    type WL = { release(): Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WL> } };
    let lock: WL | null = null;
    let alive = true;
    const acquire = () =>
      nav.wakeLock
        ?.request('screen')
        .then((l) => {
          if (alive) lock = l;
          else void l.release();
        })
        .catch(() => {});
    void acquire();
    const onVis = () => document.visibilityState === 'visible' && acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => {});
    };
  });

  const ev = $derived(store.db.events[id]);
  const items = $derived(store.runsheet.filter((r) => r.eventId === id));
  const focus = $derived(dayOfFocus(items, now));
  const vendors = $derived(ev ? ev.vendorIds.map((v) => store.db.vendors[v]).filter(Boolean) : []);
  const doneCount = $derived(items.filter((i) => i.done).length);

  const curEnd = $derived(focus.current ? runAt(focus.current) + (focus.current.durationMin ?? 0) * 60000 : 0);
  const nextIn = $derived(focus.next ? runAt(focus.next) - now : 0);
  let vendorPick = $state(false);

  function done() {
    if (focus.current) void patchRun(focus.current, { done: true });
    else if (focus.next) void patchRun(focus.next, { done: true });
  }

  /** The whole remaining schedule slips by 10 minutes. */
  function delay() {
    const targets = [focus.next, ...focus.remaining].filter((x): x is NonNullable<typeof x> => !!x);
    for (const it of targets) void patchRun(it, { delayedMin: (it.delayedMin ?? 0) + 10 });
    store.toast('warn', `Schedule pushed by 10 min (${targets.length} items)`);
  }

  function vendorLate(name: string) {
    vendorPick = false;
    const text = `${name} is late for ${ev?.title ?? 'the event'}, draft a WhatsApp asking for their ETA and a backup plan`;
    void store.command(text).then((tmp) => router.go('/commands/' + tmp));
  }
</script>

<div class="dayof">
  <header>
    <button class="btn icon-only ghost" aria-label="Exit day-of mode" onclick={() => router.back('/events/' + id)}><Icon name="x" size={24} /></button>
    <div class="ht">
      <span class="pill success"><span class="dot live pulse"></span>Day-of</span>
      <span class="evt clamp-1">{ev?.title ?? 'Event'}</span>
    </div>
    <ConnPill />
    <span class="clock num">{fmtTime(now)}</span>
  </header>

  {#if !items.length}
    <div class="empty big">No run-sheet for this event yet.</div>
  {:else}
    <main class="stage">
      <section class="now-card" aria-live="polite">
        <span class="lab">Now</span>
        {#if focus.current}
          <h1 class="title">{focus.current.title}</h1>
          <p class="who">{focus.current.owner ?? ''}</p>
          {#if focus.current.durationMin}
            {@const left = curEnd - now}
            <p class="cd num" class:over={left < 0}>{left < 0 ? 'Over by ' + countdown(-left) : countdown(left) + ' left'}</p>
          {/if}
        {:else}
          <h1 class="title quiet">Waiting to start</h1>
        {/if}
      </section>

      <section class="next-card">
        <span class="lab">Next</span>
        {#if focus.next}
          <div class="nrow">
            <div class="ntext">
              <h2 class="ntitle">{focus.next.title}</h2>
              <p class="who">{fmtTime(runAt(focus.next))}{focus.next.owner ? ' · ' + focus.next.owner : ''}{focus.next.delayedMin ? ` · +${focus.next.delayedMin} min` : ''}</p>
            </div>
            <span class="ncd num" class:soon={nextIn < 5 * 60000} class:over={nextIn < 0}>{nextIn < 0 ? '-' : ''}{countdown(Math.abs(nextIn))}</span>
          </div>
        {:else}
          <h2 class="ntitle quiet">That’s the last item 🎉</h2>
        {/if}
      </section>

      <div class="actions">
        <button class="act primary press" onclick={done} disabled={!focus.current && !focus.next}>
          <Icon name="check" size={26} stroke={2.4} /><span>Mark done</span>
        </button>
        <button class="act press" onclick={delay} disabled={!focus.next}>
          <Icon name="delay" size={26} /><span>+10 min delay</span>
        </button>
        <button class="act press" onclick={() => (vendorPick = !vendorPick)} aria-expanded={vendorPick}>
          <Icon name="alert" size={26} /><span>Vendor late</span>
        </button>
      </div>

      {#if vendorPick}
        <div class="vpick">
          {#each vendors as v (v.id)}
            <button class="chip" onclick={() => vendorLate(v.name)}>{v.name}</button>
          {:else}
            <span class="faint">No vendors on this event.</span>
          {/each}
        </div>
      {/if}

      <section class="rest">
        <div class="rh"><span class="lab">Later</span><span class="faint num">{doneCount}/{items.length} done</span></div>
        <ol>
          {#each focus.remaining as r (r.id)}
            <li><span class="num t">{fmtTime(runAt(r))}</span><span class="clamp-1">{r.title}</span>{#if r.delayedMin}<span class="late">+{r.delayedMin}</span>{/if}</li>
          {:else}
            <li class="faint">Nothing after the next item.</li>
          {/each}
        </ol>
      </section>
    </main>
  {/if}
</div>

<style>
  .dayof {
    position: fixed;
    inset: 0;
    background: var(--bg);
    display: flex;
    flex-direction: column;
    padding: calc(8px + var(--safe-t)) 16px calc(16px + var(--safe-b));
    overflow-y: auto;
    z-index: 40;
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 56px;
  }
  .ht {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }
  .evt {
    font-weight: 600;
    font-size: var(--t-sm);
    color: var(--text-2);
  }
  .clock {
    font-size: var(--t-lg);
    font-weight: 600;
    display: none;
  }
  .stage {
    flex: 1;
    display: grid;
    gap: 14px;
    align-content: start;
    padding-top: 10px;
  }
  .lab {
    font-size: var(--t-xs);
    text-transform: uppercase;
    letter-spacing: 0.12em;
    font-weight: 700;
    color: var(--text-3);
  }
  .now-card {
    padding: 22px;
    border-radius: var(--r-lg);
    background: linear-gradient(160deg, var(--accent-soft), transparent 60%), var(--surface);
    border: 1px solid var(--line-2);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .now-card .lab {
    color: var(--accent);
  }
  .title {
    font-size: clamp(30px, 7vw, 64px);
    font-weight: 700;
    letter-spacing: -0.03em;
    line-height: 1.05;
  }
  .quiet {
    color: var(--text-2);
  }
  .who {
    color: var(--text-2);
    font-size: var(--t-md);
  }
  .cd {
    margin-top: 10px;
    font-size: clamp(22px, 4vw, 34px);
    font-weight: 600;
    color: var(--success);
  }
  .cd.over {
    color: var(--urgent);
  }
  .next-card {
    container-type: inline-size;
    padding: 18px 22px;
    border-radius: var(--r-lg);
    background: var(--surface);
    border: 1px solid var(--line);
  }
  .nrow {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    align-items: center;
    margin-top: 4px;
  }
  .ntext {
    flex: 1 1 200px;
    min-width: 0;
  }
  .ntitle {
    font-size: clamp(20px, 4vw, 32px);
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1.15;
  }
  .ncd {
    font-size: clamp(30px, 7vw, 60px);
    /* sized by the card, not the viewport, so the title keeps room in the narrow tablet column */
    font-size: clamp(30px, 12cqi, 60px);
    font-weight: 300;
    letter-spacing: -0.03em;
  }
  .ncd.soon {
    color: var(--warn);
    font-weight: 500;
  }
  .ncd.over {
    color: var(--urgent);
  }
  .actions {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .act {
    min-height: 92px;
    border-radius: var(--r);
    background: var(--surface-2);
    border: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    font-weight: 650;
    font-size: var(--t-sm);
  }
  .act.primary {
    background: var(--success);
    color: #04140c;
    border-color: transparent;
  }
  .act:disabled {
    opacity: 0.4;
  }
  .vpick {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .rest {
    padding: 4px 4px 0;
  }
  .rh {
    display: flex;
    justify-content: space-between;
    font-size: var(--t-xs);
  }
  .rest ol {
    list-style: none;
    padding: 0;
    margin: 8px 0 0;
  }
  .rest li {
    display: flex;
    gap: 14px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
    color: var(--text-2);
  }
  .rest .t {
    width: 72px;
    flex: none;
    color: var(--text-3);
  }
  .late {
    color: var(--warn);
    font-size: var(--t-xs);
    margin-left: auto;
  }
  .big {
    flex: 1;
    justify-content: center;
  }
  @media (min-width: 900px) {
    .dayof {
      padding: 16px 32px 24px;
    }
    .clock {
      display: block;
    }
    .stage {
      grid-template-columns: 1.5fr 1fr;
      grid-template-areas: 'now next' 'now actions' 'vp vp' 'rest rest';
      max-width: 1400px;
      width: 100%;
      margin: 0 auto;
    }
    .now-card {
      grid-area: now;
      justify-content: center;
      padding: 32px;
    }
    .next-card {
      grid-area: next;
    }
    .actions {
      grid-area: actions;
    }
    .vpick {
      grid-area: vp;
    }
    .rest {
      grid-area: rest;
    }
  }
  @media (min-width: 900px) and (max-height: 700px) {
    .rest {
      display: none;
    }
    .act {
      min-height: 76px;
    }
  }
</style>
