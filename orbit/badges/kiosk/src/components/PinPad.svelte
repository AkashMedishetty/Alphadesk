<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import Icon from './Icon.svelte';

  // `length` auto-submits once that many digits are typed. The station's PIN is 4–12 digits (6 on first run),
  // so until this tablet has seen a correct PIN its length is unknown (0) and staff confirm with the OK key.
  let { reason, onresult, verify = (pin: string) => app.verifyPin(pin), length = app.pinLength, title = 'Staff PIN' }: {
    reason: string;
    onresult: (ok: boolean, pin?: string) => void;
    verify?: (pin: string) => Promise<boolean>;
    length?: number;
    title?: string;
  } = $props();

  let pin = $state('');
  let busy = $state(false);
  let shake = $state(false);
  let msg = $state('');

  async function press(d: string) {
    if (busy) return;
    if (pin.length >= 12) return;
    pin += d;
    msg = '';
    if (length > 0 && pin.length >= length) await submit();
  }

  async function submit() {
    if (busy || !pin) return;
    const locked = app.pinLockedMs;
    if (locked > 0) {
      msg = `Too many attempts. Try again in ${Math.ceil(locked / 1000)} s.`;
      pin = '';
      return;
    }
    busy = true;
    const ok = await verify(pin).catch(() => false);
    busy = false;
    if (ok) {
      onresult(true, pin);
    } else {
      shake = true;
      msg = 'That PIN didn’t work';
      setTimeout(() => (shake = false), 420);
      pin = '';
    }
  }

  function onkey(e: KeyboardEvent) {
    if (/^\d$/.test(e.key)) void press(e.key);
    else if (e.key === 'Backspace') pin = pin.slice(0, -1);
    else if (e.key === 'Escape') onresult(false);
    else if (e.key === 'Enter') void submit();
  }
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim fade" role="presentation" onclick={() => onresult(false)}></div>
<div class="sheet rise" role="dialog" aria-modal="true" aria-label={title}>
  <div class="head">
    <div class="lock"><Icon name="lock" size={22} /></div>
    <div>
      <h2>{title}</h2>
      <p class="muted">{reason}</p>
    </div>
    <button class="btn icon ghost close" onclick={() => onresult(false)} aria-label="Cancel"><Icon name="x" /></button>
  </div>
  <div class="dots" class:shake aria-live="polite">
    {#each Array(Math.max(length || 4, pin.length)) as _, i}
      <span class:on={i < pin.length}></span>
    {/each}
  </div>
  <p class="msg" class:err={!!msg}>{msg || (busy ? 'Checking…' : ' ')}</p>
  <div class="keys">
    {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as d}
      <button class="key" onclick={() => press(d)}>{d}</button>
    {/each}
    <button class="key fn" onclick={() => (pin = pin.slice(0, -1))} aria-label="Delete"><Icon name="back" /></button>
    <button class="key" onclick={() => press('0')}>0</button>
    <button class="key fn ok" onclick={() => void submit()} aria-label="OK" disabled={!pin || busy}><Icon name="check" /></button>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(8, 8, 12, 0.55);
    z-index: 90;
  }
  .sheet {
    position: fixed;
    z-index: 91;
    left: 50%;
    top: 50%;
    width: min(400px, calc(100vw - 32px));
    max-height: calc(100vh - 24px);
    overflow: auto;
    transform: translate(-50%, -50%);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 28px;
    padding: 22px 22px 20px;
    box-shadow: var(--paper-shadow);
    animation-name: pop;
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translate(-50%, -46%) scale(0.98);
    }
    to {
      opacity: 1;
      transform: translate(-50%, -50%);
    }
  }
  .head {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .head h2 {
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .head p {
    font-size: 14px;
  }
  .lock {
    width: 44px;
    height: 44px;
    border-radius: 14px;
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent);
    flex: none;
  }
  .close {
    margin-left: auto;
  }
  .dots {
    display: flex;
    justify-content: center;
    gap: 14px;
    margin: 20px 0 6px;
  }
  .dots span {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 2px solid var(--line-2);
    transition: transform 0.15s var(--ease);
  }
  .dots span.on {
    background: var(--ink);
    border-color: var(--ink);
    transform: scale(1.08);
  }
  .shake {
    animation: shake 0.4s;
  }
  @keyframes shake {
    20%,
    60% {
      transform: translateX(-9px);
    }
    40%,
    80% {
      transform: translateX(9px);
    }
  }
  .msg {
    text-align: center;
    font-size: 13.5px;
    min-height: 20px;
    color: var(--ink-3);
  }
  .msg.err {
    color: var(--bad);
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
    margin-top: 10px;
  }
  .key {
    height: 60px;
    border-radius: 16px;
    background: var(--surface-2);
    border: 1px solid var(--line);
    font-size: 24px;
    font-weight: 600;
    display: grid;
    place-items: center;
    transition: transform 0.1s var(--ease);
  }
  .key:active {
    transform: scale(0.95);
    background: var(--bg-2);
  }
  .key.fn {
    font-size: 15px;
    color: var(--ink-2);
    background: transparent;
  }
  .key.ok {
    color: var(--accent);
  }
  .key:disabled {
    opacity: 0.35;
  }
  @media (max-height: 640px) {
    .key {
      height: 52px;
    }
    .dots {
      margin-top: 14px;
    }
  }
</style>
