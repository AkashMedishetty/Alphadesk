<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import type { JobState } from '../lib/types.ts';

  const flow = $derived(app.flow);
  const STEPS: Array<{ key: JobState[]; label: string }> = [
    { key: ['queued', 'held'], label: 'Queued' },
    { key: ['rendering'], label: 'Preparing' },
    { key: ['sending'], label: 'Sending' },
    { key: ['printing'], label: 'Printing' },
    { key: ['done'], label: 'Done' },
  ];
  const stepIndex = $derived.by(() => {
    const s = flow?.job?.state;
    if (!s) return 0;
    const i = STEPS.findIndex((x) => x.key.includes(s));
    return i < 0 ? 0 : i;
  });
  const progress = $derived(flow?.via === 'dialog' ? 0.5 : (stepIndex + (flow?.job ? 0.6 : 0.25)) / STEPS.length);
  const title = $derived(
    flow?.error ? 'We hit a snag' : flow?.via === 'dialog' ? 'Opening the print dialog…' : stepIndex >= 3 ? 'Printing your badge…' : 'Getting your badge ready…',
  );
  /** Live status from the station while a job waits at the printer ("Out of paper — load paper…"). */
  const note = $derived(!flow?.error && flow?.job?.message ? flow.job.message : null);
</script>

<main class="printing" class:error={!!flow?.error}>
  {#if flow}
    <div class="stage" aria-hidden="true">
      <div class="printer">
        <div class="slot"></div>
        <div class="paper" class:go={!flow.error}>
          <i></i><i class="w"></i><b></b>
        </div>
        <div class="body"><span class="led" class:bad={!!flow.error}></span></div>
      </div>
    </div>

    <div class="copy rise">
      {#if flow.error}
        <div class="err-ic"><Icon name="alert" size={30} /></div>
      {/if}
      <h1 data-testid="printing-title">{title}</h1>
      <p class="name">{flow.attendee.first} {flow.attendee.last}</p>

      {#if flow.error}
        <p class="msg">{flow.error}</p>
        <p class="muted">Nothing to worry about — you’re checked in. Press Retry once it’s fixed, or a staff member will help.</p>
        <div class="row">
          <button class="btn xl primary" onclick={() => app.retryFlow()}><Icon name="sync" /> Retry</button>
          <button class="btn xl" onclick={() => app.home()}>I’ll ask staff</button>
        </div>
      {:else if flow.via === 'dialog'}
        <p class="muted hint">In the dialog choose the <strong>Pantum</strong> printer, the paper size shown, and <strong>Actual size (100%)</strong>, then tap Print.</p>
      {:else}
        <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progress * 100)}>
          <div class="fill" style="transform: scaleX({progress})"></div>
        </div>
        <ol class="steps">
          {#each STEPS as s, i}
            <li class:done={i < stepIndex} class:now={i === stepIndex}>{s.label}</li>
          {/each}
        </ol>
        {#if note}<p class="note" data-testid="printing-note">{note}</p>{:else if flow.via === 'station' && app.stats.queue > 1}<p class="faint">{app.stats.queue - 1} ahead of you in the queue</p>{/if}
      {/if}
    </div>
  {:else}
    <div class="copy"><button class="btn lg" onclick={() => app.home()}>Start over</button></div>
  {/if}
</main>

<style>
  .note {
    margin-top: 14px;
    font-size: 17px;
    font-weight: 600;
    color: var(--warn, var(--ink));
  }
  .printing {
    height: 100%;
    display: grid;
    grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
    align-items: center;
    gap: 40px;
    padding: 32px 56px;
    background: var(--bg);
  }
  .stage {
    display: grid;
    place-items: center;
  }
  .printer {
    position: relative;
    width: 260px;
    /* paper: top 70 + 160 tall + 80 feed travel = 310, so the box reserves the full sheet */
    height: 316px;
  }
  .body {
    position: absolute;
    left: 0;
    right: 0;
    top: 40px;
    height: 120px;
    border-radius: 26px;
    background: var(--surface);
    border: 1px solid var(--line-2);
    box-shadow: var(--shadow);
    z-index: 2;
  }
  .led {
    position: absolute;
    right: 24px;
    top: 24px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--ok);
    box-shadow: 0 0 0 5px var(--ok-soft);
    animation: blink 1.1s ease-in-out infinite alternate;
  }
  .led.bad {
    background: var(--bad);
    box-shadow: 0 0 0 5px var(--bad-soft);
  }
  @keyframes blink {
    to {
      opacity: 0.35;
    }
  }
  .slot {
    position: absolute;
    left: 40px;
    right: 40px;
    top: 128px;
    height: 10px;
    border-radius: 6px;
    background: var(--ink);
    z-index: 3;
  }
  .paper {
    position: absolute;
    left: 58px;
    right: 58px;
    top: 70px;
    height: 160px;
    background: #fff;
    border-radius: 6px;
    box-shadow: var(--paper-shadow);
    z-index: 1;
    padding: 14px 14px 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow: hidden;
  }
  .paper i {
    height: 9px;
    width: 55%;
    border-radius: 3px;
    background: #222;
  }
  .paper i.w {
    width: 80%;
    height: 18px;
  }
  .paper b {
    margin: auto -14px 0;
    height: 26px;
    background: #111;
  }
  .paper.go {
    animation: feed 2.4s cubic-bezier(0.45, 0, 0.2, 1) infinite;
  }
  @keyframes feed {
    0% {
      transform: translateY(-60px);
      opacity: 0;
    }
    15% {
      opacity: 1;
    }
    70%,
    100% {
      transform: translateY(80px);
      opacity: 1;
    }
  }
  .copy {
    min-width: 0;
  }
  h1 {
    font-size: clamp(32px, 4.6vw, 48px);
    line-height: 1.04;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  .name {
    margin-top: 10px;
    font-size: 21px;
    font-weight: 600;
    color: var(--ink-2);
  }
  .track {
    margin-top: 30px;
    height: 10px;
    border-radius: 99px;
    background: var(--line);
    overflow: hidden;
    max-width: 440px;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    transform-origin: left;
    transition: transform 0.5s var(--ease);
  }
  .steps {
    list-style: none;
    padding: 0;
    margin: 14px 0 10px;
    display: flex;
    gap: 18px;
    flex-wrap: wrap;
    font-size: 15px;
    font-weight: 600;
    color: var(--ink-3);
  }
  .steps li.done {
    color: var(--ink-2);
  }
  .steps li.now {
    color: var(--accent);
  }
  .hint {
    margin-top: 18px;
    font-size: 18px;
    max-width: 30em;
  }
  .err-ic {
    width: 60px;
    height: 60px;
    border-radius: 18px;
    display: grid;
    place-items: center;
    background: var(--bad-soft);
    color: var(--bad);
    margin-bottom: 16px;
  }
  .msg {
    margin-top: 16px;
    font-size: 18px;
    font-weight: 700;
    color: var(--bad);
  }
  .muted {
    margin-top: 6px;
    font-size: 16px;
  }
  .row {
    display: flex;
    gap: 12px;
    margin-top: 26px;
    flex-wrap: wrap;
  }
  @media (orientation: portrait) {
    .printing {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto auto;
      align-content: center;
      padding: 32px 28px;
      text-align: center;
    }
    .track {
      margin-left: auto;
      margin-right: auto;
    }
    .steps,
    .row {
      justify-content: center;
    }
  }
</style>
