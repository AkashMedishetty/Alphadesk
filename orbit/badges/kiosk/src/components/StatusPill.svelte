<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import Icon from './Icon.svelte';

  let { compact = false, onclick }: { compact?: boolean; onclick?: () => void } = $props();

  const pr = $derived(app.printer);
  const status = $derived.by(() => {
    if (app.conn === 'connecting') return { tone: 'neutral', icon: 'sync', text: 'Connecting…' };
    if (app.conn === 'offline')
      return { tone: 'warn', icon: 'wifiOff', text: app.pendingOps ? `Offline · ${app.pendingOps} saved` : 'Offline mode' };
    if (app.pendingOps) return { tone: 'accent', icon: 'sync', text: `Syncing ${app.pendingOps}` };
    if (app.printPath === 'dialog') return { tone: 'ok', icon: 'printer', text: 'Ready · print dialog' };
    if (!pr) return { tone: 'warn', icon: 'printer', text: 'No printer' };
    if (pr.mediaEmpty) return { tone: 'bad', icon: 'alert', text: 'Out of paper' };
    if (pr.mediaJam) return { tone: 'bad', icon: 'alert', text: 'Paper jam' };
    if (pr.doorOpen) return { tone: 'bad', icon: 'alert', text: 'Cover open' };
    if (pr.state === 'offline' || pr.state === 'stopped') return { tone: 'bad', icon: 'printer', text: pr.summary || 'Printer stopped' };
    if (pr.tonerLow) return { tone: 'warn', icon: 'toner', text: `Toner ${pr.tonerPercent ?? ''}%` };
    if (pr.state === 'processing') return { tone: 'ok', icon: 'printer', text: 'Printing' };
    return { tone: 'ok', icon: 'printer', text: 'Ready' };
  });
</script>

<button class="pill {status.tone}" class:compact {onclick} aria-label="Status: {status.text}" type="button">
  <span class="dot"></span>
  {#if !compact}<span class="t">{status.text}</span>{/if}
  {#if app.mock && !compact}<span class="demo">Demo</span>{/if}
</button>

<style>
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    height: 36px;
    padding: 0 14px 0 12px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--line);
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink-2);
    white-space: nowrap;
  }
  .pill.compact {
    padding: 0;
    width: 36px;
    justify-content: center;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--ink-3);
    flex: none;
  }
  .ok .dot {
    background: var(--ok);
    box-shadow: 0 0 0 4px var(--ok-soft);
  }
  .warn .dot {
    background: var(--warn);
    box-shadow: 0 0 0 4px var(--warn-soft);
  }
  .bad {
    color: var(--bad);
  }
  .bad .dot {
    background: var(--bad);
    box-shadow: 0 0 0 4px var(--bad-soft);
  }
  .accent .dot {
    background: var(--accent);
    box-shadow: 0 0 0 4px var(--accent-soft);
  }
  .demo {
    margin-left: 2px;
    padding: 2px 7px;
    border-radius: 6px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
</style>
