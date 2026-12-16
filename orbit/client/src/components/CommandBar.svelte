<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import Icon from './Icon.svelte';

  const SUGGESTIONS = [
    { label: 'Remind me…', text: 'Remind me to ' },
    { label: 'What’s blocked on…', text: 'What’s blocked on ' },
    { label: 'Draft WhatsApp to…', text: 'Draft a WhatsApp to ' },
    { label: 'Run a simulation of…', text: 'Run a simulation of ' },
  ];

  let text = $state('');
  let focused = $state(false);
  let listening = $state(false);
  let input: HTMLInputElement | undefined = $state();

  type Rec = {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
    onend: () => void;
    onerror: (e: { error?: string }) => void;
    start(): void;
    stop(): void;
  };
  const SR = (window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: new () => Rec }).webkitSpeechRecognition;
  let rec: Rec | null = null;

  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const recent = $derived(store.commands.slice(0, 3));

  function submit(e?: Event) {
    e?.preventDefault();
    const t = text.trim();
    if (!t) return;
    text = '';
    input?.blur();
    void store.command(t).then((tmpId) => router.go('/commands/' + tmpId));
  }

  function pick(s: string) {
    text = s;
    input?.focus();
    requestAnimationFrame(() => input?.setSelectionRange(s.length, s.length));
  }

  function voice() {
    if (!SR) return;
    if (listening) {
      rec?.stop();
      return;
    }
    rec = new SR();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      text = (finalText + interim).trim();
    };
    rec.onend = () => {
      listening = false;
      if (finalText.trim()) {
        text = finalText.trim();
        submit();
      }
    };
    rec.onerror = (e) => {
      listening = false;
      if (e.error === 'not-allowed') store.toast('warn', 'Microphone permission is blocked for Orbit.');
    };
    listening = true;
    try {
      rec.start();
    } catch {
      listening = false;
    }
  }

  function onKey(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      input?.focus();
      input?.select();
    } else if (e.key === '/' && !typing) {
      e.preventDefault();
      input?.focus();
    } else if (e.key === 'Escape' && el === input) {
      input?.blur();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<form class="bar" class:focused class:listening onsubmit={submit} role="search">
  <span class="lead" aria-hidden="true"><Icon name="spark" size={20} /></span>
  <label class="sr-only" for="cmd">Ask Orbit or tell it what to do</label>
  <input
    id="cmd"
    bind:this={input}
    bind:value={text}
    onfocus={() => (focused = true)}
    onblur={() => (focused = false)}
    placeholder={listening ? 'Listening…' : 'Ask Orbit or tell it what to do'}
    autocomplete="off"
    autocapitalize="sentences"
    enterkeyhint="send"
    spellcheck="false" />
  {#if !text && !focused}
    <kbd class="hint" aria-hidden="true">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
  {/if}
  {#if SR}
    <button type="button" class="ibtn press" class:on={listening} aria-label={listening ? 'Stop listening' : 'Speak a command'} onclick={voice}>
      <Icon name="mic" size={20} />
    </button>
  {/if}
  <button type="submit" class="send press" aria-label="Send command" disabled={!text.trim()}>
    <Icon name="send" size={18} stroke={2.2} />
  </button>

  {#if focused}
    <!-- mousedown preventDefault keeps the input focused while tapping a suggestion -->
    <div class="pop" role="presentation" onmousedown={(e) => e.preventDefault()}>
      <div class="chips">
        {#each SUGGESTIONS as s (s.label)}
          <button type="button" class="chip" onclick={() => pick(s.text)}>{s.label}</button>
        {/each}
      </div>
      {#if recent.length}
        <div class="recent">
          {#each recent as c (c.id)}
            <button type="button" class="rec press" onclick={() => { input?.blur(); router.go('/commands/' + c.id); }}>
              <Icon name="clock" size={16} />
              <span class="clamp-1">{c.text}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</form>

<style>
  .bar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    height: 52px;
    padding: 0 6px 0 14px;
    border-radius: var(--r);
    background: var(--surface);
    border: 1px solid var(--line-2);
    transition: border-color var(--fast);
    max-width: 980px;
    margin: 0 auto;
  }
  .bar.focused {
    border-color: var(--accent);
  }
  .lead {
    color: var(--accent);
    display: flex;
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    font-size: 16px;
    padding: 0 6px;
  }
  input::placeholder {
    color: var(--text-3);
  }
  .hint {
    font-family: var(--font);
    font-size: 11px;
    font-weight: 600;
    color: var(--text-3);
    border: 1px solid var(--line-2);
    border-radius: 6px;
    padding: 2px 6px;
    margin-right: 4px;
    display: none;
  }
  .ibtn,
  .send {
    width: 40px;
    height: 40px;
    border-radius: 11px;
    display: grid;
    place-items: center;
    color: var(--text-2);
    flex: none;
    position: relative;
  }
  /* 44 × 44 hit area around the 40 px visual */
  .ibtn::after,
  .send::after {
    content: '';
    position: absolute;
    inset: -2px;
  }
  .ibtn.on {
    color: #fff;
    background: var(--urgent);
  }
  .listening .lead {
    animation: pulse 1.2s ease-in-out infinite;
  }
  .send {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .send:disabled {
    background: var(--surface-3);
    color: var(--text-3);
  }
  .pop {
    position: absolute;
    left: -1px;
    right: -1px;
    bottom: calc(100% + 8px);
    background: var(--surface);
    border: 1px solid var(--line-2);
    border-radius: var(--r);
    box-shadow: var(--shadow-pop);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    animation: fade-up var(--fast) var(--ease);
    z-index: 2;
  }
  .recent {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--line);
    padding-top: 4px;
  }
  .rec {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 0 6px;
    color: var(--text-2);
    font-size: var(--t-sm);
    text-align: left;
    border-radius: var(--r-xs);
  }
  .rec span {
    flex: 1;
    min-width: 0;
  }
  @media (min-width: 600px) {
    .pop {
      bottom: auto;
      top: calc(100% + 8px);
    }
    .hint {
      display: inline-block;
    }
  }
  @media (min-width: 900px) {
    .bar {
      max-width: 916px;
    }
  }
  @media (hover: hover) {
    .rec:hover {
      background: var(--surface-2);
      color: var(--text);
    }
  }
</style>
