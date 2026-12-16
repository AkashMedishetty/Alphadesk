<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import { blankProfile, darknessKey, extraOptions, lpOptions, optionChoices, pageSizeChoices, suggestSyntheticMediaType, validateProfile } from '../lib/printer-info.ts';
  import type { DriverOption, MediaProfile, Printer } from '../lib/types.ts';
  import { pantumPlan } from '../lib/pantum-map.ts';

  let { printers, options, printerId }: { printers: Printer[]; options: DriverOption[]; printerId: string | null } = $props();

  let profiles = $state<MediaProfile[]>([]);
  let edit = $state<MediaProfile | null>(null);
  let saving = $state(false);
  let errors = $state<string[]>([]);
  let calibId = $state<string>('');
  let measured = $state({ x: 0, y: 0 });
  let importInput: HTMLInputElement | undefined = $state();

  onMount(() => {
    void load();
  });

  async function load() {
    try {
      profiles = await app.station.profiles();
      app.profiles = profiles;
      if (!edit && profiles.length) open(profiles.find((p) => p.id === app.settings.defaultProfileId) ?? profiles[0]!);
      if (!calibId && profiles.length) calibId = app.settings.defaultProfileId ?? profiles[0]!.id;
    } catch (e) {
      app.toast('error', `Profiles: ${(e as Error).message}`);
    }
  }

  function open(p: MediaProfile) {
    edit = structuredClone($state.snapshot(p) as MediaProfile);
    errors = [];
  }

  function newProfile(synthetic = false) {
    const p = blankProfile(printerId);
    if (synthetic) {
      p.name = 'Non-tear synthetic · A4 4-up';
      p.mediaType = suggestSyntheticMediaType(options);
      p.inputSlot = optionChoices(options, 'InputSlot').find((c) => /manual/i.test(c));
      p.notes = 'Laser-compatible polyester only. Feed one sheet at a time through the manual slot.';
    }
    edit = p;
    errors = [];
  }

  const dk = $derived(darknessKey(options));
  const extras = $derived(extraOptions(options));
  const sizes = $derived(pageSizeChoices(options));
  const isEvent = $derived(!!edit && edit.id === app.settings.defaultProfileId);

  async function save() {
    if (!edit) return;
    errors = validateProfile(edit, options);
    // This tablet prints over USB itself: also check what the BP2310 can physically feed.
    if (app.printPath === 'usb-direct' && (edit.pageSize === 'Custom' || edit.pageSize)) {
      const tpl = edit.pageSize === 'Custom' && edit.customWmm && edit.customHmm ? { width: edit.customWmm, height: edit.customHmm } : null;
      if (tpl) errors = [...errors, ...pantumPlan(edit, tpl).errors];
    }
    if (errors.length) return;
    saving = true;
    try {
      const saved = await app.station.saveProfile($state.snapshot(edit) as MediaProfile);
      await load();
      open(saved);
      app.toast('ok', 'Profile saved');
    } catch (e) {
      app.toast('error', `Save failed: ${(e as Error).message}`);
    } finally {
      saving = false;
    }
  }

  async function remove() {
    if (!edit || edit.id.startsWith('new-')) return;
    try {
      await app.station.deleteProfile(edit.id);
      edit = null;
      await load();
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function useForEvent() {
    if (!edit || edit.id.startsWith('new-')) return;
    try {
      await app.saveSettings({ defaultProfileId: edit.id });
      app.toast('ok', `${edit.name} is now used for this event`);
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function exportOne() {
    if (!edit || edit.id.startsWith('new-')) return;
    try {
      const json = await app.station.exportProfile(edit.id);
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${edit.name.replace(/[^\w.-]+/g, '_') || 'profile'}.orbit-profile.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function importFile(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text()) as unknown;
      const added = await app.station.importProfiles(json);
      app.toast('ok', `Imported ${added.length} profile${added.length === 1 ? '' : 's'}`);
      await load();
    } catch (err) {
      app.toast('error', `Import failed: ${(err as Error).message}`);
    } finally {
      if (importInput) importInput.value = '';
    }
  }

  async function printCalibration() {
    if (app.printPath === 'usb-direct') return printCalibrationUsb();
    const pid = profiles.find((p) => p.id === calibId)?.printerId ?? printerId ?? printers.find((p) => p.isDefault)?.id;
    if (!pid || !calibId) return app.toast('warn', 'Choose a printer and profile first');
    try {
      const j = await app.station.calibrationPage(pid, calibId);
      app.toast('ok', `Calibration page sent (job ${j.id})`);
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  /** usb-direct: the driver's full-sheet page (8 mm frame, mm rulers, centre crosshair) straight over USB. */
  async function printCalibrationUsb() {
    const p = profiles.find((x) => x.id === calibId);
    try {
      const drv = await import('@orbit/pantum-driver');
      const { usbPrinter } = await import('../lib/usb-direct.svelte.ts');
      const plan = pantumPlan(p ?? null, { width: 210, height: 297 });
      const size = p ? plan.pageSize : 'A4';
      const bytes = drv.encodePantumJob([drv.makeTestPage(size)], { pageSize: size, mediaType: plan.mediaType, darkness: plan.darkness, jobOwner: 'orbit-kiosk' });
      await usbPrinter.write(bytes);
      app.toast('ok', 'Calibration page sent over USB — the frame should sit 8 mm inside each edge');
    } catch (e) {
      app.toast('error', (e as Error).message, 6000);
    }
  }

  async function applyCalibration() {
    const p = profiles.find((x) => x.id === calibId);
    if (!p) return;
    // Staff measure where the printed crosshair landed relative to where it should be:
    // printed too far right (+x) → shift content left (−x).
    const next = { ...p, offsetXmm: round1(p.offsetXmm - measured.x), offsetYmm: round1(p.offsetYmm - measured.y) };
    const errs = validateProfile(next, options);
    if (errs.length) return app.toast('warn', errs[0]!);
    try {
      await app.station.saveProfile(next);
      measured = { x: 0, y: 0 };
      await load();
      if (edit?.id === next.id) open(next);
      app.toast('ok', `Offsets now X ${next.offsetXmm} mm, Y ${next.offsetYmm} mm — print the page again to check`);
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const calib = $derived(profiles.find((p) => p.id === calibId));
</script>

<div class="callout" style="margin-bottom:14px">
  <Icon name="alert" size={20} />
  <div>
    <strong>Synthetic / non-tear paper:</strong> use only <strong>laser-compatible</strong> (polyester) sheets — PP or “inkjet” synthetic can melt in the
    fuser and damage the printer. Check the BP2310 manual’s maximum media weight, feed one sheet at a time through the <strong>manual slot</strong>,
    start with the heaviest media type (e.g. Thick/Label) and follow the paper maker’s laser guidance. Always print one test sheet before a batch.
  </div>
</div>

<div class="layout">
  <section class="panel list">
    <h2><Icon name="layers" size={18} /> Profiles</h2>
    <ul>
      {#each profiles as p (p.id)}
        <li>
          <button class="pr" aria-current={edit?.id === p.id ? 'true' : undefined} onclick={() => open(p)}>
            <strong>{p.name}</strong>
            <small>{p.pageSize === 'Custom' ? `${p.customWmm}×${p.customHmm} mm` : p.pageSize} · {p.mediaType ?? 'Plain'} · {p.inputSlot ?? 'Auto'}</small>
            {#if p.id === app.settings.defaultProfileId}<span class="chip accent">This event</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
    <div class="stack-btns">
      <button class="btn sm" onclick={() => newProfile(false)}><Icon name="plus" size={16} /> New profile</button>
      <button class="btn sm" onclick={() => newProfile(true)}><Icon name="sparkle" size={16} /> Synthetic paper preset</button>
      <label class="btn sm ghost"><Icon name="upload" size={16} /> Import JSON<input bind:this={importInput} type="file" accept="application/json,.json" hidden onchange={importFile} /></label>
    </div>
  </section>

  {#if edit}
    <section class="panel editor">
      <h2><Icon name="edit" size={18} /> {edit.id.startsWith('new-') ? 'New profile' : edit.name} {#if isEvent}<span class="chip accent">This event</span>{/if}</h2>
      <div class="form-grid">
        <label class="field wide"><span>Name</span><input class="input" bind:value={edit.name} placeholder="e.g. Non-tear synthetic · A4 4-up" /></label>
        <label class="field"><span>Printer</span>
          <select class="input" bind:value={edit.printerId}>
            <option value={null}>Default printer</option>
            {#each printers as p}<option value={p.id}>{p.name}</option>{/each}
          </select>
        </label>
        <label class="field"><span>Paper size</span>
          <select class="input" bind:value={edit.pageSize}>
            {#each sizes as s}<option value={s}>{s}</option>{/each}
          </select>
        </label>
        {#if edit.pageSize === 'Custom'}
          <label class="field"><span>Custom width (mm)</span><input class="input" type="number" inputmode="decimal" step="0.5" bind:value={edit.customWmm} /></label>
          <label class="field"><span>Custom height (mm)</span><input class="input" type="number" inputmode="decimal" step="0.5" bind:value={edit.customHmm} /></label>
        {/if}
        <label class="field"><span>Paper type</span>
          <select class="input" bind:value={edit.mediaType}>
            <option value={undefined}>Driver default</option>
            {#each optionChoices(options, 'MediaType') as c}<option value={c}>{c}</option>{/each}
          </select>
        </label>
        <label class="field"><span>Paper source</span>
          <select class="input" bind:value={edit.inputSlot}>
            <option value={undefined}>Driver default</option>
            {#each optionChoices(options, 'InputSlot') as c}<option value={c}>{c}</option>{/each}
          </select>
        </label>
        {#if dk}
          <label class="field"><span>Toner darkness</span>
            <select class="input" bind:value={edit.darkness}>
              <option value={undefined}>Driver default</option>
              {#each optionChoices(options, dk) as c}<option value={c}>{c}</option>{/each}
            </select>
          </label>
        {/if}
        <label class="field"><span>Resolution</span>
          <select class="input" bind:value={edit.resolution}>
            <option value={undefined}>Driver default</option>
            {#each optionChoices(options, 'Resolution') as c}<option value={c}>{c}</option>{/each}
          </select>
        </label>
        {#each extras as o}
          <label class="field"><span>{o.label}</span>
            <select class="input" value={edit.driverOptions[o.key] ?? ''} onchange={(ev) => {
              const v = (ev.currentTarget as HTMLSelectElement).value;
              const d = { ...edit!.driverOptions };
              if (v) d[o.key] = v; else delete d[o.key];
              edit!.driverOptions = d;
            }}>
              <option value="">Driver default{o.default ? ` (${o.default})` : ''}</option>
              {#each o.choices as c}<option value={c}>{c}</option>{/each}
            </select>
          </label>
        {/each}
        <label class="field"><span>Orientation</span>
          <select class="input" bind:value={edit.orientation}>
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </label>
        <label class="field"><span>Copies</span><input class="input" type="number" min="1" max="50" bind:value={edit.copies} /></label>
      </div>

      <h3 class="sub-h">Calibration & margins</h3>
      <div class="form-grid four">
        <label class="field"><span>Offset X (mm)</span><input class="input" type="number" step="0.1" bind:value={edit.offsetXmm} /></label>
        <label class="field"><span>Offset Y (mm)</span><input class="input" type="number" step="0.1" bind:value={edit.offsetYmm} /></label>
        <label class="field"><span>Scale (%)</span><input class="input" type="number" step="0.1" bind:value={edit.scalePct} /></label>
        <label class="field"><span>Printable margin (mm)</span><input class="input" type="number" step="0.1" bind:value={edit.printableMarginMm} /></label>
        <label class="field"><span>Inner safe margin (mm)</span><input class="input" type="number" step="0.5" bind:value={edit.bleedSafeMm} /></label>
        <label class="field check"><span>Collate copies</span><button class="switch" role="switch" aria-checked={!!edit.collate} aria-label="Collate" onclick={() => (edit!.collate = !edit!.collate)}></button></label>
        <label class="field wide"><span>Notes</span><input class="input" bind:value={edit.notes} placeholder="Paper brand, weight, anything staff should know" /></label>
      </div>

      {#if errors.length}
        <div class="callout" style="margin-top:12px"><Icon name="alert" size={20} /><div>{#each errors as e}<div>{e}</div>{/each}</div></div>
      {/if}

      <details class="lp">
        <summary class="k">Driver options sent with each job</summary>
        <code class="mono">{lpOptions(edit, options).map((o) => `-o ${o}`).join(' ')}</code>
      </details>

      <div class="row-gap foot">
        <button class="btn primary" disabled={saving} onclick={save}><Icon name="check" size={18} /> Save profile</button>
        {#if !edit.id.startsWith('new-')}
          {#if !isEvent}<button class="btn" onclick={useForEvent}>Use for this event</button>{/if}
          <button class="btn ghost" onclick={exportOne}><Icon name="download" size={18} /> Export</button>
          <button class="btn ghost danger" onclick={remove}><Icon name="trash" size={18} /> Delete</button>
        {/if}
      </div>
    </section>
  {/if}
</div>

<section class="panel calib">
  <h2><Icon name="ruler" size={18} /> Calibration</h2>
  <ol class="steps">
    <li>
      <span class="n">1</span>
      <div>
        <strong>Print the calibration page</strong>
        <p class="k">Rulers on every edge, crosshairs and the template’s badge outlines.</p>
        <div class="row-gap" style="margin-top:8px">
          <select class="input sel" bind:value={calibId} aria-label="Profile">
            {#each profiles as p}<option value={p.id}>{p.name}</option>{/each}
          </select>
          <button class="btn" onclick={printCalibration}><Icon name="printer" size={18} /> Print</button>
        </div>
      </div>
    </li>
    <li>
      <span class="n">2</span>
      <div>
        <strong>Measure how far the centre crosshair is off</strong>
        <p class="k">Right / down are positive. Current offsets: X {calib?.offsetXmm ?? 0} mm, Y {calib?.offsetYmm ?? 0} mm.</p>
        <div class="row-gap" style="margin-top:8px">
          <label class="field mini"><span>Printed X error (mm)</span><input class="input" type="number" step="0.1" bind:value={measured.x} /></label>
          <label class="field mini"><span>Printed Y error (mm)</span><input class="input" type="number" step="0.1" bind:value={measured.y} /></label>
        </div>
      </div>
    </li>
    <li>
      <span class="n">3</span>
      <div>
        <strong>Apply and print again</strong>
        <p class="k">Repeat until the crosshair lands within ±0.5 mm.</p>
        <button class="btn primary" style="margin-top:8px" disabled={!measured.x && !measured.y} onclick={applyCalibration}><Icon name="check" size={18} /> Apply correction</button>
      </div>
    </li>
  </ol>
</section>

<style>
  .layout {
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr);
    gap: 14px;
    align-items: start;
  }
  .list ul {
    list-style: none;
    padding: 0;
    margin: 0 0 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pr {
    width: 100%;
    text-align: left;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 3px;
    align-items: flex-start;
  }
  .pr[aria-current='true'] {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .pr strong {
    font-size: 14px;
  }
  .pr small {
    font-size: 12px;
    color: var(--ink-3);
  }
  .stack-btns {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sub-h {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3);
    margin: 18px 0 10px;
  }
  .four {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .check {
    justify-content: flex-start;
  }
  .lp {
    margin-top: 12px;
  }
  .lp code {
    display: block;
    margin-top: 6px;
    padding: 10px;
    border-radius: 10px;
    background: var(--surface-2);
    word-break: break-all;
  }
  .foot {
    margin-top: 14px;
  }
  .calib {
    margin-top: 14px;
  }
  .steps {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
  }
  .steps li {
    display: flex;
    gap: 12px;
  }
  .n {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent);
    display: grid;
    place-items: center;
    font-weight: 800;
    flex: none;
  }
  .sel {
    width: auto;
    max-width: 100%;
  }
  .mini {
    width: 130px;
  }
  @media (orientation: portrait) {
    .layout,
    .steps {
      grid-template-columns: minmax(0, 1fr);
    }
    .four {
      grid-template-columns: 1fr 1fr;
    }
  }
  @media (max-width: 1000px) and (orientation: landscape) {
    .steps {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
