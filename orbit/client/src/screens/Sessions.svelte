<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import type { AgentSession, Approval } from '../../../shared/protocol.ts';
  import Icon from '../components/Icon.svelte';
  import SessionCard from '../components/SessionCard.svelte';
  import Sheet from '../components/Sheet.svelte';

  const active = $derived(store.sessions.filter((s) => s.state !== 'done' && s.state !== 'stopped' && s.state !== 'error'));
  const past = $derived(store.sessions.filter((s) => s.state === 'done' || s.state === 'stopped' || s.state === 'error').slice(0, 50));
  const spend = $derived(store.sessions.reduce((n, s) => n + (s.costUsd ?? 0), 0));

  let open = $state(false);
  let title = $state('');
  let goal = $state('');
  let busy = $state(false);
  let startNow = $state(false);

  async function create(e: Event) {
    e.preventDefault();
    if (!title.trim() || !goal.trim()) return;
    busy = true;
    try {
      const res = await store.api<AgentSession | Approval>('POST', '/sessions', { title: title.trim(), goal: goal.trim(), ...(startNow ? { autoApprove: true } : {}) });
      open = false;
      title = goal = '';
      if (res && 'kind' in res) {
        store.put('approvals', res);
        store.toast('info', 'Session needs your approval to start', { label: 'Review', run: () => router.go('/approvals/' + res.id) });
      } else if (res && 'goal' in res) {
        store.put('sessions', res);
        router.go('/sessions/' + res.id);
      }
    } catch (err) {
      store.toast('urgent', (err as Error).message);
    } finally {
      busy = false;
    }
  }
</script>

<div class="screen">
  <div class="screen-head">
    <h1>Agents</h1>
    <button class="btn primary" onclick={() => (open = true)}><Icon name="plus" size={18} />New session</button>
  </div>
  <p class="lede muted">Long-running Claude sessions — builds, tests, simulations, research — from Orbit, your Mac or the cloud. <span class="num">Total spend ${spend.toFixed(2)}</span></p>

  <section>
    <div class="section-head"><h2>Active · {active.length}</h2></div>
    {#if active.length}
      <div class="grid">
        {#each active as s (s.id)}<SessionCard session={s} />{/each}
      </div>
    {:else}
      <div class="card empty"><Icon name="sessions" size={30} />No agents running. Start one, or ask Orbit to “run a simulation of…”.</div>
    {/if}
  </section>

  {#if past.length}
    <section class="past">
      <div class="section-head"><h2>Finished</h2></div>
      <div class="grid">
        {#each past as s (s.id)}<SessionCard session={s} compact />{/each}
      </div>
    </section>
  {/if}
</div>

{#if open}
  <Sheet title="New agent session" onclose={() => (open = false)}>
    <form class="form" onsubmit={create}>
      <label class="field"><span>Title</span><input class="input" bind:value={title} placeholder="Seating plan for dealer meet" required /></label>
      <label class="field">
        <span>Goal</span>
        <textarea class="input" rows="5" bind:value={goal} placeholder="What should the agent do? Include inputs, constraints and what “done” looks like." required></textarea>
      </label>
      <label class="check">
        <input type="checkbox" bind:checked={startNow} />
        <span>Start now — I approve the cost <span class="faint">(owner only; otherwise it waits in Approvals)</span></span>
      </label>
      <button class="btn primary block" type="submit" disabled={busy || !title.trim() || !goal.trim()}>{busy ? 'Starting…' : 'Start session'}</button>
    </form>
  </Sheet>
{/if}

<style>
  .lede {
    font-size: var(--t-sm);
    margin: -8px 0 22px;
  }
  .grid {
    display: grid;
    gap: 10px;
  }
  .past {
    margin-top: var(--s6);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .check {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    font-size: var(--t-sm);
    min-height: 44px;
    line-height: 1.45;
  }
  .check input {
    width: 20px;
    height: 20px;
    margin: 0;
    accent-color: var(--accent);
    flex: none;
  }
  @media (min-width: 760px) {
    .grid {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
