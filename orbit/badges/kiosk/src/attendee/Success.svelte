<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';

  const flow = $derived(app.flow);
  const queued = $derived(flow?.via === 'queued');
  const AUTO_MS = 9000;

  onMount(() => {
    const t = setTimeout(() => app.home(), AUTO_MS);
    return () => clearTimeout(t);
  });
</script>

<main class="success">
  <div class="mark" class:queued aria-hidden="true">
    <svg viewBox="0 0 120 120" width="132" height="132">
      <circle cx="60" cy="60" r="56" class="ring" />
      {#if queued}
        <path d="M60 34v30l18 10" class="tick" />
      {:else}
        <path d="M36 62l16 16 32-34" class="tick" />
      {/if}
    </svg>
  </div>
  <div class="copy">
    <p class="eyebrow rise">{queued ? 'Checked in' : 'You’re all set'}</p>
    <h1 class="rise" style="animation-delay:.05s">
      {#if queued}Thanks, {flow?.attendee.first ?? 'friend'}!{:else}Collect your badge{/if}
    </h1>
    <p class="lede rise" style="animation-delay:.1s">
      {#if queued}
        The printer is offline for a moment. Your badge is saved and will print as soon as it’s back — please see the help desk.
      {:else if flow?.via === 'dialog'}
        Your badge is printing. Pick it up from the printer and slide it into a holder.
      {:else}
        Welcome, {flow?.attendee.first ?? 'friend'}! Pick up your badge from the printer and enjoy {app.settings.eventName}.
      {/if}
    </p>
    <button class="btn xl dark rise" style="animation-delay:.15s" onclick={() => app.home()}><Icon name="check" /> Done</button>
  </div>
  <div class="timer" aria-hidden="true"><div style="animation-duration:{AUTO_MS}ms"></div></div>
</main>

<style>
  .success {
    position: relative;
    height: 100%;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 48px;
    padding: 32px 72px;
    background: var(--bg);
    overflow: hidden;
  }
  .mark {
    width: 220px;
    height: 220px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--ok-soft);
    color: var(--ok);
    animation: pop 0.6s cubic-bezier(0.2, 1.4, 0.4, 1) both;
  }
  .mark.queued {
    background: var(--warn-soft);
    color: var(--warn);
  }
  @keyframes pop {
    from {
      transform: scale(0.6);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
  .ring {
    fill: none;
    stroke: currentColor;
    stroke-width: 6;
    opacity: 0.25;
  }
  .tick {
    fill: none;
    stroke: currentColor;
    stroke-width: 9;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 90;
    stroke-dashoffset: 90;
    animation: draw 0.5s 0.25s var(--ease) forwards;
  }
  @keyframes draw {
    to {
      stroke-dashoffset: 0;
    }
  }
  h1 {
    margin-top: 10px;
    font-size: clamp(40px, 5.8vw, 64px);
    line-height: 1;
    font-weight: 800;
    letter-spacing: -0.035em;
  }
  .lede {
    margin: 16px 0 30px;
    font-size: 20px;
    color: var(--ink-2);
    max-width: 30ch;
  }
  .timer {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 5px;
    background: var(--line);
  }
  .timer div {
    height: 100%;
    background: var(--ok);
    transform-origin: left;
    animation: drain linear forwards;
  }
  @keyframes drain {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }
  @media (orientation: portrait) {
    .success {
      grid-template-columns: minmax(0, 1fr);
      justify-items: center;
      text-align: center;
      align-content: center;
      padding: 32px 28px;
    }
    .lede {
      margin-left: auto;
      margin-right: auto;
    }
  }
</style>
