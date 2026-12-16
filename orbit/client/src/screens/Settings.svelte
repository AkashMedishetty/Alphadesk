<script lang="ts">
  import { store, type ThemePref } from '../lib/store.svelte.ts';
  import { pushStatus, enablePush, disablePush, type PushStatus } from '../lib/push.ts';
  import { getTimeZone } from '../lib/time.ts';
  import Icon from '../components/Icon.svelte';
  import ConnPill from '../components/ConnPill.svelte';

  const THEMES: Array<[ThemePref, string, 'sun' | 'moon' | 'devices']> = [
    ['system', 'System', 'devices'],
    ['dark', 'Dark', 'moon'],
    ['light', 'Light', 'sun'],
  ];

  let push = $state<PushStatus | 'loading'>('loading');
  let pushBusy = $state(false);
  let hub = $state(store.hubUrl);
  let confirmOut = $state(false);

  $effect(() => {
    pushStatus().then((s) => (push = s), () => (push = 'unsupported'));
  });

  const PUSH_TEXT: Record<PushStatus | 'loading', string> = {
    loading: 'Checking…',
    unsupported: 'This browser can’t receive push notifications.',
    'no-sw': 'Install Orbit (Add to Home Screen) or open the production build to enable push.',
    denied: 'Notifications are blocked in your browser settings.',
    off: 'Get urgent messages, approvals and reminders even when Orbit is closed.',
    on: 'Push notifications are on for this device.',
  };

  async function togglePush() {
    pushBusy = true;
    try {
      push = push === 'on' ? await disablePush() : await enablePush();
      if (push === 'on') store.toast('success', 'Notifications enabled');
    } catch (e) {
      store.toast('urgent', (e as Error).message);
    } finally {
      pushBusy = false;
    }
  }

  function saveHub(e: Event) {
    e.preventDefault();
    store.setHubUrl(hub);
    store.toast('success', hub.trim() ? 'Hub address saved' : 'Using this site as the hub');
  }

  function signOut() {
    if (!confirmOut) {
      confirmOut = true;
      setTimeout(() => (confirmOut = false), 4000);
      return;
    }
    store.signOut();
  }
</script>

<div class="screen set">
  <div class="screen-head"><h1>Settings</h1></div>

  <section>
    <div class="section-head"><h2>Appearance</h2></div>
    <div class="seg card" role="radiogroup" aria-label="Theme">
      {#each THEMES as [k, label, icon] (k)}
        <button class="segb press" role="radio" aria-checked={store.theme === k} onclick={() => store.setTheme(k)}>
          <Icon name={icon} size={18} />{label}
        </button>
      {/each}
    </div>
  </section>

  <section>
    <div class="section-head"><h2>Notifications</h2></div>
    <div class="card pad rowish">
      <div class="grow">
        <p class="t">Push notifications</p>
        <p class="d muted">{PUSH_TEXT[push]}</p>
      </div>
      {#if push === 'on' || push === 'off'}
        <button class="btn" class:primary={push === 'off'} disabled={pushBusy} onclick={togglePush}>{push === 'on' ? 'Turn off' : 'Enable'}</button>
      {/if}
    </div>
  </section>

  <section>
    <div class="section-head"><h2>Hub</h2><ConnPill /></div>
    <form class="card pad col" onsubmit={saveHub}>
      <label class="field">
        <span>Hub address</span>
        <input class="input" type="url" bind:value={hub} placeholder={location.origin + ' (this site)'} autocapitalize="off" spellcheck="false" />
      </label>
      <p class="d faint">Leave empty when Orbit is served by your hub. Set it on Orbit OS or when the app is hosted elsewhere.</p>
      <button class="btn" type="submit" disabled={hub.trim().replace(/\/+$/, '') === store.hubUrl}>Save</button>
    </form>
    {#if store.mockAI}
      <div class="card pad demo">
        <span class="pill accent">Demo AI</span>
        <p class="d muted">
          {store.demo
            ? 'You’re exploring a built-in demo — nothing here is sent anywhere.'
            : 'Your hub has no Anthropic API key, so Orbit uses a rule-based planner. Reminders, approvals and sessions all work; answers are simulated. Set ANTHROPIC_API_KEY on the hub to switch on Claude.'}
        </p>
      </div>
    {/if}
  </section>

  <section>
    <div class="section-head"><h2>This device</h2></div>
    <div class="card list">
      <div class="row"><span class="grow muted">Signed in as</span><span>{store.me?.user.name ?? '—'}</span></div>
      <div class="row"><span class="grow muted">Device</span><span>{store.me?.device.name ?? '—'}</span></div>
      <div class="row"><span class="grow muted">Time zone</span><span>{getTimeZone()}</span></div>
      <div class="row"><span class="grow muted">Orbit</span><span class="num">client {__APP_VERSION__}{store.hello ? ` · hub ${store.hello.version}` : ''}</span></div>
    </div>
    <button class="btn danger block out" onclick={signOut}>
      <Icon name="x" size={18} />{confirmOut ? 'Tap again to sign out' : store.demo ? 'Leave demo' : 'Sign out of this device'}
    </button>
  </section>
</div>

<style>
  .set {
    display: flex;
    flex-direction: column;
    gap: var(--s6);
    max-width: 720px;
  }
  .set :global(.screen-head) {
    margin-bottom: 0;
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 4px;
    gap: 4px;
  }
  .segb {
    min-height: 44px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    font-weight: 600;
    font-size: var(--t-sm);
    color: var(--text-2);
  }
  .segb[aria-checked='true'] {
    background: var(--surface-3);
    color: var(--text);
  }
  .pad {
    padding: 16px;
  }
  .rowish {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: stretch;
  }
  .col .btn {
    align-self: flex-start;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .t {
    font-weight: 600;
  }
  .d {
    font-size: var(--t-sm);
    line-height: 1.5;
    margin-top: 2px;
  }
  .demo {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .out {
    margin-top: 14px;
  }
</style>
