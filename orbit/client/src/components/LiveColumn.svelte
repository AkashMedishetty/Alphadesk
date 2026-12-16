<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { COMMAND_LABEL, COMMAND_TONE, isRunning } from '../lib/labels.ts';
  import { relative } from '../lib/time.ts';
  import ApprovalCard from './ApprovalCard.svelte';
  import SessionCard from './SessionCard.svelte';
  import ConnPill from './ConnPill.svelte';
  import Icon from './Icon.svelte';

  const approvals = $derived(store.pendingApprovals.slice(0, 4));
  const sessions = $derived(store.sessions.filter((s) => s.state !== 'done' && s.state !== 'stopped').slice(0, 4));
  const commands = $derived(store.commands.slice(0, 4));
</script>

<div class="livecol">
  <div class="top">
    <span class="h">Live</span>
    {#if store.mockAI && !store.demo}<span class="pill accent" title="The hub is running without an API key — answers are simulated">Demo AI</span>{/if}
    <ConnPill />
  </div>

  {#if router.section !== 'approvals'}
  <section>
    <div class="section-head">
      <h2>Needs approval{store.pendingApprovals.length ? ` · ${store.pendingApprovals.length}` : ''}</h2>
      {#if store.pendingApprovals.length > approvals.length}<a href="#/approvals">All</a>{/if}
    </div>
    {#if approvals.length}
      <div class="stack-s">
        {#each approvals as a (a.id)}
          <ApprovalCard approval={a} />
        {/each}
      </div>
    {:else}
      <p class="none"><Icon name="check" size={16} /> Nothing waiting on you</p>
    {/if}
  </section>
  {/if}

  <section>
    <div class="section-head">
      <h2>Agents</h2>
      <a href="#/sessions">All</a>
    </div>
    {#if sessions.length}
      <div class="stack-s">
        {#each sessions as s (s.id)}
          <SessionCard session={s} compact />
        {/each}
      </div>
    {:else}
      <p class="none">No agents running</p>
    {/if}
  </section>

  {#if commands.length}
    <section>
      <div class="section-head"><h2>Recent commands</h2></div>
      <div class="cmds">
        {#each commands as c (c.id)}
          <a class="cmd press" href={'#/commands/' + c.id}>
            <span class="dot" class:accent={isRunning(c)} class:pulse={isRunning(c)} class:warn={c.state === 'waiting_approval'} class:live={c.state === 'done'} class:urgent={c.state === 'error'}></span>
            <span class="ct clamp-1">{c.text}</span>
            <span class="faint cm" title={COMMAND_LABEL[c.state]}>{isRunning(c) ? COMMAND_LABEL[c.state] : relative(c.createdAt, store.now)}</span>
          </a>
        {/each}
      </div>
    </section>
  {/if}
</div>

<style>
  .livecol {
    padding: calc(18px + var(--safe-t)) 16px 24px;
    display: flex;
    flex-direction: column;
    gap: 26px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
  }
  .h {
    flex: 1;
    font-weight: 700;
    font-size: var(--t-md);
    letter-spacing: -0.01em;
  }
  .stack-s {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .none {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-3);
    font-size: var(--t-sm);
  }
  .cmds {
    display: flex;
    flex-direction: column;
  }
  .cmd {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    color: var(--text-2);
    font-size: var(--t-sm);
  }
  .ct {
    flex: 1;
    min-width: 0;
  }
  .cm {
    font-size: var(--t-2xs);
    white-space: nowrap;
  }
  @media (hover: hover) {
    .cmd:hover .ct {
      color: var(--text);
    }
  }
</style>
