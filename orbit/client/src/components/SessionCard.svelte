<script lang="ts">
  import type { AgentSession } from '../../../shared/protocol.ts';
  import { SESSION_TONE } from '../lib/labels.ts';
  import { relative } from '../lib/time.ts';
  import { store } from '../lib/store.svelte.ts';
  import Icon from './Icon.svelte';

  let { session, compact = false }: { session: AgentSession; compact?: boolean } = $props();
  const active = $derived(session.state === 'running' || session.state === 'starting');
  const lines = $derived(session.recent.slice(compact ? -1 : -3));
</script>

<a class="sc press" class:compact href={'#/sessions/' + session.id}>
  <div class="top">
    <span class="src" title={session.source}><Icon name={session.source === 'claude-code' ? 'terminal' : 'sessions'} size={16} /></span>
    <span class="t clamp-1">{session.title}</span>
    <span class="pill {SESSION_TONE[session.state]}">
      {#if active}<span class="dot accent pulse"></span>{/if}{session.state}
    </span>
  </div>
  {#if lines.length}
    <ul class="lines">
      {#each lines as l, i (i)}
        <li class="clamp-1" class:last={i === lines.length - 1}>{l}</li>
      {/each}
    </ul>
  {/if}
  <div class="foot faint">
    <span>{relative(session.updatedAt, store.now)}</span>
    {#if session.costUsd != null}<span class="num">${session.costUsd.toFixed(2)}</span>{/if}
  </div>
</a>

<style>
  .sc {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
    color: var(--text);
    min-width: 0;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .src {
    color: var(--text-3);
    display: flex;
  }
  .t {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    font-size: var(--t-sm);
  }
  .lines {
    list-style: none;
    margin: 0;
    padding: 0 0 0 10px;
    border-left: 2px solid var(--line-2);
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--t-xs);
    color: var(--text-3);
    font-family: var(--mono);
  }
  .lines li.last {
    color: var(--text-2);
  }
  .foot {
    display: flex;
    justify-content: space-between;
    font-size: var(--t-2xs);
  }
</style>
