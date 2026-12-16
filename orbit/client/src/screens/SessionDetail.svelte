<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import type { AgentSession, SessionLogLine } from '../../../shared/protocol.ts';
  import { SESSION_TONE } from '../lib/labels.ts';
  import { fmtTime } from '../lib/time.ts';
  import Icon from '../components/Icon.svelte';
  import BackHead from '../components/BackHead.svelte';

  let { id }: { id: string } = $props();
  const MAX = 400;

  const s = $derived(store.db.sessions[id]);
  const active = $derived(s ? s.state === 'running' || s.state === 'starting' || s.state === 'waiting' || s.state === 'idle' : false);

  let lines = $state.raw<SessionLogLine[]>([]);
  let loading = $state(true);
  let text = $state('');
  let logEl: HTMLElement | undefined = $state();
  let stick = true;

  // Fetch history, then follow live lines (deduped by time+text).
  $effect(() => {
    const sid = id;
    let alive = true;
    lines = [];
    loading = true;
    const seen = new Set<string>();
    const key = (l: SessionLogLine) => l.at + '|' + l.kind + '|' + l.text;
    const add = (batch: SessionLogLine[]) => {
      const fresh = batch.filter((l) => !seen.has(key(l)));
      if (!fresh.length) return;
      for (const l of fresh) seen.add(key(l));
      lines = [...lines, ...fresh].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-MAX);
    };
    const unsub = store.subscribeSession(sid, (l) => alive && add([l]));
    store
      .api<SessionLogLine[]>('GET', `/sessions/${sid}/log`)
      .then((h) => alive && add(Array.isArray(h) ? h : []))
      .catch(() => {})
      .finally(() => alive && (loading = false));
    return () => {
      alive = false;
      unsub();
    };
  });

  // Auto-scroll to the newest line unless the user scrolled up.
  $effect(() => {
    void lines.length;
    if (logEl && stick) requestAnimationFrame(() => logEl && (logEl.scrollTop = logEl.scrollHeight));
  });
  function onScroll() {
    if (!logEl) return;
    stick = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
  }

  async function send(e: Event) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    text = '';
    try {
      await store.api('POST', `/sessions/${id}/message`, { text: t });
    } catch (err) {
      text = t;
      store.toast('urgent', (err as Error).message);
    }
  }

  async function stop() {
    if (!s) return;
    await store.optimistic('sessions', id, { state: 'stopped' }, () => store.api<AgentSession>('POST', `/sessions/${id}/stop`), 'Could not stop session');
  }

  const SOURCE: Record<AgentSession['source'], string> = { orbit: 'Orbit agent', 'claude-code': 'Claude Code', external: 'External' };
  const KIND_LABEL: Record<SessionLogLine['kind'], string> = { status: '•', text: '›', tool: '⚙', tool_result: '↳', error: '!', user: 'you' };
</script>

<div class="screen sd">
  <BackHead title={s?.title ?? 'Session'} sub={s ? `${SOURCE[s.source]} · ${s.costUsd != null ? '$' + s.costUsd.toFixed(2) : ''}` : undefined} fallback="/sessions">
    {#snippet actions()}
      {#if s}<span class="pill {SESSION_TONE[s.state]}">{#if s.state === 'running'}<span class="dot accent pulse"></span>{/if}{s.state}</span>{/if}
    {/snippet}
  </BackHead>

  {#if s}
    <p class="goal muted">{s.goal}</p>
    <div class="acts">
      {#if s.url}
        <a class="btn" href={s.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={16} />Open elsewhere</a>
      {/if}
      {#if active}
        <button class="btn danger" onclick={stop}><Icon name="stop" size={16} />Stop</button>
      {/if}
    </div>

    <div class="log card" bind:this={logEl} onscroll={onScroll} role="log" aria-live="polite" aria-label="Session log">
      {#if loading && !lines.length}
        <p class="faint pad">Loading log…</p>
      {:else if !lines.length}
        <p class="faint pad">No output yet.</p>
      {/if}
      {#each lines as l, i (i)}
        <div class="ln {l.kind}">
          <span class="lt num">{fmtTime(l.at)}</span>
          <span class="lk">{KIND_LABEL[l.kind]}</span>
          <span class="lx">{l.text}</span>
        </div>
      {/each}
    </div>

    {#if active}
      <form class="sendbox" onsubmit={send}>
        <input class="input" bind:value={text} placeholder="Message this agent…" aria-label="Message this agent" enterkeyhint="send" />
        <button class="btn primary icon-only" type="submit" aria-label="Send" disabled={!text.trim()}><Icon name="send" size={18} stroke={2.2} /></button>
      </form>
    {/if}
  {:else}
    <div class="empty">Session not found.</div>
  {/if}
</div>

<style>
  .sd {
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-width: 900px;
  }
  .sd :global(.screen-head) {
    margin-bottom: 0;
  }
  .goal {
    font-size: var(--t-sm);
    line-height: 1.5;
  }
  .acts {
    display: flex;
    gap: 8px;
  }
  .log {
    background: var(--bg-2);
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.55;
    padding: 10px 0;
    height: min(56vh, 560px);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .pad {
    padding: 4px 14px;
  }
  .ln {
    display: grid;
    grid-template-columns: 62px 26px 1fr;
    padding: 2px 14px;
    color: var(--text-2);
  }
  .lt {
    color: var(--text-3);
    font-size: 11px;
    padding-top: 1px;
  }
  .lk {
    color: var(--text-3);
    text-align: center;
  }
  .lx {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .ln.tool .lx {
    color: var(--accent);
  }
  .ln.error .lx,
  .ln.error .lk {
    color: var(--urgent);
  }
  .ln.user .lx {
    color: var(--text);
    font-weight: 600;
  }
  .ln.user .lk {
    color: var(--accent);
    font-size: 10px;
  }
  .ln.status .lx {
    color: var(--text-3);
    font-style: italic;
  }
  .sendbox {
    display: flex;
    gap: 8px;
  }
  .sendbox .btn {
    height: 46px;
    width: 46px;
  }
</style>
