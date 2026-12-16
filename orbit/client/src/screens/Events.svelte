<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { eventBucket, money, type EventBucket } from '../lib/derive.ts';
  import { fmtDay, fmtTime, fmtMonth, fmtDayNum } from '../lib/time.ts';
  import Icon from '../components/Icon.svelte';

  const TABS: Array<[EventBucket, string]> = [
    ['upcoming', 'Upcoming'],
    ['live', 'Live'],
    ['leads', 'Leads'],
    ['done', 'Done'],
  ];
  const groups = $derived.by(() => {
    const g: Record<EventBucket, typeof store.events> = { upcoming: [], live: [], leads: [], done: [] };
    for (const e of store.events) g[eventBucket(e)].push(e);
    g.done = g.done.slice().reverse().slice(0, 60);
    return g;
  });
  let tab = $state<EventBucket>(store.events.some((e) => e.status === 'live') ? 'live' : 'upcoming');
  /** Render at most `limit` cards; "Show more" pages in the rest (keeps a long-lived kiosk light). */
  const PAGE = 100;
  let limit = $state(PAGE);
  const all = $derived(groups[tab]);
  const list = $derived(all.slice(0, limit));
  const STATUS_TONE: Record<string, string> = { live: 'success', wrap: 'success', confirmed: 'accent', planning: '', lead: 'warn', done: '', cancelled: 'urgent' };
</script>

<div class="screen">
  <div class="screen-head"><h1>Events</h1></div>
  <div class="chips tabs">
    {#each TABS as [k, label] (k)}
      <button class="chip" aria-pressed={tab === k} onclick={() => ((tab = k), (limit = PAGE))}>
        {#if k === 'live' && groups.live.length}<span class="dot live pulse"></span>{/if}
        {label}<span class="cnt num">{groups[k].length}</span>
      </button>
    {/each}
  </div>

  {#if list.length}
    <div class="grid">
      {#each list as e (e.id)}
        <a class="ev card press" class:live={e.status === 'live'} href={'#/events/' + e.id}>
          <div class="date">
            <span class="m">{fmtMonth(e.startsAt)}</span>
            <span class="d num">{fmtDayNum(e.startsAt)}</span>
          </div>
          <div class="info">
            <div class="l1">
              <span class="t clamp-2">{e.title}</span>
            </div>
            <span class="sub clamp-1">{e.client}{e.venue ? ` · ${e.venue}` : ''}</span>
            <div class="l3">
              <span class="pill {STATUS_TONE[e.status]}">{e.status}</span>
              <span class="faint meta num">{fmtDay(e.startsAt)} · {fmtTime(e.startsAt)}</span>
              {#if e.budget}<span class="faint meta num">{money(e.budget, e.currency)}</span>{/if}
            </div>
            {#if e.issues.length}
              <p class="issue clamp-1"><Icon name="alert" size={14} />{e.issues[0]}{e.issues.length > 1 ? ` +${e.issues.length - 1}` : ''}</p>
            {/if}
          </div>
        </a>
      {/each}
    </div>
    {#if all.length > limit}
      <button class="btn ghost sm more press" onclick={() => (limit += PAGE)}>Show {Math.min(PAGE, all.length - limit)} more</button>
    {/if}
  {:else}
    <div class="card empty"><Icon name="events" size={30} />No {TABS.find((t) => t[0] === tab)?.[1].toLowerCase()} events.</div>
  {/if}
</div>

<style>
  .more {
    margin-top: 14px;
  }
  .tabs {
    margin-bottom: 18px;
  }
  .cnt {
    color: var(--text-3);
    font-size: var(--t-xs);
    margin-left: 2px;
  }
  .chip[aria-pressed='true'] .cnt {
    color: inherit;
    opacity: 0.6;
  }
  .grid {
    display: grid;
    gap: 10px;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
  }
  .ev {
    display: flex;
    gap: 14px;
    padding: 14px;
    color: var(--text);
  }
  .ev.live {
    border-color: var(--success);
  }
  .date {
    width: 50px;
    height: 54px;
    border-radius: 12px;
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex: none;
    line-height: 1.1;
  }
  .m {
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--urgent);
  }
  .d {
    font-size: 21px;
    font-weight: 650;
  }
  .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .t {
    font-weight: 620;
    font-size: var(--t-md);
    line-height: 1.3;
  }
  .sub {
    color: var(--text-2);
    font-size: var(--t-sm);
  }
  .l3 {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    align-items: center;
    margin-top: 6px;
  }
  .meta {
    font-size: var(--t-xs);
  }
  .issue {
    display: flex;
    gap: 6px;
    align-items: center;
    color: var(--warn);
    font-size: var(--t-xs);
    font-weight: 600;
    margin-top: 6px;
  }
</style>
