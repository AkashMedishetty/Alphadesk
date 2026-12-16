<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import Icon from './Icon.svelte';
</script>

<div class="toasts" aria-live="polite">
  {#each store.toasts as t (t.id)}
    <div class="toast {t.level}" role={t.level === 'urgent' ? 'alert' : 'status'}>
      <span class="dot" class:live={t.level === 'success'} class:urgent={t.level === 'urgent'} class:warn={t.level === 'warn'} class:accent={t.level === 'info'}></span>
      <span class="txt">{t.text}</span>
      {#if t.action}
        <button class="act press" onclick={() => { t.action?.run(); store.dismissToast(t.id); }}>{t.action.label}</button>
      {/if}
      <button class="x press" aria-label="Dismiss" onclick={() => store.dismissToast(t.id)}><Icon name="x" size={16} /></button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    z-index: 80;
    left: 12px;
    right: 12px;
    top: calc(10px + var(--safe-t));
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
  }
  .toast {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 460px;
    width: 100%;
    min-height: 48px;
    padding: 6px 6px 6px 14px;
    border-radius: var(--r);
    background: var(--surface-3);
    color: var(--text);
    box-shadow: var(--shadow-pop);
    font-size: var(--t-sm);
    font-weight: 550;
    animation: fade-up var(--med) var(--ease);
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .act {
    color: var(--accent);
    font-weight: 700;
    padding: 0 10px;
    min-height: 36px;
  }
  .x {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    color: var(--text-3);
  }
  @media (min-width: 900px) {
    .toasts {
      top: auto;
      bottom: 20px;
      left: auto;
      right: 20px;
      align-items: flex-end;
    }
    .toast {
      width: 380px;
    }
  }
</style>
