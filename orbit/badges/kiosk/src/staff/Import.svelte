<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import { parseCsv, guessMapping, mapRows, type AttendeeField, type ColumnMapping } from '../../../core/src/csv.ts';
  import type { ImportResult } from '../lib/types.ts';

  const FIELDS: Array<{ f: AttendeeField; label: string; hint?: string }> = [
    { f: 'code', label: 'Attendee ID / code', hint: 'printed as the QR — generated if empty' },
    { f: 'first', label: 'First name' },
    { f: 'last', label: 'Last name' },
    { f: 'fullName', label: 'Full name', hint: 'used when first/last are missing' },
    { f: 'company', label: 'Company' },
    { f: 'title', label: 'Job title' },
    { f: 'category', label: 'Category / ticket type' },
    { f: 'email', label: 'Email' },
    { f: 'phone', label: 'Phone' },
  ];

  let fileName = $state('');
  let text = $state('');
  let headers = $state<string[]>([]);
  let rows = $state.raw<string[][]>([]);
  let delimiter = $state(',');
  let mapping = $state<Record<string, number | -1>>({});
  let guessed = $state<ColumnMapping>({});
  let dry = $state<ImportResult | null>(null);
  let busy = $state(false);
  let done = $state<ImportResult | null>(null);
  let fileInput: HTMLInputElement | undefined = $state();

  function load(csv: string, name: string) {
    const p = parseCsv(csv);
    text = csv;
    fileName = name;
    rows = p.rows;
    delimiter = p.delimiter;
    headers = p.rows[0] ?? [];
    guessed = guessMapping(headers);
    mapping = Object.fromEntries(FIELDS.map(({ f }) => [f, guessed[f] ?? -1]));
    dry = null;
    done = null;
  }

  async function onFile(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    load(await f.text(), f.name);
  }

  async function loadSample() {
    const { SAMPLE_CSV } = await import('../mock/data.ts');
    load(SAMPLE_CSV, 'sample-registrations.csv');
  }

  const cleanMapping = $derived<ColumnMapping>(Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== -1 && v !== undefined)) as ColumnMapping);
  const preview = $derived(rows.length ? mapRows(rows.slice(0, 7), cleanMapping) : null);
  const full = $derived(rows.length ? mapRows(rows, cleanMapping) : null);
  const hasName = $derived(cleanMapping.first !== undefined || cleanMapping.last !== undefined || cleanMapping.fullName !== undefined);
  const existingCodes = $derived.by(() => {
    if (!full) return 0;
    let n = 0;
    for (const a of full.attendees) if (app.index.findByCode(a.code)) n++;
    return n;
  });

  async function runDry() {
    busy = true;
    try {
      dry = await app.station.importCsv(text, cleanMapping, { dryRun: true });
    } catch (e) {
      app.toast('error', `Dry run failed: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  }

  async function runImport() {
    busy = true;
    try {
      done = await app.station.importCsv(text, cleanMapping);
      app.toast('ok', `Imported: ${done.created} new, ${done.updated} updated`);
      await app.refresh(true);
    } catch (e) {
      app.toast('error', `Import failed: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  }

  function reset() {
    text = '';
    rows = [];
    headers = [];
    dry = null;
    done = null;
    if (fileInput) fileInput.value = '';
  }
</script>

<div class="pg-head">
  <div>
    <h1>Import attendees</h1>
    <p>CSV from your registration system. Columns are matched automatically — check them before importing.</p>
  </div>
  {#if rows.length}<button class="btn" onclick={reset}><Icon name="x" size={18} /> Start again</button>{/if}
</div>

{#if !rows.length}
  <section class="panel drop">
    <div class="ic"><Icon name="upload" size={30} /></div>
    <h2>Choose a CSV file</h2>
    <p class="muted">Comma, semicolon or tab separated · UTF-8 · first row = column names</p>
    <div class="row-gap">
      <label class="btn primary lg">
        <Icon name="file" /> Choose file
        <input bind:this={fileInput} type="file" accept=".csv,text/csv,text/plain,.tsv" onchange={onFile} hidden />
      </label>
      {#if app.mock}<button class="btn lg" onclick={loadSample}>Use sample file</button>{/if}
    </div>
  </section>
{:else}
  <div class="filebar">
    <Icon name="file" size={18} />
    <strong>{fileName}</strong>
    <span class="k">{(rows.length - 1).toLocaleString()} rows · {headers.length} columns · delimiter “{delimiter === '\t' ? 'tab' : delimiter}”</span>
  </div>

  <div class="cols map">
    <section class="panel">
      <h2><Icon name="layers" size={18} /> Column mapping <span class="sub">{Object.keys(guessed).length} guessed</span></h2>
      <div class="mapgrid">
        {#each FIELDS as fd}
          <label class="mrow">
            <span class="ml">
              {fd.label}
              {#if guessed[fd.f] !== undefined && mapping[fd.f] === guessed[fd.f]}<span class="chip accent auto">auto</span>{/if}
              {#if fd.hint}<small class="k">{fd.hint}</small>{/if}
            </span>
            <select class="input" bind:value={mapping[fd.f]}>
              <option value={-1}>— not used —</option>
              {#each headers as h, i}<option value={i}>{h || `Column ${i + 1}`}</option>{/each}
            </select>
          </label>
        {/each}
      </div>
    </section>

    <section class="panel">
      <h2><Icon name="eye" size={18} /> Preview <span class="sub">first {preview?.attendees.length ?? 0} rows</span></h2>
      {#if !hasName}
        <div class="callout"><Icon name="alert" size={20} /><div>Map a name column (first/last or full name) — rows without a name are skipped.</div></div>
      {:else if preview}
        <table class="tbl">
          <thead><tr><th>ID</th><th>Name</th><th>Company</th><th>Category</th></tr></thead>
          <tbody>
            {#each preview.attendees as a}
              <tr>
                <td class="mono">{a.code}</td>
                <td><strong>{a.first} {a.last}</strong>{#if a.title}<div class="k">{a.title}</div>{/if}</td>
                <td>{a.company ?? '—'}</td>
                <td>{#if a.category}<span class="chip">{a.category}</span>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
      {#if full}
        <div class="summary">
          <div><strong>{full.attendees.length.toLocaleString()}</strong><span>ready</span></div>
          <div><strong>{existingCodes.toLocaleString()}</strong><span>update existing</span></div>
          <div class:warn={full.skipped.length > 0}><strong>{full.skipped.length}</strong><span>skipped</span></div>
          <div class:warn={full.duplicates.length > 0}><strong>{full.duplicates.length}</strong><span>duplicate IDs</span></div>
        </div>
        {#if full.skipped.length}
          <p class="k skipped">{full.skipped.slice(0, 4).map((s) => `row ${s.row}: ${s.reason}`).join(' · ')}{full.skipped.length > 4 ? ' …' : ''}</p>
        {/if}
      {/if}
    </section>
  </div>

  <section class="panel actions">
    {#if done}
      <div class="ok"><Icon name="check" size={22} /> Imported {done.created} new and updated {done.updated} attendees{done.skipped ? ` (${done.skipped} skipped)` : ''}.</div>
      <button class="btn" onclick={() => app.go({ name: 'staff', tab: 'attendees' })}>View attendees <Icon name="chevron" size={16} /></button>
    {:else}
      <div class="dry">
        {#if dry}
          <strong>Dry run:</strong> {dry.created} new · {dry.updated} updated · {dry.skipped} skipped{#if dry.duplicates} · {dry.duplicates} duplicate{dry.duplicates === 1 ? '' : 's'}{/if}
          {#if dry.errors?.length}<span class="k" title={dry.errors.join('\n')}> — {dry.errors[0]}{dry.errors.length > 1 ? ` (+${dry.errors.length - 1} more)` : ''}</span>{/if}
        {:else}
          <span class="k">Run a dry run to see exactly what the station will change. Nothing is saved.</span>
        {/if}
      </div>
      <div class="row-gap">
        <button class="btn" disabled={busy || !hasName || app.conn !== 'online'} onclick={runDry}><Icon name="eye" size={18} /> Dry run</button>
        <button class="btn primary" disabled={busy || !hasName || !dry || app.conn !== 'online'} onclick={runImport}><Icon name="upload" size={18} /> Import {full?.attendees.length.toLocaleString() ?? ''}</button>
      </div>
    {/if}
  </section>
{/if}

<style>
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 10px;
    padding: 44px 20px;
    border-style: dashed;
    border-width: 2px;
  }
  .drop h2 {
    justify-content: center;
    font-size: 20px !important;
    margin: 0 !important;
  }
  .drop .row-gap {
    margin-top: 10px;
  }
  .ic {
    width: 64px;
    height: 64px;
    border-radius: 20px;
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .filebar {
    display: flex;
    gap: 10px;
    align-items: center;
    margin-bottom: 12px;
    flex-wrap: wrap;
  }
  /* Mapping above preview: side by side, the selects got too narrow to read the CSV headers. */
  div.cols.map {
    /* beats the shared two-column .cols rule from Staff.svelte */
    grid-template-columns: minmax(0, 1fr);
  }
  .mapgrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 18px;
    align-items: end;
  }
  .mrow {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    align-items: center;
  }
  .map td.mono {
    white-space: nowrap;
  }
  .ml {
    font-size: 14px;
    font-weight: 600;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
  }
  .ml small {
    flex-basis: 100%;
    font-weight: 400;
  }
  .auto {
    height: 20px;
    font-size: 11px;
    padding: 0 7px;
  }
  .summary {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    margin-top: 14px;
  }
  .summary div {
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
  }
  .summary strong {
    font-size: 22px;
    font-weight: 800;
  }
  .summary span {
    font-size: 12px;
    color: var(--ink-3);
  }
  .summary .warn strong {
    color: var(--warn);
  }
  .skipped {
    margin-top: 8px;
  }
  .actions {
    margin-top: 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .ok {
    display: flex;
    gap: 10px;
    align-items: center;
    color: var(--ok);
    font-weight: 700;
  }
  @media (orientation: portrait) {
    .mapgrid {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }
    .mrow {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 10px;
    }
    .summary {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
