<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { detectPlatform } from '../lib/platform.ts';
  import { isOrbitOS, tablet } from '../lib/orbitOs.ts';
  import type { Device, User } from '../../../shared/protocol.ts';
  import Icon from '../components/Icon.svelte';

  type Issued = { deviceToken: string; device: Device; user: User };
  const plat = detectPlatform();

  let mode = $state<'choose' | 'setup' | 'pair' | 'code'>('choose');
  let owner = $state('');
  let deviceName = $state(plat.suggestedName);
  let secret = $state('');
  let code = $state('');
  let pairingId = $state('');
  let busy = $state(false);
  let error = $state('');
  let showHub = $state(!!store.hubUrl);
  let hub = $state(store.hubUrl);

  // Orbit OS: the hub runs on this tablet and the device service hands over its setup secret,
  // so first-run setup is just "your name" → Set up.
  if (isOrbitOS()) {
    mode = 'setup';
    deviceName = 'Orbit tablet';
    tablet
      .setupSecret()
      .then((s) => {
        if (s && !secret) secret = s;
      })
      .catch(() => {});
  }

  function applyHub() {
    if (hub.trim().replace(/\/+$/, '') !== store.hubUrl) store.setHubUrl(hub);
  }

  async function run(fn: () => Promise<void>) {
    busy = true;
    error = '';
    applyHub();
    try {
      await fn();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const setup = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      const r = await store.api<Issued>(
        'POST',
        '/bootstrap',
        { ownerName: owner.trim(), deviceName: deviceName.trim(), kind: plat.kind, platform: plat.platform, setupSecret: secret.trim() },
        { auth: false },
      );
      store.setAuth(r.deviceToken, { user: r.user, device: r.device });
    });
  };

  const startPair = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      const r = await store.api<{ pairingId: string }>('POST', '/pair/start', { name: deviceName.trim(), kind: plat.kind, platform: plat.platform }, { auth: false });
      pairingId = r.pairingId;
      code = '';
      mode = 'code';
    });
  };

  const completePair = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      const r = await store.api<Issued>('POST', '/pair/complete', { pairingId, code: code.replace(/\D/g, '') }, { auth: false });
      store.setAuth(r.deviceToken, { user: r.user, device: r.device });
    });
  };
</script>

<div class="ob">
  <div class="inner">
    <div class="logo" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="64" height="64">
        <circle cx="32" cy="32" r="21" fill="none" stroke="var(--accent)" stroke-width="3.5" />
        <circle cx="32" cy="32" r="8.5" fill="var(--text)" />
        <circle cx="50.5" cy="20.5" r="5" fill="var(--accent)" />
      </svg>
    </div>
    <h1>Orbit</h1>
    <p class="tag muted">Everything you’re juggling, in one calm place.</p>

    {#if mode === 'choose'}
      <div class="paths">
        <button class="path card press" onclick={() => (mode = 'setup')}>
          <span class="pi"><Icon name="spark" size={22} /></span>
          <span class="pt">Set up this hub<span class="ps">First time? Create the owner account.</span></span>
          <Icon name="chevron" size={18} />
        </button>
        <button class="path card press" onclick={() => (mode = 'pair')}>
          <span class="pi"><Icon name="link" size={22} /></span>
          <span class="pt">Pair with code<span class="ps">Join from a device that’s already set up.</span></span>
          <Icon name="chevron" size={18} />
        </button>
      </div>
      <a class="demo" href="?demo#/">Explore the demo first →</a>
    {:else if mode === 'setup'}
      <form class="form" onsubmit={setup}>
        <label class="field"><span>Your name</span><input class="input" bind:value={owner} autocomplete="name" required /></label>
        <label class="field"><span>This device</span><input class="input" bind:value={deviceName} required /></label>
        <label class="field">
          <span>Setup secret</span>
          <input class="input mono" bind:value={secret} type="password" autocomplete="off" required />
          <small class="faint">Printed in the hub’s console on first start (ORBIT_SETUP_SECRET).</small>
        </label>
        {#if error}<p class="err" role="alert">{error}</p>{/if}
        <button class="btn primary block" type="submit" disabled={busy}>{busy ? 'Setting up…' : 'Create hub owner'}</button>
        <button class="btn ghost block" type="button" onclick={() => (mode = 'choose')}>Back</button>
      </form>
    {:else if mode === 'pair'}
      <form class="form" onsubmit={startPair}>
        <label class="field"><span>Name this device</span><input class="input" bind:value={deviceName} required /></label>
        <p class="faint small">Detected: {plat.kind} · {plat.platform}</p>
        {#if error}<p class="err" role="alert">{error}</p>{/if}
        <button class="btn primary block" type="submit" disabled={busy}>{busy ? 'Requesting…' : 'Get a pairing code'}</button>
        <button class="btn ghost block" type="button" onclick={() => (mode = 'choose')}>Back</button>
      </form>
    {:else}
      <form class="form" onsubmit={completePair}>
        <p class="muted center">A 6-digit code just appeared on your other Orbit devices (and the hub console). Enter it here.</p>
        <input
          class="input code num"
          bind:value={code}
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="7"
          placeholder="000 000"
          aria-label="Pairing code"
          required />
        {#if error}<p class="err" role="alert">{error}</p>{/if}
        <button class="btn primary block" type="submit" disabled={busy || code.replace(/\D/g, '').length !== 6}>{busy ? 'Pairing…' : 'Pair this device'}</button>
        <button class="btn ghost block" type="button" onclick={() => (mode = 'pair')}>Start over</button>
      </form>
    {/if}

    <div class="adv">
      {#if showHub}
        <label class="field">
          <span>Hub address</span>
          <input class="input" type="url" bind:value={hub} onchange={applyHub} placeholder={location.origin} autocapitalize="off" spellcheck="false" />
        </label>
      {:else}
        <button class="link faint" onclick={() => (showHub = true)}>Hub on another address?</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .ob {
    min-height: 100%;
    overflow-y: auto;
    display: flex;
    justify-content: center;
    align-items: center;
    padding: calc(32px + var(--safe-t)) 20px calc(32px + var(--safe-b));
    background: radial-gradient(1200px 600px at 50% -10%, var(--accent-soft), transparent 60%), var(--bg);
  }
  .inner {
    width: 100%;
    max-width: 420px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .logo {
    margin-bottom: 14px;
  }
  h1 {
    font-size: 36px;
    letter-spacing: -0.03em;
  }
  .tag {
    margin: 6px 0 30px;
  }
  .paths {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
  }
  .path {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px;
    text-align: left;
    color: var(--text);
  }
  .pi {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: var(--accent-soft);
    color: var(--accent);
    display: grid;
    place-items: center;
    flex: none;
  }
  .pt {
    flex: 1;
    display: flex;
    flex-direction: column;
    font-weight: 620;
  }
  .ps {
    font-weight: 450;
    font-size: var(--t-sm);
    color: var(--text-2);
  }
  .demo {
    margin-top: 22px;
    font-weight: 600;
    font-size: var(--t-sm);
    min-height: 44px;
    display: inline-flex;
    align-items: center;
  }
  .form {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 14px;
    text-align: left;
  }
  .form small {
    font-size: var(--t-xs);
  }
  .small {
    font-size: var(--t-xs);
  }
  .center {
    text-align: center;
  }
  .code {
    text-align: center;
    font-size: 30px;
    letter-spacing: 0.25em;
    font-weight: 700;
    min-height: 64px;
  }
  .err {
    color: var(--urgent);
    font-size: var(--t-sm);
    font-weight: 550;
  }
  .adv {
    margin-top: 26px;
    width: 100%;
    text-align: left;
  }
  .link {
    font-size: var(--t-sm);
    min-height: 44px;
    width: 100%;
  }
</style>
