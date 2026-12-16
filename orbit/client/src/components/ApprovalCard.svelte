<script lang="ts">
  import type { Approval } from '../../../shared/protocol.ts';
  import { decide, DESTRUCTIVE_KINDS } from '../lib/actions.ts';
  import { APPROVAL_ICON, APPROVAL_STATE_TONE, APPROVAL_VERB } from '../lib/labels.ts';
  import { relative } from '../lib/time.ts';
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import Icon from './Icon.svelte';

  let { approval, mode = 'compact' }: { approval: Approval; mode?: 'compact' | 'full' } = $props();

  const destructive = $derived(DESTRUCTIVE_KINDS.has(approval.kind));
  const pending = $derived(approval.state === 'pending');
  let edited = $state<string | null>(null);
  const text = $derived(edited ?? approval.editableText ?? '');
  let confirming = $state(false);
  let busy = $state(false);
  // Decisions are not queued offline: they must reach the hub now (or visibly not at all).
  const offline = $derived(store.conn !== 'live' && !store.demo);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;

  const details = $derived.by(() => {
    const p = approval.payload ?? {};
    const out: Array<[string, string]> = [];
    for (const k of ['to', 'subject', 'command', 'deviceName', 'title', 'start', 'end', 'url']) {
      const v = p[k];
      if (typeof v === 'string' && v) out.push([k, v]);
    }
    // Device actions keep what will be sent under payload.args — show exactly that.
    const args = p.args && typeof p.args === 'object' ? (p.args as Record<string, unknown>) : {};
    for (const k of ['command', 'url', 'text']) {
      const v = args[k];
      if (typeof v === 'string' && v && !out.some(([x]) => x === k)) out.push([k, v]);
    }
    if (typeof p.deviceId === 'string') {
      const d = store.get('devices', p.deviceId);
      if (d) out.push(['device', d.name]);
    }
    return out;
  });

  async function act(decision: 'approve' | 'reject') {
    if (decision === 'approve' && destructive && !confirming) {
      confirming = true;
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => (confirming = false), 4000);
      return;
    }
    confirming = false;
    busy = true;
    await decide(approval, decision, approval.editableText !== undefined ? text : undefined);
    busy = false;
    edited = null;
  }
</script>

{#if mode === 'compact'}
  <article class="ap compact" class:done={!pending}>
    <a class="top press" href={'#/approvals/' + approval.id}>
      <span class="kind"><Icon name={APPROVAL_ICON[approval.kind]} size={18} /></span>
      <span class="grow">
        <span class="title clamp-1">{approval.title}</span>
        <span class="sum clamp-2">{approval.editableText || approval.summary}</span>
      </span>
    </a>
    {#if pending}
      <div class="acts">
        {#if destructive || approval.kind === 'agent_session'}
          <a class="btn sm block" href={'#/approvals/' + approval.id}>Review</a>
        {:else}
          <button class="btn sm ghost" disabled={busy || offline} title={offline ? 'Reconnect to decide' : undefined} onclick={() => act('reject')}>Reject</button>
          <button class="btn sm primary grow" disabled={busy || offline} title={offline ? 'Reconnect to decide' : undefined} onclick={() => act('approve')}>
            <Icon name="check" size={16} stroke={2.2} />{APPROVAL_VERB[approval.kind]}
          </button>
        {/if}
      </div>
    {:else}
      <span class="pill {APPROVAL_STATE_TONE[approval.state]}">{approval.state}</span>
    {/if}
  </article>
{:else}
  <article class="ap full">
    <header>
      <span class="kind lg"><Icon name={APPROVAL_ICON[approval.kind]} size={22} /></span>
      <div class="grow">
        <h1 class="ftitle">{approval.title}</h1>
        <p class="faint meta">
          Requested by {approval.requestedBy} · {relative(approval.createdAt, store.now)}
        </p>
      </div>
      <span class="pill {APPROVAL_STATE_TONE[approval.state]}">{approval.state}</span>
    </header>

    <section class="preview">
      <h2 class="lbl">What will happen</h2>
      <p class="summary">{approval.summary}</p>
      {#if details.length}
        <dl>
          {#each details as [k, v] (k)}
            <dt>{k}</dt>
            <dd class:mono={k === 'command'}>{v}</dd>
          {/each}
        </dl>
      {/if}
    </section>

    {#if approval.editableText !== undefined}
      <section>
        <label class="field">
          <span>{pending ? (approval.kind === 'run_on_device' ? 'Exactly what will be sent — edit before approving' : 'Message — edit before sending') : approval.kind === 'run_on_device' ? 'Sent' : 'Message'}</span>
          {#if pending}
            <textarea class="input msg" rows="6" value={text} oninput={(e) => (edited = e.currentTarget.value)}></textarea>
          {:else}
            <div class="sent">{approval.editableText}</div>
          {/if}
        </label>
        {#if pending && edited !== null && edited !== approval.editableText}
          <button class="reset press" onclick={() => (edited = null)}>Reset to draft</button>
        {/if}
      </section>
    {/if}

    {#if approval.result}
      <p class="result pill {approval.state === 'failed' ? 'urgent' : 'success'}">{approval.result}</p>
    {/if}

    {#if approval.commandId}
      <button class="link press" onclick={() => router.go('/commands/' + approval.commandId)}>
        <Icon name="spark" size={16} /> View the command that prepared this
      </button>
    {/if}

    {#if pending}
      <div class="decide">
        <button class="btn" disabled={busy || offline} title={offline ? 'Reconnect to decide' : undefined} onclick={() => act('reject')}><Icon name="x" size={18} />Reject</button>
        <button class="btn grow" class:primary={!confirming && !destructive} class:danger={destructive} disabled={busy || offline || (approval.editableText !== undefined && !text.trim())} title={offline ? 'Reconnect to decide' : undefined} onclick={() => act('approve')}>
          <Icon name={destructive ? 'alert' : 'check'} size={18} stroke={2.2} />
          {confirming ? 'Tap again to confirm' : APPROVAL_VERB[approval.kind]}
        </button>
      </div>
    {/if}
  </article>
{/if}

<style>
  .ap.compact {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
  }
  .ap.compact.done {
    opacity: 0.6;
  }
  .top {
    display: flex;
    gap: 12px;
    color: inherit;
    align-items: flex-start;
  }
  .grow {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .kind {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--accent-soft);
    color: var(--accent);
    display: grid;
    place-items: center;
    flex: none;
  }
  .kind.lg {
    width: 48px;
    height: 48px;
    border-radius: 14px;
  }
  .title {
    font-weight: 600;
    font-size: var(--t-sm);
  }
  .sum {
    font-size: var(--t-xs);
    color: var(--text-2);
    margin-top: 2px;
    line-height: 1.45;
  }
  .acts {
    display: flex;
    gap: 8px;
  }
  .acts .grow {
    flex-direction: row;
  }

  .ap.full {
    display: flex;
    flex-direction: column;
    gap: var(--s5);
  }
  header {
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }
  .ftitle {
    font-size: var(--t-lg);
  }
  .meta {
    font-size: var(--t-xs);
    margin-top: 4px;
  }
  .preview {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
    padding: var(--s4);
  }
  .lbl {
    font-size: var(--t-2xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
    margin-bottom: 6px;
  }
  .summary {
    line-height: 1.55;
    white-space: pre-wrap;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 14px;
    margin: 12px 0 0;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    font-size: var(--t-sm);
  }
  dt {
    color: var(--text-3);
    text-transform: capitalize;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .msg {
    min-height: 150px;
  }
  .sent {
    white-space: pre-wrap;
    padding: 12px 14px;
    border-radius: var(--r-sm);
    background: var(--bg-2);
    border: 1px solid var(--line);
  }
  .reset,
  .link {
    color: var(--accent);
    font-size: var(--t-sm);
    font-weight: 600;
    min-height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    align-self: flex-start;
  }
  .result {
    align-self: flex-start;
    text-transform: none;
    letter-spacing: 0;
    height: auto;
    padding: 6px 10px;
  }
  .decide {
    display: flex;
    gap: 10px;
    position: sticky;
    bottom: 0;
    padding: 12px 0 4px;
    background: linear-gradient(transparent, var(--bg) 30%);
  }
  .decide .btn {
    min-height: 50px;
    font-size: var(--t-base);
  }
  .decide .grow {
    flex-direction: row;
  }
</style>
