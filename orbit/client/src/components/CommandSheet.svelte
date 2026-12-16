<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { renderMarkdown, streamRenderer } from '../lib/markdown.ts';
  import { COMMAND_LABEL, COMMAND_TONE, isRunning } from '../lib/labels.ts';
  import { fmtTime } from '../lib/time.ts';
  import Sheet from './Sheet.svelte';
  import Icon from './Icon.svelte';
  import ApprovalCard from './ApprovalCard.svelte';
  import type { CommandStep } from '../../../shared/protocol.ts';

  let { id }: { id: string } = $props();

  const cmd = $derived(store.resolveCommand(id));
  // Once the hub acks an optimistic command, point the URL at the real id.
  $effect(() => {
    const real = store.aliases[id];
    if (real && store.db.commands[real]) router.go('/commands/' + real, true);
  });

  const running = $derived(cmd ? isRunning(cmd) : false);
  // While streaming only the open tail block re-renders; the full answer renders once at the end.
  const stream = streamRenderer();
  const parts = $derived(cmd && running ? stream(cmd.answer) : { head: '', tail: '' });
  const html = $derived(cmd && !running ? renderMarkdown(cmd.answer) : '');
  const failed = $derived(cmd?.state === 'error' && cmd.id.startsWith('tmp-'));

  async function retry() {
    if (!cmd) return;
    const tmp = await store.retryCommand(cmd);
    router.go('/commands/' + tmp, true);
  }
  const approvals = $derived(cmd ? cmd.approvalIds.map((a) => store.db.approvals[a]).filter(Boolean) : []);
  const session = $derived(cmd?.sessionId ? store.db.sessions[cmd.sessionId] : undefined);

  const STEP_ICON: Record<CommandStep['kind'], 'spark' | 'bolt' | 'check' | 'info' | 'alert'> = {
    thought: 'spark',
    tool: 'bolt',
    result: 'check',
    text: 'info',
    error: 'alert',
  };

  function close() {
    router.back('/');
  }

  async function cancel() {
    if (!cmd || cmd.id.startsWith('tmp-')) return;
    try {
      const res = await store.api<typeof cmd>('POST', `/command/${cmd.id}/cancel`);
      if (res?.id) store.put('commands', res);
    } catch (e) {
      store.toast('urgent', (e as Error).message);
    }
  }
</script>

<Sheet onclose={close} side label="Command">
  {#snippet header()}
    <div class="hd">
      <div class="state">
        <span class="pill {cmd ? COMMAND_TONE[cmd.state] : ''}">
          {#if running}<span class="dot accent pulse"></span>{/if}
          {cmd ? COMMAND_LABEL[cmd.state] : 'Loading'}
        </span>
        {#if cmd}<span class="faint t">{fmtTime(cmd.createdAt)}</span>{/if}
      </div>
      <h2 class="q">{cmd?.text ?? '…'}</h2>
    </div>
  {/snippet}

  {#if !cmd}
    <div class="empty">This command is no longer available.</div>
  {:else}
    {#if cmd.steps.length}
      <ol class="steps" aria-label="Steps">
        {#each cmd.steps as s, i (i)}
          <li class={s.kind}>
            <span class="si"><Icon name={STEP_ICON[s.kind]} size={14} stroke={2} /></span>
            <span class="sl">
              {s.label}
              {#if s.detail}<span class="sd clamp-2">{s.detail}</span>{/if}
            </span>
          </li>
        {/each}
      </ol>
    {:else if running}
      <div class="thinking"><span class="bar1"></span><span class="bar2"></span><span class="bar3"></span></div>
    {/if}

    {#if cmd.answer}
      {#if running}
        <div class="md answer streaming">{@html parts.head}{@html parts.tail}</div>
      {:else}
        <div class="md answer">{@html html}</div>
      {/if}
    {/if}
    <!-- Announce the outcome once, not every streamed token. -->
    <p class="sr-only" aria-live="polite">{cmd.state === 'done' ? 'Answer ready' : cmd.state === 'error' ? 'Command failed' : ''}</p>

    {#if failed}
      <button class="btn primary sm retry press" onclick={retry}><Icon name="refresh" size={16} />Retry</button>
    {/if}

    {#if approvals.length}
      <div class="aps">
        <h3 class="lbl">Waiting for you</h3>
        {#each approvals as a (a.id)}
          <ApprovalCard approval={a} />
        {/each}
      </div>
    {/if}

    {#if session}
      <a class="sess press card" href={'#/sessions/' + session.id}>
        <Icon name="sessions" />
        <span class="grow">
          <span class="clamp-1 st">{session.title}</span>
          <span class="faint clamp-1 ss">{session.recent.at(-1) ?? session.goal}</span>
        </span>
        <Icon name="chevron" size={18} />
      </a>
    {/if}

    {#if running && !cmd.id.startsWith('tmp-')}
      <button class="btn ghost sm cancel" onclick={cancel}><Icon name="stop" size={16} />Stop</button>
    {/if}
  {/if}
</Sheet>

<style>
  .hd {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 4px;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .t {
    font-size: var(--t-xs);
  }
  .q {
    font-size: var(--t-lg);
    font-weight: 620;
    line-height: 1.3;
    letter-spacing: -0.01em;
  }
  .steps {
    list-style: none;
    margin: 6px 0 18px;
    padding: 0;
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .steps li {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 5px 0;
    font-size: var(--t-sm);
    color: var(--text-2);
    position: relative;
    animation: fade-up var(--med) var(--ease);
  }
  .steps li:not(:last-child)::before {
    content: '';
    position: absolute;
    left: 11px;
    top: 28px;
    bottom: -6px;
    width: 1px;
    background: var(--line-2);
  }
  .si {
    width: 23px;
    height: 23px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--surface-3);
    color: var(--text-2);
    flex: none;
  }
  .tool .si {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .result .si {
    color: var(--success);
    background: var(--success-soft);
  }
  .error .si {
    color: var(--urgent);
    background: var(--urgent-soft);
  }
  .sl {
    padding-top: 2px;
    display: flex;
    flex-direction: column;
  }
  .sd {
    color: var(--text-3);
    font-size: var(--t-xs);
  }
  .answer {
    padding: 2px 0 8px;
  }
  .streaming :global(> :last-child)::after {
    content: '';
    display: inline-block;
    width: 7px;
    height: 1em;
    margin-left: 3px;
    vertical-align: -2px;
    background: var(--accent);
    border-radius: 2px;
    animation: pulse 1s ease-in-out infinite;
  }
  .thinking {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 0 16px;
  }
  .thinking span {
    height: 10px;
    border-radius: 6px;
    background: var(--surface-3);
    animation: pulse 1.4s ease-in-out infinite;
  }
  .bar1 {
    width: 80%;
  }
  .bar2 {
    width: 64%;
    animation-delay: 0.15s !important;
  }
  .bar3 {
    width: 42%;
    animation-delay: 0.3s !important;
  }
  .aps {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 18px;
  }
  .lbl {
    font-size: var(--t-2xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
  }
  .sess {
    margin-top: 16px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    color: var(--text);
  }
  .grow {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .st {
    font-weight: 600;
    font-size: var(--t-sm);
  }
  .ss {
    font-size: var(--t-xs);
  }
  .cancel,
  .retry {
    margin-top: 14px;
  }
</style>
