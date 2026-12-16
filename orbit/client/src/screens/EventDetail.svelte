<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { money, runAt } from '../lib/derive.ts';
  import { fmtLongDate, fmtTime, dayKey } from '../lib/time.ts';
  import { patchRun } from '../lib/actions.ts';
  import Icon from '../components/Icon.svelte';
  import BackHead from '../components/BackHead.svelte';

  let { id }: { id: string } = $props();
  const ev = $derived(store.db.events[id]);
  const vendors = $derived(ev ? ev.vendorIds.map((v) => store.db.vendors[v]).filter(Boolean) : []);
  const run = $derived(store.runsheet.filter((r) => r.eventId === id).sort((a, b) => runAt(a) - runAt(b)));
  const isToday = $derived(ev ? ev.status === 'live' || dayKey(ev.startsAt) === dayKey(store.now) : false);
  const msgs = $derived(store.inbox.filter((m) => m.eventId === id).slice(0, 5));
  const STATUS_TONE: Record<string, string> = { live: 'success', wrap: 'success', confirmed: 'accent', planning: '', lead: 'warn', done: '', cancelled: 'urgent' };

  const wa = (phone?: string) => (phone ? 'https://wa.me/' + phone.replace(/[^\d]/g, '') : undefined);

  function ask(text: string) {
    void store.command(text).then((tmp) => router.go('/commands/' + tmp));
  }
</script>

{#if !ev}
  <div class="screen">
    <BackHead title="Event" fallback="/events" />
    <div class="empty">This event doesn’t exist anymore.</div>
  </div>
{:else}
  <div class="screen ed">
    <BackHead title={ev.title} sub={ev.client} fallback="/events" />

    <div class="top">
      <span class="pill {STATUS_TONE[ev.status]}">{#if ev.status === 'live'}<span class="dot live pulse"></span>{/if}{ev.status}</span>
      {#if isToday}
        <button class="btn primary" onclick={() => router.go(`/events/${ev.id}/live`)}><Icon name="play" size={16} />Day-of mode</button>
      {/if}
      <button class="btn" onclick={() => ask(`What’s the status of ${ev.title}? Anything blocked?`)}><Icon name="spark" size={16} />Ask Orbit</button>
    </div>

    <div class="facts card">
      <div class="f"><Icon name="clock" size={18} /><span><b>{fmtLongDate(ev.startsAt)}</b><br /><span class="muted num">{fmtTime(ev.startsAt)}{ev.endsAt ? ` – ${fmtTime(ev.endsAt)}` : ''}</span></span></div>
      {#if ev.venue}
        <a class="f" href={'https://maps.google.com/?q=' + encodeURIComponent(ev.venue)} target="_blank" rel="noopener noreferrer"><Icon name="pin" size={18} /><span><b>{ev.venue}</b><br /><span class="muted">Open in Maps</span></span></a>
      {/if}
      <div class="f"><Icon name="user" size={18} /><span><b>{ev.client}</b><br /><span class="muted">Client</span></span></div>
      <div class="f"><Icon name="wallet" size={18} /><span><b class="num">{money(ev.budget, ev.currency)}</b><br /><span class="muted">Budget</span></span></div>
    </div>

    {#if ev.issues.length}
      <section>
        <div class="section-head"><h2>Open issues</h2></div>
        <ul class="issues">
          {#each ev.issues as issue, i (i)}
            <li>
              <Icon name="alert" size={16} />
              <span class="grow">{issue}</span>
              <button class="btn sm ghost" onclick={() => ask(`Help me resolve this for ${ev.title}: ${issue}`)}>Resolve</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if ev.notes}
      <section>
        <div class="section-head"><h2>Notes</h2></div>
        <p class="notes card">{ev.notes}</p>
      </section>
    {/if}

    <div class="two">
      <section>
        <div class="section-head"><h2>Run-sheet</h2><span class="faint cnt">{run.filter((r) => r.done).length}/{run.length} done</span></div>
        {#if run.length}
          <ol class="card list rs">
            {#each run as r (r.id)}
              <li class="row rsi" class:done={r.done}>
                <span class="tm num">{fmtTime(runAt(r))}{#if r.delayedMin}<span class="late">+{r.delayedMin}</span>{/if}</span>
                <span class="grow">
                  <span class="title clamp-2">{r.title}</span>
                  {#if r.owner}<span class="sub clamp-1">{r.owner}</span>{/if}
                </span>
                <button class="chk press" class:on={r.done} aria-pressed={r.done} aria-label={r.done ? 'Mark not done' : 'Mark done'} onclick={() => patchRun(r, { done: !r.done })}>
                  {#if r.done}<Icon name="check" size={14} stroke={2.6} />{/if}
                </button>
              </li>
            {/each}
          </ol>
        {:else}
          <div class="card empty">No run-sheet yet. <button class="btn sm" onclick={() => ask(`Draft a run-sheet for ${ev.title}`)}>Draft one with Orbit</button></div>
        {/if}
      </section>

      <section>
        <div class="section-head"><h2>Vendors</h2><span class="faint cnt">{vendors.length}</span></div>
        {#if vendors.length}
          <div class="card list">
            {#each vendors as v (v.id)}
              <div class="row vd">
                <span class="grow">
                  <span class="title clamp-1">{v.name}</span>
                  <span class="sub clamp-1">{v.category}{v.rating ? ` · ${'★'.repeat(v.rating)}` : ''}{v.notes ? ` · ${v.notes}` : ''}</span>
                </span>
                {#if v.phone}
                  <a class="btn icon-only" href={'tel:' + v.phone} aria-label={'Call ' + v.name}><Icon name="phone" size={18} /></a>
                  <a class="btn icon-only wa" href={wa(v.phone)} target="_blank" rel="noopener noreferrer" aria-label={'WhatsApp ' + v.name}><Icon name="whatsapp" size={18} /></a>
                {:else if v.email}
                  <a class="btn icon-only" href={'mailto:' + v.email} aria-label={'Email ' + v.name}><Icon name="mail" size={18} /></a>
                {/if}
              </div>
            {/each}
          </div>
        {:else}
          <div class="card empty">No vendors attached.</div>
        {/if}

        {#if msgs.length}
          <div class="section-head msgs-h"><h2>Recent messages</h2></div>
          <div class="card list">
            {#each msgs as m (m.id)}
              <a class="row" href={'#/inbox/' + encodeURIComponent(m.threadKey)}>
                <span class="grow"><span class="title clamp-1">{m.from}</span><span class="sub clamp-1">{m.body}</span></span>
                <Icon name="chevron" size={16} />
              </a>
            {/each}
          </div>
        {/if}
      </section>
    </div>
  </div>
{/if}

<style>
  .ed {
    display: flex;
    flex-direction: column;
    gap: var(--s6);
  }
  .ed :global(.screen-head) {
    margin-bottom: 0;
  }
  .top {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .top .pill {
    margin-right: auto;
  }
  .facts {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0;
  }
  .f {
    display: flex;
    gap: 12px;
    padding: 14px 16px;
    color: var(--text);
    font-size: var(--t-sm);
    line-height: 1.4;
    border-bottom: 1px solid var(--line);
  }
  .f:nth-child(odd) {
    border-right: 1px solid var(--line);
  }
  .f:nth-last-child(-n + 2) {
    border-bottom: 0;
  }
  .f :global(svg) {
    color: var(--text-3);
    margin-top: 2px;
  }
  .f b {
    font-weight: 600;
  }
  .issues {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .issues li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 6px 6px 14px;
    border-radius: var(--r-sm);
    background: var(--warn-soft);
    color: var(--warn);
    font-weight: 560;
    font-size: var(--t-sm);
  }
  .issues .grow {
    flex: 1;
    color: var(--text);
  }
  .issues .btn {
    color: var(--warn);
  }
  .notes {
    padding: 14px 16px;
    white-space: pre-wrap;
    color: var(--text-2);
  }
  .cnt {
    font-size: var(--t-xs);
  }
  .two {
    display: flex;
    flex-direction: column;
    gap: var(--s6);
  }
  .rs {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .rsi .tm {
    width: 74px;
    flex: none;
    font-size: var(--t-sm);
    font-weight: 600;
    color: var(--text-2);
  }
  .late {
    color: var(--warn);
    font-size: var(--t-2xs);
    margin-left: 4px;
  }
  .rsi.done .title {
    text-decoration: line-through;
    color: var(--text-3);
  }
  .grow {
    display: flex;
    flex-direction: column;
  }
  .chk {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    border: 2px solid var(--line-2);
    display: grid;
    place-items: center;
    color: var(--accent-ink);
    flex: none;
    position: relative;
  }
  .chk::after {
    content: '';
    position: absolute;
    inset: -9px;
  }
  .chk.on {
    background: var(--success);
    border-color: var(--success);
  }
  .vd {
    gap: 8px;
  }
  .wa {
    color: var(--success);
  }
  .msgs-h {
    margin-top: var(--s6);
  }
  @media (max-width: 420px) {
    .facts {
      grid-template-columns: 1fr;
    }
    .f:nth-child(odd) {
      border-right: 0;
    }
    .f:nth-last-child(2) {
      border-bottom: 1px solid var(--line);
    }
  }
  @media (min-width: 1240px) {
    .two {
      display: grid;
      grid-template-columns: 1fr 1fr;
      align-items: start;
    }
    .facts {
      grid-template-columns: repeat(4, 1fr);
    }
    .f {
      border-bottom: 0 !important;
      border-right: 1px solid var(--line);
    }
    .f:last-child {
      border-right: 0;
    }
  }
</style>
