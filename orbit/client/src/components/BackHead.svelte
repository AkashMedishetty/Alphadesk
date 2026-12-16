<script lang="ts">
  import type { Snippet } from 'svelte';
  import { router } from '../lib/router.svelte.ts';
  import Icon from './Icon.svelte';
  let { title, fallback = '/', actions, sub }: { title: string; fallback?: string; actions?: Snippet; sub?: string } = $props();
</script>

<div class="screen-head">
  <button class="btn icon-only ghost back press" aria-label="Back" onclick={() => router.back(fallback)}><Icon name="back" size={22} /></button>
  <div class="tt">
    <h1 class="clamp-2">{title}</h1>
    {#if sub}<p class="faint sub clamp-1">{sub}</p>{/if}
  </div>
  {#if actions}{@render actions()}{/if}
</div>

<style>
  .back {
    margin-left: -10px;
    flex: none;
  }
  .tt {
    flex: 1;
    min-width: 0;
  }
  .tt h1 {
    font-size: var(--t-lg);
    line-height: 1.25;
  }
  .sub {
    font-size: var(--t-xs);
    margin-top: 2px;
  }
  @media (min-width: 900px) {
    .tt h1 {
      font-size: var(--t-xl);
    }
  }
</style>
