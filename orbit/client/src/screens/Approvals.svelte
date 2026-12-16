<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { APPROVAL_ICON, APPROVAL_STATE_TONE } from '../lib/labels.ts';
  import { relative } from '../lib/time.ts';
  import Icon from '../components/Icon.svelte';
  import ApprovalCard from '../components/ApprovalCard.svelte';
  import BackHead from '../components/BackHead.svelte';

  let { id }: { id?: string } = $props();

  let tab = $state<'pending' | 'history'>('pending');
  const pending = $derived(store.pendingApprovals);
  const history = $derived(store.approvals.filter((a) => a.state !== 'pending').slice(0, 100));
  const list = $derived(tab === 'pending' ? pending : history);
  const selected = $derived(id ? store.db.approvals[id] : undefined);
</script>

<div class="screen ap-screen" class:has-detail={!!id}>
  <div class="master">
    <div class="screen-head">
      <h1>Approvals</h1>
    </div>
    <p class="lede muted">Orbit prepares — you decide. Nothing goes out until you approve it.</p>
    <div class="chips" role="tablist">
      <button class="chip" role="tab" aria-selected={tab === 'pending'} aria-pressed={tab === 'pending'} onclick={() => (tab = 'pending')}>
        Pending{#if pending.length}<span class="badge">{pending.length}</span>{/if}
      </button>
      <button class="chip" role="tab" aria-selected={tab === 'history'} aria-pressed={tab === 'history'} onclick={() => (tab = 'history')}>History</button>
    </div>

    {#if list.length}
      <div class="card list">
        {#each list as a (a.id)}
          <a class="row ap-row" href={'#/approvals/' + a.id} aria-current={a.id === id ? 'true' : undefined}>
            <span class="kind"><Icon name={APPROVAL_ICON[a.kind]} size={18} /></span>
            <span class="grow">
              <span class="title clamp-1">{a.title}</span>
              <span class="sub clamp-2">{a.editableText || a.summary}</span>
            </span>
            <span class="side">
              <span class="meta">{relative(a.createdAt, store.now)}</span>
              {#if a.state !== 'pending'}<span class="pill {APPROVAL_STATE_TONE[a.state]}">{a.state}</span>{/if}
            </span>
          </a>
        {/each}
      </div>
    {:else}
      <div class="card empty">
        <Icon name="approvals" size={30} />
        {tab === 'pending' ? 'You’re all caught up.' : 'No decisions yet.'}
      </div>
    {/if}
  </div>

  {#if id}
    <div class="detail">
      <div class="only-narrow"><BackHead title="Approval" fallback="/approvals" /></div>
      {#if selected}
        {#key selected.id}
          <ApprovalCard approval={selected} mode="full" />
        {/key}
      {:else}
        <div class="empty">This approval no longer exists.</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .lede {
    font-size: var(--t-sm);
    margin: -8px 0 16px;
  }
  .chips {
    margin-bottom: 16px;
  }
  .chip .badge {
    margin-left: 2px;
  }
  .ap-row {
    align-items: flex-start;
    gap: 12px;
  }
  .ap-row[aria-current='true'] {
    background: var(--surface-2);
  }
  .kind {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: var(--accent-soft);
    color: var(--accent);
    display: grid;
    place-items: center;
    flex: none;
  }
  .grow {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .side {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
  }
  .has-detail .master {
    display: none;
  }
  @media (min-width: 1240px) {
    .ap-screen.has-detail {
      display: grid;
      grid-template-columns: minmax(300px, 380px) minmax(0, 1fr);
      gap: var(--s7);
      max-width: 1200px;
      align-items: start;
    }
    .has-detail .master {
      display: block;
    }
    .only-narrow {
      display: none;
    }
    .detail {
      padding-top: 60px;
    }
  }
</style>
