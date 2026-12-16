<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import { usbPrinter } from '../lib/usb-direct.svelte.ts';
  import type { PrintJob } from '../lib/types.ts';

  const st = $derived(app.stats);
  const pct = $derived(st.total ? Math.round((st.checkedIn / st.total) * 100) : 0);
  const pr = $derived(app.printer);
  // The station reports totals only; per-category figures come from this tablet's attendee cache.
  const byCategory = $derived.by(() => {
    if (Object.keys(st.byCategory).length) return st.byCategory;
    void app.dataVersion;
    const out: Record<string, { total: number; checkedIn: number }> = {};
    for (const a of app.allAttendees()) {
      const c = a.category || 'Other';
      const b = (out[c] ??= { total: 0, checkedIn: 0 });
      b.total++;
      if (a.checkedInAt) b.checkedIn++;
    }
    return out;
  });
  const cats = $derived(Object.entries(byCategory).sort((a, b) => b[1].total - a[1].total));
  let jobs = $state<PrintJob[]>([]);

  onMount(() => {
    void load();
  });

  async function load() {
    try {
      jobs = (await app.station.jobs()).slice(0, 8);
    } catch {
      jobs = app.jobs.slice(0, 8);
    }
  }

  // Loaded list + live SSE updates, newest first.
  const shownJobs = $derived.by(() => {
    const m = new Map(jobs.map((j) => [j.id, j]));
    for (const j of app.jobs) m.set(j.id, j);
    const t = (j: PrintJob) => Date.parse(j.updatedAt ?? j.createdAt ?? '') || 0;
    return [...m.values()].sort((a, b) => t(b) - t(a) || Number(b.id) - Number(a.id)).slice(0, 8);
  });

  async function retry(id: string) {
    try {
      await app.station.retryJob(id);
      app.toast('ok', 'Job re-queued');
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function testPage() {
    if (!pr) return;
    try {
      await app.station.testPrint(pr.id);
      app.toast('ok', 'Test page sent');
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  const stateTone: Record<string, string> = { done: 'ok', failed: 'bad', printing: 'accent', sending: 'accent', rendering: 'accent', queued: '', held: 'warn', canceled: '' };
  const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
  const toner = $derived(pr?.tonerPercent ?? null);
</script>

<div class="pg-head">
  <div>
    <h1>Dashboard</h1>
    <p>{app.settings.eventName}{app.settings.eventDate ? ` · ${app.settings.eventDate}` : ''}</p>
  </div>
  <div class="row-gap">
    <button class="btn" onclick={() => app.refresh(true)}><Icon name="sync" size={18} /> Sync now</button>
    <button class="btn primary" onclick={() => app.home()}><Icon name="user" size={18} /> Attendee mode</button>
  </div>
</div>

<div class="kpis">
  <div class="kpi hero">
    <span class="k">Checked in</span>
    <div class="big"><strong>{st.checkedIn.toLocaleString()}</strong><span>/ {st.total.toLocaleString()}</span></div>
    <div class="meter"><i style="transform:scaleX({pct / 100})"></i></div>
    <span class="k">{pct}% of registered attendees</span>
  </div>
  <div class="kpi">
    <span class="k">Badges printed</span>
    <div class="big"><strong>{st.printed.toLocaleString()}</strong></div>
    <span class="k">{st.prints.toLocaleString()} prints incl. reprints</span>
  </div>
  <div class="kpi">
    <span class="k">Print queue</span>
    <div class="big"><strong>{st.queue}</strong></div>
    <span class="k">{st.queue ? 'jobs waiting' : 'all clear'}</span>
  </div>
  <div class="kpi">
    <span class="k">Saved offline</span>
    <div class="big"><strong>{app.pendingOps}</strong></div>
    <span class="k">{app.conn === 'online' ? 'station online' : 'station unreachable'}</span>
  </div>
</div>

<div class="cols">
  <div class="stack">
    <section class="panel">
      <h2><Icon name="printer" size={18} /> Printer <span class="sub">{app.printPath === 'dialog' ? 'System print dialog' : app.printPath === 'usb-direct' ? 'USB from this tablet' : 'Silent via station'}</span></h2>
      {#if app.printPath === 'usb-direct'}
        <div class="prow">
          <div>
            <div class="pname">{usbPrinter.model ?? 'Pantum BP2310'}</div>
            <div class="k">USB-DIRECT · Orbit Pantum driver · 600 dpi</div>
          </div>
          <span class="chip {usbPrinter.connected ? 'ok' : 'bad'}">{usbPrinter.busy ? 'Printing' : usbPrinter.connected ? 'Connected' : 'Not connected'}</span>
        </div>
        <p class="k prof">Toner level isn’t reported over a one-way USB stream — check the printer’s LED.</p>
        {#if app.activeProfile()}<p class="k prof">Media profile: <strong>{app.activeProfile()!.name}</strong></p>{/if}
        <div class="row-gap" style="margin-top:12px">
          <button class="btn sm" onclick={() => app.go({ name: 'staff', tab: 'printer' })}>Printer setup <Icon name="chevron" size={16} /></button>
        </div>
      {:else if pr}
        <div class="prow">
          <div>
            <div class="pname">{pr.name}</div>
            <div class="k">{pr.backend.toUpperCase()} · {pr.queue ?? pr.uri ?? ''}</div>
          </div>
          <span class="chip {pr.state === 'idle' ? 'ok' : pr.state === 'processing' ? 'accent' : 'bad'}">{pr.summary || pr.state}</span>
        </div>
        {#if toner !== null}
          <div class="toner">
            <span class="k"><Icon name="toner" size={14} /> Toner</span>
            <div class="meter" role="meter" aria-valuenow={toner} aria-valuemin="0" aria-valuemax="100" aria-label="Toner level"><i class:low={toner < 15} style="transform:scaleX({toner / 100})"></i></div>
            <strong>{toner}%</strong>
          </div>
        {/if}
        {#if app.activeProfile()}
          <p class="k prof">Media profile: <strong>{app.activeProfile()!.name}</strong></p>
        {/if}
        <div class="row-gap" style="margin-top:12px">
          <button class="btn sm" onclick={testPage}><Icon name="file" size={16} /> Test page</button>
          <button class="btn sm" onclick={() => app.go({ name: 'staff', tab: 'printer' })}>Printer setup <Icon name="chevron" size={16} /></button>
        </div>
      {:else}
        <p class="muted">No printer configured.</p>
        <button class="btn sm" style="margin-top:10px" onclick={() => app.go({ name: 'staff', tab: 'printer' })}>Set up printer</button>
      {/if}
    </section>

    <section class="panel">
      <h2><Icon name="users" size={18} /> By category</h2>
      <ul class="cats">
        {#each cats as [name, c]}
          <li>
            <span class="cn">{name}</span>
            <div class="meter"><i style="transform:scaleX({c.total ? c.checkedIn / c.total : 0})"></i></div>
            <span class="cv">{c.checkedIn}<small>/{c.total}</small></span>
          </li>
        {:else}
          <li class="k">No attendees yet — import a CSV.</li>
        {/each}
      </ul>
    </section>
  </div>

  <div class="stack">
    <section class="panel">
      <h2><Icon name="layers" size={18} /> Recent print jobs</h2>
      {#if shownJobs.length}
        <table class="tbl">
          <tbody>
            {#each shownJobs as j (j.id)}
              <tr>
                <td class="k when">{fmt(j.updatedAt ?? j.createdAt)}</td>
                <td class="jn">{j.attendeeName ?? j.attendeeId ?? '—'}{#if j.error}<div class="err">{j.error}</div>{/if}</td>
                <td><span class="chip {stateTone[j.state] ?? ''}">{j.state}</span></td>
                <td class="act">{#if j.state === 'failed'}<button class="btn sm" onclick={() => retry(j.id)}>Retry</button>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p class="k">No jobs yet.</p>
      {/if}
    </section>

    <section class="panel">
      <h2><Icon name="alert" size={18} /> Last errors</h2>
      {#if st.recentErrors.length}
        <ul class="errs">
          {#each st.recentErrors as e}
            <li><span class="k">{fmt(e.at)}</span> {e.message}</li>
          {/each}
        </ul>
      {:else}
        <p class="k">No errors. </p>
      {/if}
    </section>
  </div>
</div>

<style>
  .kpis {
    display: grid;
    grid-template-columns: 1.6fr repeat(3, 1fr);
    gap: 12px;
    margin-bottom: 14px;
  }
  .kpi {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 18px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .kpi.hero {
    background: var(--ink);
    color: var(--bg);
    border-color: var(--ink);
  }
  .kpi.hero .k {
    color: inherit;
    opacity: 0.7;
  }
  .kpi.hero .meter {
    background: rgba(127, 127, 127, 0.35);
  }
  .big {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }
  .big strong {
    font-size: 34px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.1;
  }
  .big span {
    font-size: 16px;
    opacity: 0.6;
    font-weight: 600;
  }
  .prow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .pname {
    font-weight: 700;
    font-size: 16px;
  }
  .toner {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 12px;
    margin-top: 14px;
  }
  .toner .k {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .toner i.low {
    background: var(--bad);
  }
  .prof {
    margin-top: 10px;
  }
  .cats {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .cats li {
    display: grid;
    grid-template-columns: 90px 1fr 64px;
    align-items: center;
    gap: 12px;
    font-size: 14px;
  }
  .cn {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cv {
    text-align: right;
    font-weight: 700;
  }
  .cv small {
    color: var(--ink-3);
    font-weight: 500;
  }
  .jn {
    font-weight: 600;
    width: 100%;
  }
  .when {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .err {
    font-size: 12.5px;
    color: var(--bad);
    font-weight: 500;
  }
  .act {
    text-align: right;
  }
  .errs {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 14px;
  }
  @media (orientation: portrait) {
    .kpis {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .kpi.hero {
      grid-column: 1 / -1;
    }
  }
</style>
