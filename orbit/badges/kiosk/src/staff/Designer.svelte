<script lang="ts">
  import { app, toRenderAttendee } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import BadgePreview from '../components/BadgePreview.svelte';
  import { BINDABLE_FIELDS, BUILTIN_IDS, buildTemplate, defaultDesign, designElements, isToggleable, normalizeDesign, templateSummary } from '../lib/design.ts';
  import { getBuiltinTemplate } from '../../../core/src/templates.ts';
  import { rgbaToGray, levels } from '../../../core/src/bitmap.ts';
  import { encodePng } from '../../../core/src/png.ts';
  import type { Attendee, DesignOptions } from '../lib/types.ts';

  let d = $state<DesignOptions>(normalizeDesign(app.design ? $state.snapshot(app.design) : defaultDesign(app.settings.defaultTemplate)));
  let view = $state<'face' | 'back' | 'page'>('face');
  let saving = $state(false);
  let dirty = $state(false);
  let renderMs = $state(0);
  let sampleIdx = $state(0);

  const els = $derived(designElements(d.baseId));
  const base = $derived(getBuiltinTemplate(d.baseId)!);
  const cats = $derived([...new Set([...app.settings.categories, ...Object.keys(app.stats.byCategory)])]);

  const samples = $derived.by<Attendee[]>(() => {
    const list = app.allAttendees();
    const pick = [list.find((a) => a.code === 'ORB-00001'), list.find((a) => a.code === 'ORB-00002'), list[10], list[40]].filter(Boolean) as Attendee[];
    return pick.length
      ? pick
      : [{ id: 'x', code: 'ORB-00001', first: 'Ananya', last: 'Krishnamurthy', company: 'Blue Lotus Events', title: 'Head of Partnerships', category: 'Speaker', printedCount: 0 }];
  });
  const sample = $derived(samples[sampleIdx % samples.length]!);

  const req = $derived({
    template: d.baseId,
    design: $state.snapshot(d) as DesignOptions,
    attendee: toRenderAttendee(sample),
    context: { ...app.renderContext(), backText: d.backText || app.settings.backText || '' },
    mode: view === 'page' ? ('page' as const) : ('face' as const),
    face: view === 'back' ? ('back' as const) : ('front' as const),
    // no dpi: the worker renders previews at the canvas' pixel size
    printerMarginMm: app.activeProfile()?.printableMarginMm ?? 4,
  });

  function setBase(id: string) {
    d = { ...defaultDesign(id), categoryLabels: d.categoryLabels, outlined: d.outlined, logo: d.logo, backText: d.backText, fontScale: d.fontScale };
    if (view === 'back' && !getBuiltinTemplate(id)?.back) view = 'face';
    dirty = true;
  }

  function toggleEl(key: string) {
    d.hidden = d.hidden.includes(key) ? d.hidden.filter((k) => k !== key) : [...d.hidden, key];
    dirty = true;
  }

  function setField(key: string, value: string, original?: string) {
    const fm = { ...d.fieldMap };
    if (!value || value === original) delete fm[key];
    else fm[key] = value;
    d.fieldMap = fm;
    dirty = true;
  }

  function setLabel(cat: string, v: string) {
    const m = { ...d.categoryLabels };
    if (v.trim()) m[cat] = v;
    else delete m[cat];
    d.categoryLabels = m;
    dirty = true;
  }

  function toggleOutline(cat: string) {
    d.outlined = d.outlined.includes(cat) ? d.outlined.filter((c) => c !== cat) : [...d.outlined, cat];
    dirty = true;
  }

  async function onLogo(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('not an image'));
        img.src = url;
      });
      // Logos print at most ~25 mm wide: 600 px is > 600 dpi there.
      const s = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * s));
      const h = Math.max(1, Math.round(img.naturalHeight * s));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      // grayscale + slight levels so mid-tones survive a mono laser
      const gray = levels(rgbaToGray(ctx.getImageData(0, 0, w, h).data, w, h), 20, 235);
      const png = encodePng(gray, { level: 9 });
      let bin = '';
      for (let i = 0; i < png.length; i++) bin += String.fromCharCode(png[i]!);
      d.logo = `data:image/png;base64,${btoa(bin)}`;
      dirty = true;
    } catch (err) {
      app.toast('error', `Logo failed: ${(err as Error).message}`);
    }
  }

  async function save() {
    saving = true;
    try {
      const design = $state.snapshot(d) as DesignOptions;
      const template = buildTemplate(design);
      const saved = await app.station.saveTemplate({ id: 'custom', design, template });
      app.design = design;
      app.savedTemplate = saved;
      await app.kv.set('design', design);
      await app.kv.set('template', saved);
      if (app.settings.defaultTemplate !== 'custom') {
        await app.saveSettings({ defaultTemplate: 'custom' });
      }
      dirty = false;
      app.toast('ok', 'Badge design saved — kiosks and the station now use it');
    } catch (e) {
      app.toast('error', `Save failed: ${(e as Error).message}`);
    } finally {
      saving = false;
    }
  }

  const NAMES: Record<string, string> = { 'a6-portrait': 'A6 card', 'a4-fold': 'A4 fold', 'a4-4up': 'A4 4-up', 'insert-4x3': '4×3 insert' };
  const textEls = $derived(els.filter((e) => (e.el.type === 'text' || e.el.type === 'band') && (view !== 'back' ? e.face === 'front' : e.face === 'back')));
  const toggles = $derived(els.filter((e) => isToggleable(e.el) && (view !== 'back' ? e.face === 'front' : e.face === 'back')));
</script>

<div class="pg-head">
  <div>
    <h1>Badge design</h1>
    <p>Everything here prints exactly as previewed — the same renderer runs on the station.</p>
  </div>
  <div class="row-gap">
    <button class="btn" onclick={() => ((d = defaultDesign(d.baseId)), (dirty = true))}>Reset</button>
    <button class="btn primary" disabled={saving || !dirty} onclick={save}><Icon name="check" size={18} /> {saving ? 'Saving…' : dirty ? 'Save design' : 'Saved'}</button>
  </div>
</div>

<div class="tpls">
  {#each BUILTIN_IDS as id}
    {@const t = getBuiltinTemplate(id)!}
    <button class="tpl" aria-pressed={d.baseId === id} onclick={() => setBase(id)}>
      <span class="thumb" style="aspect-ratio:{t.page.width}/{t.page.height}">
        {#each t.slots.filter((s) => s.face === 'front') as s}
          <i style="left:{(s.x / t.page.width) * 100}%;top:{(s.y / t.page.height) * 100}%;width:{(((s.rotate ?? 0) % 180 ? t.badge.height : t.badge.width) / t.page.width) * 100}%;height:{(((s.rotate ?? 0) % 180 ? t.badge.width : t.badge.height) / t.page.height) * 100}%"></i>
        {/each}
      </span>
      <span class="tn"><strong>{NAMES[id]}</strong><small>{templateSummary(t)}</small></span>
    </button>
  {/each}
</div>

<div class="layout">
  <div class="controls stack">
    <section class="panel">
      <h2><Icon name="eye" size={18} /> Elements <span class="sub">{view === 'back' ? 'back' : 'front'}</span></h2>
      <ul class="list">
        {#each toggles as e (e.key)}
          {@const on = !d.hidden.includes(e.key)}
          <li>
            <span class="en">{e.label}</span>
            {#if (e.el.type === 'text' || e.el.type === 'band') && e.el.field && on}
              <select class="input mini" value={d.fieldMap[e.key] ?? e.el.field} onchange={(ev) => setField(e.key, (ev.currentTarget as HTMLSelectElement).value, e.el.field)} aria-label="Field for {e.label}">
                {#each BINDABLE_FIELDS as f}<option value={f.value}>{f.label}</option>{/each}
              </select>
            {/if}
            <button class="switch" role="switch" aria-checked={on} aria-label="Show {e.label}" onclick={() => toggleEl(e.key)}></button>
          </li>
        {/each}
      </ul>
      {#if textEls.length === 0}<p class="k">No text elements on this face.</p>{/if}
    </section>

    <section class="panel">
      <h2><Icon name="sparkle" size={18} /> Type size <span class="sub">{Math.round(d.fontScale * 100)}%</span></h2>
      <input class="range" type="range" min="0.7" max="1.3" step="0.05" bind:value={d.fontScale} oninput={() => (dirty = true)} aria-label="Font scale" />
      <p class="k">Names still shrink automatically to fit their box.</p>
    </section>

    <section class="panel">
      <h2><Icon name="badge" size={18} /> Category band</h2>
      <table class="tbl cats">
        <colgroup><col style="width:32%" /><col /><col style="width:100px" /></colgroup>
        <thead><tr><th>Category</th><th>Printed as</th><th>Style</th></tr></thead>
        <tbody>
          {#each cats as c}
            {@const solid = !d.outlined.includes(c)}
            <tr>
              <td class="cn">{c}</td>
              <td><input class="input mini" value={d.categoryLabels[c] ?? ''} placeholder={c.toUpperCase()} oninput={(ev) => setLabel(c, (ev.currentTarget as HTMLInputElement).value)} /></td>
              <td>
                <button class="bandbtn" class:solid onclick={() => toggleOutline(c)} aria-label="{c}: {solid ? 'solid black' : 'outline'} band">{solid ? 'Solid' : 'Outline'}</button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="k">Outline bands save toner and make e.g. Delegate visually quieter than VIP.</p>
    </section>

    <section class="panel">
      <h2><Icon name="palette" size={18} /> Logo</h2>
      <div class="logo-row">
        <div class="logo-box">{#if d.logo}<img src={d.logo} alt="Logo preview" />{:else}<span class="k">No logo</span>{/if}</div>
        <div class="row-gap">
          <label class="btn sm"><Icon name="upload" size={16} /> Upload<input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden onchange={onLogo} /></label>
          {#if d.logo}<button class="btn sm ghost danger" onclick={() => ((d.logo = null), (dirty = true))}>Remove</button>{/if}
        </div>
      </div>
      <p class="k">Converted to grayscale for the mono laser. White is transparent.</p>
    </section>

    {#if base.back}
      <section class="panel">
        <h2><Icon name="file" size={18} /> Back side text</h2>
        <textarea class="input" rows="5" bind:value={d.backText} oninput={() => (dirty = true)} placeholder={app.settings.backText || 'Wi-Fi, agenda, map directions…'}></textarea>
      </section>
    {/if}
  </div>

  <aside class="pv">
    <div class="seg">
      <button aria-pressed={view === 'face'} onclick={() => (view = 'face')}>Front</button>
      {#if base.back}<button aria-pressed={view === 'back'} onclick={() => (view = 'back')}>Back</button>{/if}
      <button aria-pressed={view === 'page'} onclick={() => (view = 'page')}>Sheet</button>
    </div>
    <div class="paperwrap">
      <BadgePreview {req} channel="designer" maxW={330} maxH={430} onrendered={(i) => (renderMs = i.ms)} />
    </div>
    <div class="row-gap center">
      <button class="btn sm ghost" onclick={() => (sampleIdx = (sampleIdx + 1) % samples.length)}><Icon name="sync" size={16} /> Next sample</button>
      <span class="k">{sample.first} {sample.last} · {Math.round(renderMs)} ms</span>
    </div>
  </aside>
</div>

<style>
  .tpls {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 14px;
  }
  .tpl {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 16px;
    border: 1px solid var(--line);
    background: var(--surface);
    text-align: left;
    transition: transform 0.12s var(--ease);
  }
  .tpl:active {
    transform: scale(0.98);
  }
  .tpl[aria-pressed='true'] {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .thumb {
    position: relative;
    height: 46px;
    background: #fff;
    border-radius: 3px;
    box-shadow: 0 0 0 1px var(--line-2);
    flex: none;
  }
  .thumb i {
    position: absolute;
    background: #c9c4ff;
    border: 1px solid #4a3aff;
    border-radius: 1px;
  }
  .tn {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .tn strong {
    font-size: 14.5px;
  }
  .tn small {
    font-size: 11.5px;
    line-height: 1.35;
    color: var(--ink-3);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: 16px;
    align-items: start;
  }
  .pv {
    position: sticky;
    top: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 16px;
    border-radius: 18px;
    background: var(--surface-2);
    border: 1px solid var(--line);
  }
  .paperwrap {
    height: 430px;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .center {
    justify-content: center;
  }
  .list {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .list li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 0;
    border-bottom: 1px solid var(--line);
  }
  .list li:last-child {
    border-bottom: 0;
  }
  .en {
    flex: 1;
    font-weight: 600;
    font-size: 14.5px;
  }
  .input.mini {
    min-height: 38px;
    width: auto;
    max-width: 170px;
    font-size: 14px;
    border-radius: 10px;
    padding: 0 10px;
  }
  select.input.mini {
    padding-right: 30px;
    background-position:
      calc(100% - 15px) 16px,
      calc(100% - 10px) 16px;
  }
  .range {
    width: 100%;
    accent-color: var(--accent);
    height: 32px;
  }
  .cats {
    table-layout: fixed;
  }
  .cats td {
    padding: 6px 8px;
  }
  .cats .input.mini {
    width: 100%;
    max-width: none;
    min-width: 0;
  }
  .cn {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bandbtn {
    min-width: 82px;
    height: 34px;
    border-radius: 8px;
    border: 2px solid var(--ink);
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .bandbtn.solid {
    background: var(--ink);
    color: var(--bg);
  }
  .logo-row {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-bottom: 8px;
  }
  .logo-box {
    width: 120px;
    height: 56px;
    border-radius: 10px;
    background: #fff;
    border: 1px solid var(--line);
    display: grid;
    place-items: center;
    overflow: hidden;
  }
  .logo-box img {
    max-width: 100%;
    max-height: 100%;
  }
  @media (orientation: portrait) {
    .tpls {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
    .pv {
      position: static;
      order: -1;
    }
  }
</style>
