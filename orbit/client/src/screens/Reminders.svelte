<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import type { Approval, Reminder } from '../../../shared/protocol.ts';
  import { reminderGroup, type ReminderGroup } from '../lib/derive.ts';
  import { fmtTime, fmtDay, relative, isoToLocalInput, localInputToIso } from '../lib/time.ts';
  import { toggleReminder } from '../lib/actions.ts';
  import Icon from '../components/Icon.svelte';

  const ORDER: Array<[ReminderGroup, string]> = [
    ['overdue', 'Overdue'],
    ['today', 'Today'],
    ['upcoming', 'Upcoming'],
    ['done', 'Done'],
  ];
  const groups = $derived.by(() => {
    const now = new Date(store.now);
    const g: Record<ReminderGroup, Reminder[]> = { overdue: [], today: [], upcoming: [], done: [] };
    for (const r of store.reminders) g[reminderGroup(r, now)].push(r);
    g.done = g.done.reverse().slice(0, 30);
    return g;
  });
  /** Long groups render in pages of PAGE rows (a kiosk can accumulate hundreds). */
  const PAGE = 100;
  let shown = $state<Record<ReminderGroup, number>>({ overdue: PAGE, today: PAGE, upcoming: PAGE, done: PAGE });

  let quick = $state('');
  let manual = $state(false);
  let mText = $state('');
  let mDue = $state(isoToLocalInput(new Date(Date.now() + 3600_000).toISOString()));
  let mRepeat = $state<'' | NonNullable<Reminder['repeat']>>('');
  let busy = $state(false);

  function addQuick(e: Event) {
    e.preventDefault();
    const t = quick.trim();
    if (!t) return;
    quick = '';
    const text = /^remind/i.test(t) ? t : `Remind me ${/^(to|about|at|in|on|tomorrow|tonight)\b/i.test(t) ? '' : 'to '}${t}`;
    void store.command(text).then((tmp) => router.go('/commands/' + tmp));
  }

  async function addManual(e: Event) {
    e.preventDefault();
    if (!mText.trim() || !mDue) return;
    busy = true;
    try {
      const body: Partial<Reminder> = { text: mText.trim(), dueAt: localInputToIso(mDue), done: false, ...(mRepeat ? { repeat: mRepeat } : {}) };
      const r = await store.api<Reminder>('POST', '/reminders', body);
      if (r?.id) store.put('reminders', r);
      mText = '';
      manual = false;
      store.toast('success', 'Reminder added');
    } catch (err) {
      store.toast('urgent', (err as Error).message);
    } finally {
      busy = false;
    }
  }

  async function remove(r: Reminder) {
    const before = r;
    store.drop('reminders', r.id);
    try {
      const res = await store.api<{ ok?: boolean } | Approval>('DELETE', `/reminders/${r.id}`);
      // Members' deletes become an approval (SPEC rule 1): keep the reminder until it is approved.
      if (res && 'kind' in res) {
        store.put('reminders', before);
        store.put('approvals', res);
        store.toast('info', 'Delete sent for approval', { label: 'Review', run: () => router.go('/approvals/' + res.id) });
      }
    } catch (err) {
      store.put('reminders', before);
      store.toast('urgent', (err as Error).message);
    }
  }

  /** Swipe right to complete (touch & pen); transform-only so it stays at 60 fps. */
  function swipe(node: HTMLElement, r: () => Reminder) {
    let x0 = 0;
    let y0 = 0;
    let dx = 0;
    let active = false;
    let horiz: boolean | null = null;
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      x0 = e.clientX;
      y0 = e.clientY;
      dx = 0;
      active = true;
      horiz = null;
    };
    const move = (e: PointerEvent) => {
      if (!active) return;
      const mx = e.clientX - x0;
      const my = e.clientY - y0;
      if (horiz === null && Math.abs(mx) + Math.abs(my) > 8) horiz = Math.abs(mx) > Math.abs(my);
      if (!horiz) return;
      dx = Math.max(0, Math.min(140, mx));
      node.style.transform = `translateX(${dx}px)`;
      node.classList.toggle('armed', dx > 80);
    };
    const up = () => {
      if (!active) return;
      active = false;
      node.style.transition = 'transform 160ms cubic-bezier(.2,.8,.2,1)';
      node.style.transform = '';
      node.classList.remove('armed');
      setTimeout(() => (node.style.transition = ''), 170);
      if (horiz && dx > 80) void toggleReminder(r());
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    return {
      destroy() {
        node.removeEventListener('pointerdown', down);
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', up);
        node.removeEventListener('pointercancel', up);
      },
    };
  }
</script>

<div class="screen">
  <div class="screen-head">
    <h1>Reminders</h1>
    <button class="btn" onclick={() => (manual = !manual)} aria-expanded={manual}><Icon name={manual ? 'x' : 'plus'} size={18} />{manual ? 'Close' : 'Add'}</button>
  </div>

  <form class="quick" onsubmit={addQuick}>
    <Icon name="spark" size={18} />
    <input bind:value={quick} placeholder="“Call the caterer tomorrow at 10”" aria-label="Add a reminder in plain words" enterkeyhint="done" />
    <button class="btn sm primary" type="submit" disabled={!quick.trim()}>Add</button>
  </form>

  {#if manual}
    <form class="manual card" onsubmit={addManual}>
      <label class="field"><span>Reminder</span><input class="input" bind:value={mText} placeholder="Send invoice to Brightline" required /></label>
      <div class="two">
        <label class="field"><span>When</span><input class="input" type="datetime-local" bind:value={mDue} required /></label>
        <label class="field">
          <span>Repeat</span>
          <select class="input" bind:value={mRepeat}>
            <option value="">Never</option>
            <option value="daily">Daily</option>
            <option value="weekdays">Weekdays</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </label>
      </div>
      <button class="btn primary" type="submit" disabled={busy || !mText.trim()}>Save reminder</button>
    </form>
  {/if}

  {#each ORDER as [k, label] (k)}
    {#if groups[k].length}
      <section class="grp">
        <div class="section-head"><h2 class:od={k === 'overdue'}>{label} · {groups[k].length}</h2></div>
        <ul class="card list">
          {#each groups[k].slice(0, shown[k]) as r (r.id)}
            <li class="wrap">
              <span class="under" aria-hidden="true"><Icon name="check" size={18} stroke={2.4} /></span>
              <div class="row rem" class:done={r.done} use:swipe={() => r}>
                <button class="chk press" class:on={r.done} aria-pressed={r.done} aria-label={r.done ? 'Mark not done' : 'Mark done'} onclick={() => toggleReminder(r)}>
                  {#if r.done}<Icon name="check" size={14} stroke={2.6} />{/if}
                </button>
                <span class="grow">
                  <span class="title clamp-2">{r.text}</span>
                  <span class="sub" class:od={k === 'overdue'}>
                    {k === 'today' || k === 'overdue' ? fmtTime(r.dueAt) : fmtDay(r.dueAt) + ' · ' + fmtTime(r.dueAt)}
                    {#if !r.done} · {relative(r.dueAt, store.now)}{/if}
                    {#if r.repeat} · <Icon name="refresh" size={12} /> {r.repeat}{/if}
                    {#if r.eventId && store.db.events[r.eventId]} · {store.db.events[r.eventId].title}{/if}
                  </span>
                </span>
                <button class="btn icon-only ghost del" aria-label="Delete reminder" onclick={() => remove(r)}><Icon name="trash" size={17} /></button>
              </div>
            </li>
          {/each}
        </ul>
        {#if groups[k].length > shown[k]}
          <button class="btn ghost sm more press" onclick={() => (shown[k] += PAGE)}>Show {Math.min(PAGE, groups[k].length - shown[k])} more</button>
        {/if}
      </section>
    {/if}
  {/each}

  {#if !store.reminders.length}
    <div class="card empty"><Icon name="bell" size={30} />No reminders. Type one above — in plain words.</div>
  {/if}
</div>

<style>
  .more {
    margin-top: 10px;
  }
  .quick {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 6px 4px 14px;
    border-radius: var(--r);
    border: 1px dashed var(--line-2);
    color: var(--accent);
    margin-bottom: 16px;
  }
  .quick input {
    flex: 1;
    min-width: 0;
    min-height: 46px;
    border: 0;
    background: transparent;
    font-size: 16px;
  }
  .quick input::placeholder {
    color: var(--text-3);
  }
  .manual {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-bottom: 18px;
    animation: fade-up var(--med) var(--ease);
  }
  .two {
    display: grid;
    grid-template-columns: 1fr;
    gap: 12px;
  }
  .grp {
    margin-top: 18px;
  }
  .od {
    color: var(--urgent) !important;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow: hidden;
  }
  .wrap {
    position: relative;
    border-bottom: 1px solid var(--line);
  }
  .wrap:last-child {
    border-bottom: 0;
  }
  .under {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    padding-left: 22px;
    background: var(--success-soft);
    color: var(--success);
  }
  .rem {
    position: relative;
    background: var(--surface);
    border-bottom: 0;
    touch-action: pan-y;
  }
  .rem:active {
    transform: none;
  }
  .grow {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sub {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    font-size: var(--t-xs) !important;
  }
  .rem.done .title {
    text-decoration: line-through;
    color: var(--text-3);
  }
  .chk {
    width: 28px;
    height: 28px;
    border-radius: 50%;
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
    background: var(--accent);
    border-color: var(--accent);
  }
  .del {
    color: var(--text-3);
    opacity: 0.7;
  }
  @media (min-width: 600px) {
    .two {
      grid-template-columns: 2fr 1fr;
    }
  }
</style>
