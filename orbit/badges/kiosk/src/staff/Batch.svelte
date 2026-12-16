<script lang="ts">
  import { onDestroy } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import { BatchRunner, type BatchProgress } from '../lib/batch.ts';
  import { StationError } from '../lib/station.ts';
  import { getBuiltinTemplate, badgesPerSheet } from '../../../core/src/templates.ts';
  import { BUILTIN_IDS } from '../lib/design.ts';

  let cats = $state<string[]>([]);
  let only = $state<'notPrinted' | 'all'>('notPrinted');
  let template = $state('a4-4up');
  let runner: BatchRunner | null = null;
  let prog = $state<BatchProgress | null>(null);

  const allCats = $derived(app.eventCategories());

  const selection = $derived.by(() => {
    void app.dataVersion;
    let list = app.allAttendees().filter((a) => !a.pending);
    if (cats.length) {
      const want = new Set(cats.map((c) => c.toLowerCase()));
      list = list.filter((a) => want.has((a.category ?? '').toLowerCase()));
    }
    if (only === 'notPrinted') list = list.filter((a) => a.printedCount === 0);
    return list.sort((a, b) => (a.last + a.first).localeCompare(b.last + b.first));
  });
  const per = $derived(badgesPerSheet(getBuiltinTemplate(template)!));
  const sheets = $derived(Math.ceil(selection.length / per));

  function sheetsOf(list: Array<{ id: string; first: string; last: string }>, n: number) {
    const out: Array<{ id: string; label: string; ids: string[] }> = [];
    for (let i = 0; i < list.length; i += n) {
      const chunk = list.slice(i, i + n);
      out.push({ id: `sheet-${out.length + 1}`, ids: chunk.map((a) => a.id), label: `Sheet ${out.length + 1}: ${chunk.map((a) => `${a.first} ${a.last}`).join(', ')}` });
    }
    return out;
  }

  function toggle(c: string) {
    cats = cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c];
  }

  function start() {
    if (!selection.length) return;
    // One item per SHEET: the station lays `per` badges onto each sheet (A4 4-up → 4), so synthetic
    // sheets are never wasted, and Pause stops between sheets (handy with the manual feed slot).
    const items = sheetsOf(selection, per);
    runner = new BatchRunner(items, {
      send: (it) => app.station.printBatch({ attendeeIds: it.ids ?? [it.id], template, profileId: app.settings.defaultProfileId ?? undefined }),
      isTransient: (e) => e instanceof StationError && (e.offline || e.status >= 500),
      retries: 3,
      concurrency: 2,
      onProgress: (p) => (prog = p),
    });
    void runner.start().then((p) => {
      if (p.status === 'done') app.toast(p.failed ? 'warn' : 'ok', `Batch finished: ${p.sent} sent${p.failed ? `, ${p.failed} failed` : ''}`);
    });
  }

  onDestroy(() => {
    // Leaving the page doesn't stop the batch silently: pause it so staff can come back.
    runner?.pause();
  });

  const pct = $derived(prog && prog.total ? (prog.sent + prog.failed) / prog.total : 0);
  const TEMPLATE_NAMES: Record<string, string> = { 'a6-portrait': 'A6 single', 'a4-fold': 'A4 fold', 'a4-4up': 'A4 4-up', 'insert-4x3': '4×3 inserts' };
</script>

<div class="pg-head">
  <div>
    <h1>Batch print</h1>
    <p>Pre-print badges before doors open. Feed synthetic sheets one at a time through the manual slot.</p>
  </div>
</div>

<div class="cols">
  <section class="panel">
    <h2><Icon name="filter" size={18} /> Who</h2>
    <div class="label">Categories <span class="k">(none selected = everyone)</span></div>
    <div class="chips">
      {#each allCats as c}
        <button class="pick" aria-pressed={cats.includes(c)} onclick={() => toggle(c)}>{c}</button>
      {/each}
    </div>
    <div class="label" style="margin-top:14px">Include</div>
    <div class="seg">
      <button aria-pressed={only === 'notPrinted'} onclick={() => (only = 'notPrinted')}>Not yet printed</button>
      <button aria-pressed={only === 'all'} onclick={() => (only = 'all')}>Everyone</button>
    </div>
    <div class="label" style="margin-top:14px">Template</div>
    <div class="seg">
      {#each BUILTIN_IDS as id}
        <button aria-pressed={template === id} onclick={() => (template = id)}>{TEMPLATE_NAMES[id]}</button>
      {/each}
    </div>
  </section>

  <section class="panel sum">
    <h2><Icon name="layers" size={18} /> Run</h2>
    <div class="big"><strong>{selection.length.toLocaleString()}</strong> badges</div>
    <p class="k">{sheets.toLocaleString()} {sheets === 1 ? 'sheet' : 'sheets'} · {per} per sheet · profile {app.activeProfile()?.name ?? 'default'}</p>

    {#if prog}
      <div class="meter big-meter"><i style="transform:scaleX({pct})"></i></div>
      <p class="pl">
        <strong>{prog.sent}</strong> of {prog.total} sheet{prog.total === 1 ? "" : "s"} sent{#if prog.failed}, <span class="bad">{prog.failed} failed</span>{/if}
        {#if prog.status === 'running' && prog.current}<span class="k"> · {prog.current}</span>{/if}
        {#if prog.status === 'paused'}<span class="chip warn">Paused</span>{/if}
        {#if prog.status === 'done'}<span class="chip ok">Done</span>{/if}
        {#if prog.status === 'canceled'}<span class="chip">Canceled</span>{/if}
      </p>
    {/if}

    <div class="row-gap" style="margin-top:14px">
      {#if !prog || prog.status === 'done' || prog.status === 'canceled'}
        <button class="btn primary lg" disabled={!selection.length || app.conn !== 'online' || app.printPath === 'dialog'} onclick={start}><Icon name="play" size={18} /> Print {selection.length.toLocaleString()}</button>
      {:else if prog.status === 'running'}
        <button class="btn lg" onclick={() => runner?.pause()}><Icon name="pause" size={18} /> Pause</button>
        <button class="btn lg ghost danger" onclick={() => runner?.cancel()}>Cancel</button>
      {:else if prog.status === 'paused'}
        <button class="btn primary lg" onclick={() => runner?.resume()}><Icon name="play" size={18} /> Resume</button>
        <button class="btn lg ghost danger" onclick={() => runner?.cancel()}>Cancel</button>
      {/if}
    </div>
    {#if app.printPath === 'dialog'}<p class="k" style="margin-top:8px">Batch printing needs the station print path.</p>{/if}
    {#if app.conn !== 'online'}<p class="k" style="margin-top:8px">Station offline — batch printing is unavailable.</p>{/if}
    {#if prog?.errors.length}
      <ul class="errs">
        {#each prog.errors.slice(-5) as e}<li><strong>{e.label}</strong> — {e.error}</li>{/each}
      </ul>
    {/if}
  </section>
</div>

<div class="callout info" style="margin-top:14px">
  <Icon name="info" size={20} />
  <div>Tip: run one sheet first and check alignment. If the crop marks are off, use <strong>Printer → Calibration</strong> to nudge the media profile.</div>
</div>

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 6px;
  }
  .pick {
    height: 40px;
    padding: 0 16px;
    border-radius: 12px;
    border: 1px solid var(--line-2);
    font-weight: 600;
    font-size: 14px;
  }
  .pick[aria-pressed='true'] {
    background: var(--ink);
    color: var(--bg);
    border-color: var(--ink);
  }
  .label {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-2);
    margin-bottom: 6px;
  }
  .seg {
    flex-wrap: wrap;
  }
  .big {
    font-size: 16px;
    color: var(--ink-2);
  }
  .big strong {
    font-size: 40px;
    font-weight: 800;
    letter-spacing: -0.03em;
    color: var(--ink);
  }
  .big-meter {
    margin-top: 16px;
    height: 10px;
  }
  .big-meter i {
    transition: transform 0.3s var(--ease);
  }
  .pl {
    margin-top: 8px;
    font-size: 14px;
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .bad {
    color: var(--bad);
  }
  .errs {
    margin: 12px 0 0;
    padding-left: 18px;
    font-size: 13px;
    color: var(--ink-2);
  }
</style>
