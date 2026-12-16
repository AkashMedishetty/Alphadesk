<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let {
    title,
    onclose,
    children,
    header,
    side = false,
    label,
  }: { title?: string; onclose: () => void; children: Snippet; header?: Snippet; side?: boolean; label?: string } = $props();

  let panel: HTMLElement | undefined = $state();

  $effect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panel?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onclose();
      }
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      prev?.focus?.({ preventScroll: true });
    };
  });
</script>

<div class="overlay" class:side role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="panel" bind:this={panel} role="dialog" aria-modal="true" aria-label={label ?? title} tabindex="-1">
    <div class="grab" aria-hidden="true"></div>
    <div class="head">
      {#if header}{@render header()}{:else}<h2>{title}</h2>{/if}
      <button class="btn icon-only ghost close" aria-label="Close" onclick={onclose}><Icon name="x" /></button>
    </div>
    <div class="body">
      {@render children()}
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: var(--overlay);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    animation: fade var(--med) var(--ease);
  }
  .panel {
    width: 100%;
    max-height: 90%;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-radius: var(--r-lg) var(--r-lg) 0 0;
    box-shadow: var(--shadow-pop);
    padding-bottom: var(--safe-b);
    animation: up var(--med) var(--ease);
    outline: none;
  }
  .grab {
    width: 36px;
    height: 4px;
    border-radius: 4px;
    background: var(--line-2);
    margin: 8px auto 0;
    flex: none;
  }
  .head {
    display: flex;
    align-items: flex-start;
    gap: var(--s3);
    padding: var(--s3) var(--s3) var(--s2) var(--s5);
    flex: none;
  }
  .head > :global(:first-child) {
    flex: 1;
    min-width: 0;
  }
  .head h2 {
    padding-top: 10px;
    font-size: var(--t-lg);
  }
  .close {
    flex: none;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 var(--s5) var(--s6);
  }
  @media (min-width: 600px) {
    .overlay {
      align-items: center;
      padding: var(--s6);
    }
    .panel {
      max-width: 580px;
      border-radius: var(--r-lg);
      max-height: 86%;
    }
    .grab {
      display: none;
    }
    .head {
      padding-top: var(--s4);
    }
  }
  @media (min-width: 900px) {
    .overlay.side {
      justify-content: flex-end;
      align-items: stretch;
      padding: 0;
    }
    .side .panel {
      max-width: 560px;
      max-height: none;
      height: 100%;
      border-radius: 0;
      border-left: 1px solid var(--line-2);
      animation-name: left;
      padding-top: var(--safe-t);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes up {
    from {
      transform: translateY(40px);
      opacity: 0.4;
    }
  }
  @keyframes left {
    from {
      transform: translateX(40px);
      opacity: 0.4;
    }
  }
</style>
