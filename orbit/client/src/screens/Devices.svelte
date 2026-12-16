<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import type { Device, HelperAction } from '../../../shared/protocol.ts';
  import { deviceAction } from '../lib/actions.ts';
  import { relative } from '../lib/time.ts';
  import type { IconName } from '../lib/icons.ts';
  import Icon from '../components/Icon.svelte';
  import Sheet from '../components/Sheet.svelte';

  const PLATFORM: Record<string, string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS', 'orbit-os': 'Orbit OS', web: 'Web' };
  const KIND_ICON: Record<Device['kind'], IconName> = { tablet: 'tablet', phone: 'mobile', desktop: 'laptop', helper: 'laptop', browser: 'link' };

  type Prompt = { device: Device; action: HelperAction; label: string; placeholder: string; field: 'text' | 'url' | 'command' };
  let prompt = $state<Prompt | null>(null);
  let value = $state('');
  let pairing = $state(false);

  const thisDevice = $derived(store.hello?.deviceId ?? store.me?.device.id);
  const hubUrl = $derived(store.hubUrl || location.origin);
  const pairNotices = $derived(store.notices.filter((n) => /pair/i.test(n.title + ' ' + (n.body ?? '')) && store.now - Date.parse(n.createdAt) < 10 * 60000));

  const can = (d: Device, cap: string) => d.capabilities.includes(cap) || d.capabilities.includes(cap.replace('_', '-'));

  function ask(device: Device, action: HelperAction, label: string, placeholder: string, field: Prompt['field']) {
    prompt = { device, action, label, placeholder, field };
    value = '';
  }

  async function sendClipboard(d: Device) {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      /* permission denied or unsupported → ask */
    }
    if (text) void deviceAction(d, 'clipboard.set', { text });
    else ask(d, 'clipboard.set', 'Send to clipboard', 'Text to put on the clipboard', 'text');
  }

  async function submitPrompt(e: Event) {
    e.preventDefault();
    if (!prompt || !value.trim()) return;
    const { device, action, field } = prompt;
    // Exactly the shape the hub accepts per action (it rejects unknown keys).
    const v = value.trim();
    const args: Record<string, unknown> = action === 'notify' ? { title: 'Orbit', body: v } : { [field]: v };
    prompt = null;
    await deviceAction(device, action, args);
  }

  function copyHub() {
    void navigator.clipboard?.writeText(hubUrl).then(
      () => store.toast('success', 'Hub address copied'),
      () => {},
    );
  }
</script>

<div class="screen">
  <div class="screen-head">
    <h1>Devices</h1>
    <button class="btn primary" onclick={() => (pairing = true)}><Icon name="plus" size={18} />Pair new device</button>
  </div>

  {#if store.devices.length}
    <div class="grid">
      {#each store.devices as d (d.id)}
        <article class="dev card" class:off={!d.online}>
          <div class="top">
            <span class="ic"><Icon name={KIND_ICON[d.kind]} size={20} /></span>
            <div class="grow">
              <div class="nm">
                <span class="clamp-1">{d.name}</span>
                {#if d.id === thisDevice}<span class="pill accent">This device</span>{/if}
              </div>
              <div class="st faint">
                <span class="dot" class:live={d.online}></span>
                {d.online ? 'Online' : 'Last seen ' + relative(d.lastSeenAt, store.now)} · {PLATFORM[d.platform] ?? d.platform}
              </div>
            </div>
          </div>
          {#if d.status && Object.keys(d.status).length}
            <dl class="status">
              {#each Object.entries(d.status).slice(0, 6) as [k, v] (k)}
                <div><dt>{k}</dt><dd class="num">{String(v)}</dd></div>
              {/each}
            </dl>
          {/if}
          {#if d.capabilities.length}
            <div class="acts">
              {#if can(d, 'notify')}<button class="btn sm" disabled={!d.online} onclick={() => ask(d, 'notify', 'Send a notification', 'Message', 'text')}><Icon name="bell" size={15} />Notify</button>{/if}
              {#if can(d, 'clipboard')}<button class="btn sm" disabled={!d.online} onclick={() => sendClipboard(d)}><Icon name="clipboard" size={15} />Clipboard</button>{/if}
              {#if can(d, 'open_url') || can(d, 'notify')}<button class="btn sm" disabled={!d.online} onclick={() => ask(d, 'open_url', 'Open a link', 'https://…', 'url')}><Icon name="link" size={15} />Open URL</button>{/if}
              {#if can(d, 'remote_desktop')}<button class="btn sm" disabled={!d.online} onclick={() => deviceAction(d, 'remote_desktop')}><Icon name="screen" size={15} />Remote</button>{/if}
              {#if can(d, 'run')}<button class="btn sm" disabled={!d.online} onclick={() => ask(d, 'run', 'Run a command', 'e.g. open -a Keynote', 'command')}><Icon name="terminal" size={15} />Run…</button>{/if}
            </div>
          {/if}
        </article>
      {/each}
    </div>
  {:else}
    <div class="card empty"><Icon name="devices" size={30} />No devices yet.</div>
  {/if}

  <p class="hint faint">
    <Icon name="info" size={14} /> Install the Orbit helper on your Mac or PC to send clipboard, open links, start remote desktop and run approved commands.
  </p>
</div>

{#if prompt}
  <Sheet title={prompt.label} onclose={() => (prompt = null)}>
    <form class="form" onsubmit={submitPrompt}>
      <p class="muted">On <b>{prompt.device.name}</b>{prompt.action === 'run' ? ' — runs only after you approve it.' : ''}</p>
      {#if prompt.field === 'command'}
        <input class="input mono" bind:value placeholder={prompt.placeholder} autocapitalize="off" spellcheck="false" />
      {:else}
        <input class="input" bind:value placeholder={prompt.placeholder} type={prompt.field === 'url' ? 'url' : 'text'} />
      {/if}
      <button class="btn primary block" type="submit" disabled={!value.trim()}>{prompt.action === 'run' ? 'Request approval' : 'Send'}</button>
    </form>
  </Sheet>
{/if}

{#if pairing}
  <Sheet title="Pair a new device" onclose={() => (pairing = false)}>
    <ol class="steps">
      <li>
        <span class="n">1</span>
        <div>
          On the new device, open your hub:
          <button class="hub mono press" onclick={copyHub} title="Copy">{hubUrl} <Icon name="copy" size={14} /></button>
        </div>
      </li>
      <li><span class="n">2</span><div>Choose <b>Pair with code</b> and give it a name.</div></li>
      <li><span class="n">3</span><div>A 6-digit code appears below (and on the hub console). Type it on the new device.</div></li>
    </ol>
    <div class="codes">
      {#each pairNotices as n (n.id)}
        {@const code = /(\d{3})\s?(\d{3})/.exec(n.title + ' ' + (n.body ?? ''))}
        <div class="code card">
          {#if code}<span class="big num" aria-label={'Code ' + code[1] + code[2]}>{code[1]} {code[2]}</span>{:else}<span>{n.title}</span>{/if}
          {#if n.body}<span class="faint small">{n.body}</span>{/if}
        </div>
      {:else}
        <div class="waiting faint"><span class="dot accent pulse"></span>Waiting for a device to request pairing…</div>
      {/each}
    </div>
  </Sheet>
{/if}

<style>
  .grid {
    display: grid;
    gap: 10px;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  }
  .dev {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .dev.off .top {
    opacity: 0.65;
  }
  .top {
    display: flex;
    gap: 12px;
    align-items: center;
  }
  .ic {
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: var(--surface-2);
    display: grid;
    place-items: center;
    color: var(--text-2);
    flex: none;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .nm {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 620;
  }
  .st {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--t-xs);
    margin-top: 2px;
  }
  .status {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
  }
  .status div {
    background: var(--surface-2);
    border-radius: 8px;
    padding: 5px 9px;
    display: flex;
    gap: 6px;
    font-size: var(--t-xs);
  }
  .status dt {
    color: var(--text-3);
    text-transform: capitalize;
  }
  .status dd {
    margin: 0;
    font-weight: 600;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .hint {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    font-size: var(--t-xs);
    margin-top: 18px;
    line-height: 1.5;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .steps {
    list-style: none;
    margin: 0 0 18px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .steps li {
    display: flex;
    gap: 12px;
    line-height: 1.5;
  }
  .n {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 700;
    font-size: 13px;
    display: grid;
    place-items: center;
    flex: none;
  }
  .hub {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--surface-2);
    color: var(--text);
    min-height: 36px;
  }
  .codes {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .code {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .big {
    font-size: 34px;
    font-weight: 700;
    letter-spacing: 0.18em;
  }
  .small {
    font-size: var(--t-xs);
    line-height: 1.5;
  }
  .waiting {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 0;
    font-size: var(--t-sm);
  }
</style>
