<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { todayTimeline, upcomingEvents, needsYou, dayOfFocus, runAt } from '../lib/derive.ts';
  import { fmtTime, fmtLongDate, greeting, fmtWeekday, fmtDayNum, dayKey, relative } from '../lib/time.ts';
  import { toggleReminder } from '../lib/actions.ts';
  import Icon from '../components/Icon.svelte';
  import SessionCard from '../components/SessionCard.svelte';
  import ConnPill from '../components/ConnPill.svelte';

  const now = $derived(new Date(store.now));
  const name = $derived(store.me?.user.name?.split(' ')[0] ?? '');
  const needs = $derived(needsYou({ approvals: store.approvals, inbox: store.inbox, reminders: store.reminders }, now));
  const timeline = $derived(todayTimeline({ events: store.events, runsheet: store.runsheet, reminders: store.reminders }, now));
  const nowIdx = $derived(timeline.findIndex((t) => Date.parse(t.at) > store.now));
  // Glanceable: fold all but the most recent past item behind a "N earlier" toggle.
  let showEarlier = $state(false);
  const pastCount = $derived(nowIdx === -1 ? timeline.length : nowIdx);
  const hiddenCount = $derived(showEarlier ? 0 : Math.max(0, pastCount - 1));
  const week = $derived(upcomingEvents(store.events, now, 7).filter((e) => e.status !== 'live').slice(0, 8));
  const liveEvent = $derived(store.events.find((e) => e.status === 'live'));
  const liveFocus = $derived(liveEvent ? dayOfFocus(store.runsheet.filter((r) => r.eventId === liveEvent.id), store.now) : null);
  const sessions = $derived(store.sessions.filter((s) => s.state !== 'done' && s.state !== 'stopped').slice(0, 6));

  const tiles = $derived([
    { key: 'approvals', n: needs.approvals, label: needs.approvals === 1 ? 'approval' : 'approvals', icon: 'approvals' as const, href: '/approvals', tone: 'warn' },
    { key: 'urgent', n: needs.urgent, label: 'urgent', icon: 'inbox' as const, href: '/inbox?f=urgent', tone: 'urgent' },
    { key: 'due', n: needs.due, label: 'due soon', icon: 'bell' as const, href: '/reminders', tone: 'accent' },
  ]);
  const allClear = $derived(needs.approvals + needs.urgent + needs.due === 0);
</script>

<div class="screen now">
  <header class="hero">
    <div class="hl">
      <p class="greet">{greeting(now)}{name ? `, ${name}` : ''}</p>
      <h1 class="clock num">{fmtTime(now)}</h1>
      <p class="date">{fmtLongDate(now)}</p>
    </div>
    <div class="hr">
      {#if store.mockAI && !store.demo}<span class="pill accent">Demo AI</span>{/if}
      <ConnPill />
    </div>
  </header>

  <section class="needs" aria-label="Needs you">
    {#if allClear && store.hydrated}
      <div class="clear card"><Icon name="check" size={18} /> Nothing needs you right now.</div>
    {:else}
      {#each tiles as t (t.key)}
        <a class="tile press {t.n ? t.tone : 'zero'}" href={'#' + t.href}>
          <span class="tn num">{t.n}</span>
          <span class="tlab"><Icon name={t.icon} size={15} />{t.label}</span>
        </a>
      {/each}
    {/if}
  </section>

  {#if liveEvent}
    <section class="liveev card" aria-label="Live event">
      <div class="le-top">
        <span class="pill success"><span class="dot live pulse"></span>Live</span>
        <a class="le-title clamp-1 press" href={'#/events/' + liveEvent.id}>{liveEvent.title}</a>
      </div>
      <div class="le-grid">
        <div>
          <span class="k">Now</span>
          <span class="v clamp-2">{liveFocus?.current?.title ?? '—'}</span>
        </div>
        <div>
          <span class="k">Next{liveFocus?.next ? ` · ${relative(runAt(liveFocus.next), store.now)}` : ''}</span>
          <span class="v clamp-2">{liveFocus?.next?.title ?? 'Nothing scheduled'}</span>
        </div>
      </div>
      {#if liveEvent.issues.length}
        <p class="le-issue"><Icon name="alert" size={15} />{liveEvent.issues[0]}</p>
      {/if}
      <button class="btn primary block" onclick={() => router.go(`/events/${liveEvent.id}/live`)}>
        <Icon name="play" size={16} />Day-of mode
      </button>
    </section>
  {/if}

  <div class="cols">
    <section aria-label="Today">
      <div class="section-head">
        <h2>Today</h2>
        <span class="faint cnt">{timeline.filter((t) => !t.done).length} open</span>
      </div>
      {#if timeline.length}
        <ol class="tl card">
          {#if pastCount > 1}
            <li class="earlier">
              <button class="eb press" onclick={() => (showEarlier = !showEarlier)} aria-expanded={showEarlier}>
                {showEarlier ? 'Hide earlier' : `${hiddenCount} earlier today`}
                <span class="chev" class:up={showEarlier}><Icon name="down" size={14} /></span>
              </button>
            </li>
          {/if}
          {#each timeline.slice(hiddenCount) as item, j (item.key)}
            {@const i = j + hiddenCount}
            {#if i === nowIdx}
              <li class="nowline" aria-label="Now"><span class="nl-dot"></span><span class="nl-t num">{fmtTime(now)}</span></li>
            {/if}
            <li class="ti {item.kind}" class:done={item.done} class:past={nowIdx !== -1 ? i < nowIdx : true}>
              <span class="tt num">{fmtTime(item.at)}</span>
              <span class="mk" aria-hidden="true"></span>
              <a class="tb press" href={'#' + item.href}>
                <span class="tti clamp-1">{#if item.live}<span class="dot live pulse"></span>{/if}{item.title}</span>
                {#if item.sub || item.delayedMin}
                  <span class="tsub clamp-1">
                    {#if item.delayedMin}<span class="late">+{item.delayedMin} min</span>{/if}{item.sub ?? ''}
                  </span>
                {/if}
              </a>
              {#if item.kind === 'reminder'}
                {@const r = store.db.reminders[item.id]}
                <button class="chk press" class:on={item.done} aria-label={item.done ? 'Mark not done' : 'Mark done'} aria-pressed={item.done} onclick={() => r && toggleReminder(r)}>
                  {#if item.done}<Icon name="check" size={14} stroke={2.6} />{/if}
                </button>
              {:else}
                <span class="kindtag">{item.kind === 'event' ? 'Event' : 'Run-sheet'}</span>
              {/if}
            </li>
          {/each}
          {#if nowIdx === -1 && timeline.length}
            <li class="nowline end"><span class="nl-dot"></span><span class="nl-t num">{fmtTime(now)}</span></li>
          {/if}
        </ol>
      {:else if store.hydrated}
        <div class="card empty"><Icon name="events" size={28} />A clear day. Ask Orbit to plan something.</div>
      {:else}
        <!-- Same footprint as a short timeline, so the first snapshot does not shift the page. -->
        <div class="card skel tl-skel" aria-busy="true" aria-label="Loading today"><span></span><span></span><span></span><span></span></div>
      {/if}
    </section>

    <div class="side">
      {#if sessions.length}
        <section class="sess-sec" aria-label="Agents">
          <div class="section-head">
            <h2>Agents</h2>
            <a href="#/sessions">All</a>
          </div>
          <div class="sess">
            {#each sessions as s (s.id)}
              <SessionCard session={s} />
            {/each}
          </div>
        </section>
      {/if}

      <section aria-label="Next 7 days">
        <div class="section-head">
          <h2>Next 7 days</h2>
          <a href="#/events">All events</a>
        </div>
        {#if week.length}
          <div class="card list">
            {#each week as e (e.id)}
              <a class="row wk" href={'#/events/' + e.id}>
                <span class="dbox" class:today={dayKey(e.startsAt) === dayKey(now)}>
                  <span class="dw">{fmtWeekday(e.startsAt)}</span>
                  <span class="dn num">{fmtDayNum(e.startsAt)}</span>
                </span>
                <span class="grow">
                  <span class="title clamp-1">{e.title}</span>
                  <span class="sub clamp-1">{fmtTime(e.startsAt)}{e.venue ? ` · ${e.venue}` : ''}</span>
                </span>
                {#if e.issues.length}
                  <span class="pill warn" title={e.issues.join('\n')}><Icon name="alert" size={12} stroke={2.2} />{e.issues.length}</span>
                {/if}
              </a>
            {/each}
          </div>
        {:else if store.hydrated}
          <div class="card empty">No events in the next week.</div>
        {:else}
          <div class="card skel wk-skel" aria-busy="true" aria-label="Loading events"><span></span><span></span><span></span><span></span></div>
        {/if}
      </section>
    </div>
  </div>
</div>

<style>
  .now {
    display: flex;
    flex-direction: column;
    gap: var(--s6);
  }
  .hero {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s4);
  }
  .greet {
    color: var(--text-2);
    font-weight: 550;
    font-size: var(--t-base);
  }
  .clock {
    font-size: var(--t-3xl);
    font-weight: 300;
    letter-spacing: -0.04em;
    line-height: 1.05;
    margin: 2px 0 2px -2px;
  }
  .date {
    color: var(--text-3);
    font-size: var(--t-sm);
    font-weight: 550;
  }
  .hr {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    padding-top: 4px;
    /* fits "Reconnecting": the pill's text changes must not re-flow the hero */
    flex: none;
    min-width: 128px;
    min-height: 30px;
  }
  .skel {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 18px 16px;
  }
  .skel span {
    display: block;
    height: 16px;
    border-radius: 8px;
    background: var(--surface-3);
    opacity: 0.6;
  }
  .skel span:nth-child(2n) {
    width: 72%;
  }
  .tl-skel {
    min-height: 236px;
  }
  .wk-skel {
    min-height: 264px;
  }

  .needs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px 14px 12px;
    border-radius: var(--r);
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text);
    min-height: 78px;
    position: relative;
    overflow: hidden;
  }
  .tile::before {
    content: '';
    position: absolute;
    left: 0;
    top: 14px;
    bottom: 14px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--tone);
  }
  .tile.warn {
    --tone: var(--warn);
  }
  .tile.urgent {
    --tone: var(--urgent);
  }
  .tile.accent {
    --tone: var(--accent);
  }
  .tile.zero {
    --tone: transparent;
  }
  .tile.zero .tn {
    color: var(--text-3);
  }
  .tn {
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.1;
  }
  .tlab {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--t-xs);
    color: var(--text-2);
    font-weight: 550;
  }
  .tile.zero .tlab {
    color: var(--text-3);
  }
  .clear {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px;
    color: var(--success);
    font-weight: 600;
    font-size: var(--t-sm);
  }

  .liveev {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    border-color: color-mix(in srgb, var(--success) 35%, var(--line));
    background: linear-gradient(180deg, var(--success-soft), transparent 70%), var(--surface);
  }
  .le-top {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .le-title {
    font-weight: 650;
    color: var(--text);
    flex: 1;
    min-width: 0;
    /* 44 px tall hit area, same visual */
    padding-block: 11px;
    margin-block: -11px;
  }
  .le-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .le-grid div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .k {
    font-size: var(--t-2xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
    font-weight: 650;
  }
  .v {
    font-size: var(--t-md);
    font-weight: 600;
    line-height: 1.3;
  }
  .le-issue {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--warn);
    font-size: var(--t-sm);
    font-weight: 550;
  }

  .cols {
    display: flex;
    flex-direction: column;
    gap: var(--s6);
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--s6);
    min-width: 0;
  }
  .cnt {
    font-size: var(--t-xs);
  }

  .tl {
    list-style: none;
    margin: 0;
    padding: 6px 0;
  }
  .ti {
    display: grid;
    grid-template-columns: 64px 14px 1fr auto;
    align-items: center;
    gap: 0 10px;
    min-height: 54px;
    padding: 4px 14px 4px 12px;
    position: relative;
  }
  .tt {
    white-space: nowrap;
    font-size: var(--t-xs);
    color: var(--text-2);
    font-weight: 600;
    text-align: right;
  }
  .mk {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 2px solid var(--text-3);
    justify-self: center;
    position: relative;
    z-index: 1;
    background: var(--surface);
  }
  .ti::before {
    content: '';
    position: absolute;
    left: calc(12px + 64px + 10px + 6px);
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--line);
  }
  .ti.event .mk {
    border-color: var(--accent);
    background: var(--accent);
  }
  .ti.reminder .mk {
    border-color: var(--warn);
  }
  .ti.run .mk {
    border-color: var(--text-2);
  }
  .tb {
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    min-height: 44px;
    color: var(--text);
    padding: 6px 0;
  }
  .tti {
    font-weight: 560;
    font-size: var(--t-base);
  }
  .tti .dot {
    display: inline-block;
    margin-right: 6px;
    vertical-align: 1px;
  }
  .earlier {
    padding: 0 14px 0 calc(12px + 64px + 10px + 14px + 10px);
  }
  .eb {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    font-size: var(--t-xs);
    font-weight: 600;
    color: var(--text-3);
  }
  .chev {
    display: inline-flex;
    transition: transform var(--fast) var(--ease);
  }
  .chev.up {
    transform: rotate(180deg);
  }
  .tsub {
    font-size: var(--t-xs);
    color: var(--text-3);
  }
  .late {
    color: var(--warn);
    font-weight: 650;
    margin-right: 6px;
  }
  .ti.past .tb,
  .ti.past .tt {
    opacity: 0.55;
  }
  .ti.done .tti {
    text-decoration: line-through;
    text-decoration-color: var(--text-3);
    color: var(--text-2);
  }
  .kindtag {
    font-size: var(--t-2xs);
    color: var(--text-3);
    font-weight: 600;
  }
  .chk {
    width: 26px;
    height: 26px;
    border-radius: 8px;
    border: 2px solid var(--line-2);
    display: grid;
    place-items: center;
    color: var(--accent-ink);
    position: relative;
  }
  .chk::after {
    content: '';
    position: absolute;
    inset: -10px;
  }
  .chk.on {
    background: var(--accent);
    border-color: var(--accent);
  }
  .nowline {
    display: grid;
    grid-template-columns: 64px 14px 1fr;
    gap: 0 10px;
    align-items: center;
    padding: 0 14px 0 12px;
    height: 18px;
    position: relative;
  }
  .nowline::after {
    content: '';
    position: absolute;
    left: calc(12px + 64px + 10px + 7px);
    right: 14px;
    top: 50%;
    height: 2px;
    background: var(--urgent);
    opacity: 0.8;
  }
  .nl-dot {
    grid-column: 2;
    justify-self: center;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--urgent);
    position: relative;
    z-index: 1;
  }
  .nl-t {
    grid-column: 1;
    grid-row: 1;
    font-size: var(--t-2xs);
    color: var(--urgent);
    font-weight: 700;
    text-align: right;
  }

  .sess {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(260px, 82%);
    gap: 10px;
    overflow-x: auto;
    scrollbar-width: none;
    scroll-snap-type: x mandatory;
    scroll-padding: 0 var(--s4);
    margin: 0 calc(-1 * var(--s4));
    padding: 0 var(--s4);
  }
  .sess > :global(*) {
    scroll-snap-align: start;
  }
  .sess::-webkit-scrollbar {
    display: none;
  }

  .wk {
    gap: 14px;
  }
  .dbox {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex: none;
    line-height: 1.05;
  }
  .dbox.today {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .dw {
    font-size: 10px;
    text-transform: uppercase;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: var(--text-3);
  }
  .dbox.today .dw {
    color: var(--accent);
  }
  .dn {
    font-size: var(--t-md);
    font-weight: 650;
  }
  .grow {
    display: flex;
    flex-direction: column;
  }

  @media (max-width: 599px) {
    .ti,
    .nowline {
      grid-template-columns: 58px 14px 1fr auto;
      gap: 0 8px;
      padding-left: 8px;
    }
    .ti::before,
    .nowline::after {
      left: calc(8px + 58px + 8px + 6px);
    }
    .earlier {
      padding-left: calc(8px + 58px + 8px + 14px + 8px);
    }
    .tt {
      font-size: 11.5px;
    }
    .kindtag {
      display: none;
    }
  }
  @media (min-width: 600px) {
    .clock {
      font-size: 64px;
    }
    .sess {
      grid-auto-columns: minmax(260px, 46%);
      margin: 0;
      padding: 0;
    }
    .tn {
      font-size: 32px;
    }
    .tile {
      padding: 14px 18px;
      min-height: 88px;
    }
  }
  /* The Live column (from 1100 px) shows the connection pill and agents. */
  @media (min-width: 1100px) {
    .hr {
      display: none;
    }
    .sess-sec {
      display: none;
    }
  }
  @media (min-width: 1280px) {
    .cols {
      display: grid;
      grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
      align-items: start;
    }
  }
</style>
