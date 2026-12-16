<script lang="ts">
  import { app, toRenderAttendee } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import BadgePreview from '../components/BadgePreview.svelte';
  import type { Attendee, DesignOptions } from '../lib/types.ts';

  let { id }: { id: string } = $props();

  const base = $derived(app.attendee(id) ?? (app.flow?.attendee.id === id ? app.flow.attendee : undefined));
  let editing = $state(false);
  let draft = $state({ first: '', last: '', company: '' });
  let saving = $state(false);
  let previewMs = $state(0);
  let warnings = $state<string[]>([]);

  const shown = $derived<Attendee | undefined>(base ? (editing ? { ...base, ...draft } : base) : undefined);
  const editable = $derived(new Set(app.settings.editableFields));

  const req = $derived.by(() => {
    const a = shown;
    if (!a) return null;
    const prof = app.activeProfile();
    return {
      template: app.savedTemplate?.template && app.design ? (app.savedTemplate.template as Record<string, unknown>) : app.activeTemplateId(),
      design: app.design ? ($state.snapshot(app.design) as DesignOptions) : null,
      attendee: toRenderAttendee(a),
      context: app.renderContext(),
      mode: 'face' as const,
      dpi: 300,
      printerMarginMm: prof?.printableMarginMm ?? 4,
    };
  });

  function startEdit() {
    if (!base) return;
    draft = { first: base.first, last: base.last, company: base.company ?? '' };
    editing = true;
  }

  async function saveEdit() {
    if (!base) return;
    saving = true;
    try {
      const patch: Partial<Pick<Attendee, 'first' | 'last' | 'company'>> = {};
      for (const k of ['first', 'last', 'company'] as const) {
        if (editable.has(k) && (draft[k] ?? '') !== (base[k] ?? '')) patch[k] = draft[k];
      }
      if (Object.keys(patch).length) await app.fixTypo(base, patch);
      editing = false;
    } catch (e) {
      app.toast('error', `Couldn’t save: ${(e as Error).message}`);
    } finally {
      saving = false;
    }
  }

  async function print() {
    const a = base;
    if (!a) return;
    if (editing) await saveEdit();
    const latest = app.attendee(a.id) ?? a;
    const gate = app.reprintGate(latest);
    if (gate === 'deny') {
      app.toast('warn', 'You already have a badge. Please see the help desk for a replacement.', 6000);
      return;
    }
    if (gate === 'pin') {
      const ok = await app.askPin(`Reprint for ${latest.first} ${latest.last}`);
      if (!ok) return;
    }
    await app.startPrint(latest, { reprint: latest.printedCount > 0 });
  }

  function fmtTime(iso?: string | null) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(+d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const already = $derived(!!base && base.printedCount > 0);
</script>

{#if !base}
  <main class="gone">
    <p>That attendee isn’t available any more.</p>
    <button class="btn lg" onclick={() => app.home()}>Start over</button>
  </main>
{:else}
  <main class="confirm">
    <header>
      <button class="btn lg ghost back" onclick={() => app.go({ name: 'search' })}><Icon name="back" /> Back</button>
      <StatusPill />
    </header>

    <section class="body">
      <div class="preview">
        <BadgePreview {req} channel="confirm" maxW={340} maxH={480} onrendered={(i) => ((previewMs = i.ms), (warnings = i.warnings), (app.perf.previewMs = i.ms))} />
      </div>

      <div class="info rise">
        {#if !editing}
          <p class="eyebrow">{already ? 'Welcome back' : 'Is this you?'}</p>
          <h1>{base.first} <span>{base.last}</span></h1>
          {#if base.company || base.title}
            <p class="co"><strong>{base.company ?? ''}</strong>{base.company && base.title ? ' · ' : ''}{base.title ?? ''}</p>
          {/if}
          <div class="chips">
            {#if base.category}<span class="chip solid">{base.category}</span>{/if}
            {#if base.checkedInAt}<span class="chip ok"><Icon name="check" size={14} stroke={3} /> Checked in {fmtTime(base.checkedInAt)}</span>{/if}
            {#if base.pending}<span class="chip warn">Saved offline</span>{/if}
          </div>

          {#if already}
            <div class="notice">
              <Icon name="info" size={20} />
              <span>Your badge was already printed{base.lastPrintedAt ? ` at ${fmtTime(base.lastPrintedAt)}` : ''}.
                {app.settings.reprintPolicy === 'pin' ? 'A staff member can approve a reprint.' : app.settings.reprintPolicy === 'deny' ? 'Please see the help desk for a replacement.' : ''}</span>
            </div>
          {/if}

          <div class="cta">
            <button class="btn xl primary print" onclick={print} data-testid="print">
              <Icon name="printer" size={26} /> {already ? 'Reprint badge' : 'Print my badge'}
            </button>
            <div class="row">
              {#if editable.size}
                <button class="btn lg" onclick={startEdit}><Icon name="edit" /> Fix a typo</button>
              {/if}
              <button class="btn lg ghost" onclick={() => app.go({ name: 'search' })}>Not me</button>
            </div>
          </div>
        {:else}
          <p class="eyebrow">Fix a typo</p>
          <h2>Make sure your badge is spelled right</h2>
          <div class="form">
            {#if editable.has('first')}
              <label class="field"><span>First name</span><input class="input big" bind:value={draft.first} autocomplete="off" autocapitalize="words" /></label>
            {/if}
            {#if editable.has('last')}
              <label class="field"><span>Last name</span><input class="input big" bind:value={draft.last} autocomplete="off" autocapitalize="words" /></label>
            {/if}
            {#if editable.has('company')}
              <label class="field wide"><span>Company</span><input class="input big" bind:value={draft.company} autocomplete="off" /></label>
            {/if}
          </div>
          <p class="faint small">The preview updates as you type. Other details can be changed at the help desk.</p>
          <div class="row">
            <button class="btn lg primary" disabled={saving || !draft.first.trim()} onclick={saveEdit}><Icon name="check" /> Save</button>
            <button class="btn lg ghost" onclick={() => (editing = false)}>Cancel</button>
          </div>
        {/if}
        {#if warnings.length && app.staffUnlocked}
          <p class="faint small">Renderer: {warnings.join(' · ')} ({Math.round(previewMs)} ms)</p>
        {/if}
      </div>
    </section>
  </main>
{/if}

<style>
  .confirm {
    height: 100%;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    background: var(--bg);
  }
  .gone {
    height: 100%;
    display: grid;
    place-content: center;
    gap: 16px;
    text-align: center;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 24px 0 12px;
  }
  .back {
    color: var(--ink-2);
  }
  .body {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 44px;
    padding: 8px 40px 28px;
    align-items: center;
    min-height: 0;
  }
  .preview {
    height: min(480px, calc(100vh - 120px));
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: 0;
  }
  .info {
    min-width: 0;
  }
  h1 {
    margin-top: 8px;
    font-size: clamp(36px, 5.4vw, 58px);
    line-height: 1;
    font-weight: 800;
    letter-spacing: -0.035em;
    overflow-wrap: anywhere;
  }
  h1 span {
    color: var(--ink-2);
  }
  h2 {
    margin: 8px 0 18px;
    font-size: 26px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .co {
    margin-top: 12px;
    font-size: 19px;
    color: var(--ink-2);
  }
  .co strong {
    color: var(--ink);
    font-weight: 700;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }
  .notice {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    margin-top: 18px;
    padding: 14px 16px;
    border-radius: 16px;
    background: var(--warn-soft);
    color: var(--warn);
    font-weight: 600;
    font-size: 15px;
    max-width: 460px;
  }
  .cta {
    margin-top: 28px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: flex-start;
  }
  .print {
    min-width: 300px;
  }
  .row {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .form {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin-bottom: 12px;
  }
  .wide {
    grid-column: 1 / -1;
  }
  .small {
    font-size: 13.5px;
    margin: 6px 0 16px;
  }

  @media (orientation: portrait) {
    header {
      padding: 14px 16px 0 4px;
    }
    .body {
      grid-template-columns: 1fr;
      grid-template-rows: minmax(0, 1fr) auto;
      gap: 22px;
      padding: 4px 24px 28px;
      align-items: stretch;
    }
    .preview {
      height: auto;
      min-height: 0;
    }
    .print {
      width: 100%;
    }
    .cta {
      align-items: stretch;
    }
    .row > :global(.btn) {
      flex: 1;
    }
  }
</style>
