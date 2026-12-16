<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import type { Attendee } from '../lib/types.ts';
  import { BUILTIN_IDS } from '../lib/design.ts';
  import { StationError } from '../lib/station.ts';

  let { arg }: { arg?: string } = $props();

  let q = $state('');
  let cat = $state('');
  let filter = $state<'all' | 'notPrinted' | 'checkedIn' | 'notCheckedIn'>('all');
  let editing = $state<Attendee | null>(null);
  let form = $state({ first: '', last: '', company: '', title: '', category: '', email: '', phone: '' });
  let saving = $state(false);
  const LIMIT = 80;

  const cats = $derived([...new Set([...app.settings.categories, ...Object.keys(app.stats.byCategory)])]);

  const rows = $derived.by(() => {
    void app.dataVersion;
    let list: Attendee[] = q.trim() ? app.search(q, 400).map((h) => h.item) : app.allAttendees();
    if (cat) list = list.filter((a) => (a.category ?? '') === cat);
    if (filter === 'notPrinted') list = list.filter((a) => a.printedCount === 0);
    else if (filter === 'checkedIn') list = list.filter((a) => !!a.checkedInAt);
    else if (filter === 'notCheckedIn') list = list.filter((a) => !a.checkedInAt);
    return list;
  });

  onMount(() => {
    // Deep links: #/staff/attendee/<code> and #/print?code=X&template=Y
    if (arg?.startsWith('code:')) {
      const a = app.index.findByCode(arg.slice(5));
      if (a) {
        q = a.code;
        openEdit(a);
      }
    } else if (arg?.startsWith('print:')) {
      const [, code, tpl] = arg.split(':');
      const a = code ? app.index.findByCode(code) : undefined;
      if (a) void print(a, tpl && (BUILTIN_IDS as readonly string[]).includes(tpl) ? tpl : undefined);
      else if (code) app.toast('warn', `No attendee with code ${code}`);
    }
  });

  function openEdit(a: Attendee) {
    editing = a;
    form = { first: a.first, last: a.last, company: a.company ?? '', title: a.title ?? '', category: a.category ?? '', email: a.email ?? '', phone: a.phone ?? '' };
  }

  async function save() {
    if (!editing) return;
    saving = true;
    try {
      const patch: Partial<Attendee> = {};
      for (const k of Object.keys(form) as Array<keyof typeof form>) {
        if ((editing[k] ?? '') !== form[k]) (patch as Record<string, string>)[k] = form[k].trim();
      }
      if (Object.keys(patch).length) {
        const saved = await app.station.patchAttendee(editing.id, patch);
        app.index.upsert(saved);
        app.dataVersion++;
      }
      editing = null;
      app.toast('ok', 'Saved');
    } catch (e) {
      app.toast('error', `Save failed: ${(e as Error).message}`);
    } finally {
      saving = false;
    }
  }

  async function print(a: Attendee, template?: string) {
    try {
      if (app.printPath === 'dialog') {
        await app.startPrint(a, { reprint: a.printedCount > 0 });
        return;
      }
      const job = await app.station.print({ attendeeId: a.id, template: template ?? (app.design && app.savedTemplate ? 'custom' : app.activeTemplateId()), profileId: app.settings.defaultProfileId ?? undefined });
      app.toast('ok', `Printing ${a.first} ${a.last} (job ${job.id})`);
    } catch (e) {
      app.toast('error', e instanceof StationError && e.offline ? 'Station offline — cannot print now' : (e as Error).message);
    }
  }

  async function checkin(a: Attendee) {
    try {
      const r = await app.station.checkin({ id: a.id });
      app.index.upsert(r.attendee);
      app.dataVersion++;
      app.toast('ok', r.alreadyCheckedIn ? 'Already checked in' : `${a.first} checked in`);
    } catch (e) {
      if (e instanceof StationError && e.offline) {
        await app.outbox.add({ kind: 'checkin', ref: { id: a.id } });
        app.index.upsert({ ...a, checkedInAt: new Date().toISOString() });
        app.dataVersion++;
        app.toast('warn', 'Saved offline — will sync');
      } else app.toast('error', (e as Error).message);
    }
  }

  const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
</script>

<div class="pg-head">
  <div>
    <h1>Attendees</h1>
    <p>{app.attendeeCount.toLocaleString()} registered · {app.stats.checkedIn.toLocaleString()} checked in</p>
  </div>
  <div class="row-gap">
    <button class="btn" onclick={() => app.go({ name: 'staff', tab: 'import' })}><Icon name="upload" size={18} /> Import</button>
    <button class="btn primary" onclick={() => app.go({ name: 'walkup' })}><Icon name="userPlus" size={18} /> Walk-up</button>
  </div>
</div>

<div class="tools">
  <label class="sbox">
    <Icon name="search" size={18} />
    <input class="input" bind:value={q} placeholder="Search name, company, email or ID" autocomplete="off" />
  </label>
  <select class="input sel" bind:value={cat} aria-label="Category">
    <option value="">All categories</option>
    {#each cats as c}<option value={c}>{c}</option>{/each}
  </select>
  <div class="seg" role="group" aria-label="Filter">
    <button aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>All</button>
    <button aria-pressed={filter === 'notPrinted'} onclick={() => (filter = 'notPrinted')}>Not printed</button>
    <button aria-pressed={filter === 'checkedIn'} onclick={() => (filter = 'checkedIn')}>Checked in</button>
    <button aria-pressed={filter === 'notCheckedIn'} onclick={() => (filter = 'notCheckedIn')}>Not yet</button>
  </div>
</div>

<div class="panel tablewrap">
  <table class="tbl">
    <thead>
      <tr><th>Name</th><th class="hide-p">Company</th><th>Category</th><th>Status</th><th></th></tr>
    </thead>
    <tbody>
      {#each rows.slice(0, LIMIT) as a (a.id)}
        <tr>
          <td>
            <div class="nm">{a.first} {a.last}</div>
            <div class="k mono">{a.code}</div>
          </td>
          <td class="hide-p"><div class="co">{a.company ?? '—'}</div><div class="k">{a.title ?? ''}</div></td>
          <td>{#if a.category}<span class="chip">{a.category}</span>{/if}</td>
          <td>
            {#if a.printedCount > 0}<span class="chip ok">Printed{a.printedCount > 1 ? ` ×${a.printedCount}` : ''}</span>
            {:else if a.checkedInAt}<span class="chip accent">In {fmt(a.checkedInAt)}</span>
            {:else}<span class="k">—</span>{/if}
            {#if a.pending}<span class="chip warn">offline</span>{/if}
          </td>
          <td class="acts">
            {#if !a.checkedInAt}<button class="btn sm ghost" onclick={() => checkin(a)} title="Mark checked in"><Icon name="check" size={16} /></button>{/if}
            <button class="btn sm ghost" onclick={() => openEdit(a)} title="Edit"><Icon name="edit" size={16} /></button>
            <button class="btn sm" onclick={() => print(a)}><Icon name="printer" size={16} /> {a.printedCount ? 'Reprint' : 'Print'}</button>
          </td>
        </tr>
      {:else}
        <tr><td colspan="5" class="k empty">No attendees match.</td></tr>
      {/each}
    </tbody>
  </table>
  {#if rows.length > LIMIT}<p class="k more">Showing {LIMIT} of {rows.length.toLocaleString()} — refine the search to see more.</p>{/if}
</div>

{#if editing}
  <div class="scrim fade" role="presentation" onclick={() => (editing = null)}></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-label="Edit attendee">
    <div class="dh">
      <div>
        <h2>Edit attendee</h2>
        <p class="k mono">{editing.code}</p>
      </div>
      <button class="btn icon ghost" onclick={() => (editing = null)} aria-label="Close"><Icon name="x" /></button>
    </div>
    <div class="form-grid">
      <label class="field"><span>First name</span><input class="input" bind:value={form.first} /></label>
      <label class="field"><span>Last name</span><input class="input" bind:value={form.last} /></label>
      <label class="field wide"><span>Company</span><input class="input" bind:value={form.company} /></label>
      <label class="field wide"><span>Job title</span><input class="input" bind:value={form.title} /></label>
      <label class="field"><span>Category</span>
        <select class="input" bind:value={form.category}>
          <option value="">—</option>
          {#each cats as c}<option value={c}>{c}</option>{/each}
        </select>
      </label>
      <label class="field"><span>Phone</span><input class="input" bind:value={form.phone} /></label>
      <label class="field wide"><span>Email</span><input class="input" bind:value={form.email} /></label>
    </div>
    <div class="row-gap foot">
      <button class="btn primary" disabled={saving} onclick={save}><Icon name="check" size={18} /> Save</button>
      <button class="btn" onclick={() => editing && print(editing)}><Icon name="printer" size={18} /> Print</button>
      <button class="btn ghost" onclick={() => (editing = null)}>Cancel</button>
    </div>
  </div>
{/if}

<style>
  .tools {
    display: flex;
    gap: 10px;
    margin-bottom: 12px;
    flex-wrap: wrap;
    align-items: center;
  }
  .sbox {
    flex: 1 1 240px;
    position: relative;
    display: flex;
    align-items: center;
    color: var(--ink-3);
  }
  .sbox :global(.icon) {
    position: absolute;
    left: 14px;
  }
  .sbox .input {
    padding-left: 42px;
  }
  .sel {
    width: 170px;
  }
  .tablewrap {
    padding: 6px 8px;
  }
  .nm {
    font-weight: 700;
  }
  .co {
    max-width: 240px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .acts {
    text-align: right;
    white-space: nowrap;
  }
  .acts :global(.btn) {
    margin-left: 4px;
  }
  .empty {
    text-align: center;
    padding: 30px !important;
  }
  .more {
    padding: 10px;
    text-align: center;
  }
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(8, 8, 12, 0.5);
    z-index: 50;
  }
  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(440px, 100vw);
    background: var(--surface);
    border-left: 1px solid var(--line);
    z-index: 51;
    padding: 20px;
    overflow: auto;
    animation: slide 0.25s var(--ease);
  }
  @keyframes slide {
    from {
      transform: translateX(40px);
      opacity: 0;
    }
  }
  .dh {
    display: flex;
    justify-content: space-between;
    margin-bottom: 16px;
  }
  .dh h2 {
    font-size: 20px;
    font-weight: 800;
  }
  .foot {
    margin-top: 18px;
  }
  @media (orientation: portrait) {
    .hide-p {
      display: none;
    }
  }
</style>
