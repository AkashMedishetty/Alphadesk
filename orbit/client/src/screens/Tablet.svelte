<script lang="ts">
  /** "This tablet" on Orbit OS: battery, brightness, Wi-Fi, WhatsApp panel, restart / power off. */
  import { onDestroy } from 'svelte';
  import { store } from '../lib/store.svelte.ts';
  import { tablet, type TabletStatus, type WifiNetwork } from '../lib/orbitOs.ts';
  import Icon from '../components/Icon.svelte';

  let st = $state<TabletStatus | null>(null);
  let offline = $state(false);
  let nets = $state<WifiNetwork[]>([]);
  let scanning = $state(false);
  let joining = $state<string | null>(null);
  let password = $state('');
  let busy = $state(false);
  let bright = $state(80);
  let brightTimer: ReturnType<typeof setTimeout> | undefined;

  async function refresh() {
    try {
      st = await tablet.status();
      offline = false;
      if (st.brightness) bright = st.brightness.percent;
    } catch {
      offline = true;
    }
  }
  async function scan() {
    scanning = true;
    try {
      nets = await tablet.networks();
    } catch (e) {
      store.toast('urgent', `Wi-Fi scan failed: ${(e as Error).message}`);
    } finally {
      scanning = false;
    }
  }
  function setBright(v: number) {
    bright = v;
    clearTimeout(brightTimer);
    brightTimer = setTimeout(() => tablet.brightness(v).catch(() => {}), 60);
  }
  async function toggleWifi() {
    if (!st) return;
    busy = true;
    try {
      await tablet.wifiRadio(!st.wifi.enabled);
      await refresh();
      if (st?.wifi.enabled) await scan();
    } catch (e) {
      store.toast('urgent', (e as Error).message);
    } finally {
      busy = false;
    }
  }
  async function join(n: WifiNetwork) {
    if (n.secure && joining !== n.ssid) {
      joining = n.ssid;
      password = '';
      return;
    }
    busy = true;
    try {
      await tablet.connect(n.ssid, n.secure ? password : undefined);
      store.toast('success', `Connected to ${n.ssid}`);
      joining = null;
      password = '';
      await refresh();
      await scan();
    } catch (e) {
      store.toast('urgent', `Could not join ${n.ssid}: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  }
  async function power(action: 'restart' | 'poweroff') {
    if (!confirm(action === 'restart' ? 'Restart the tablet?' : 'Power off the tablet?')) return;
    try {
      await tablet.power(action);
    } catch (e) {
      store.toast('urgent', (e as Error).message);
    }
  }

  void refresh().then(() => {
    if (st?.wifi.enabled) void scan();
  });
  const timer = setInterval(refresh, 15000);
  onDestroy(() => clearInterval(timer));

  const uptime = $derived(st?.os.uptimeS ? `${Math.floor(st.os.uptimeS / 3600)} h ${Math.floor((st.os.uptimeS % 3600) / 60)} min` : '—');
</script>

<div class="screen">
  <div class="screen-head"><h1>This tablet</h1></div>

  {#if offline}
    <div class="card empty">The tablet's device service is not answering (orbit-device on 127.0.0.1:8790).</div>
  {:else}
    <div class="card list">
      <button class="row" onclick={() => tablet.show('whatsapp').catch((e) => store.toast('urgent', e.message))}>
        <span class="ic wa"><Icon name="whatsapp" size={20} /></span>
        <span class="grow"><span class="title">WhatsApp</span><span class="sub">Personal chats, linked to your phone. "◀ Orbit" comes back.</span></span>
        <Icon name="chevron" size={18} />
      </button>
    </div>

    <div class="section-head"><h2>Power</h2></div>
    <div class="card list">
      <div class="row">
        <span class="ic"><Icon name="bolt" size={20} /></span>
        <span class="grow title">Battery</span>
        <span class="meta">{st?.battery.percent ?? '—'}%{st?.battery.charging ? ' · charging' : ''}</span>
      </div>
      <div class="row">
        <span class="ic"><Icon name="sun" size={20} /></span>
        <input
          class="grow"
          type="range"
          min="3"
          max="100"
          value={bright}
          aria-label="Brightness"
          oninput={(e) => setBright(Number((e.currentTarget as HTMLInputElement).value))}
        />
        <span class="meta">{bright}%</span>
      </div>
    </div>

    <div class="section-head">
      <h2>Wi-Fi</h2>
      {#if st?.wifi.available}
        <button class="btn sm" class:primary={!st.wifi.enabled} disabled={busy} onclick={toggleWifi}>{st.wifi.enabled ? 'Turn off' : 'Turn on'}</button>
      {/if}
    </div>
    {#if !st?.wifi.available}
      <div class="card empty">No Wi-Fi adapter yet.</div>
    {:else if st.wifi.enabled}
      <div class="card list">
        {#each nets as n (n.ssid)}
          <button class="row" disabled={busy} onclick={() => !n.active && join(n)}>
            <span class="grow">
              <span class="title">{n.ssid}</span>
              <span class="sub">{n.active ? 'Connected' : n.secure ? 'Secured' : 'Open'} · {n.signal}%</span>
            </span>
            {#if n.active}<Icon name="check" size={18} />{/if}
          </button>
          {#if joining === n.ssid}
            <form class="row join" onsubmit={(e) => (e.preventDefault(), join(n))}>
              <input class="grow" type="password" placeholder="Password" autocomplete="off" bind:value={password} />
              <button class="btn primary" type="submit" disabled={busy || !password}>Join</button>
            </form>
          {/if}
        {:else}
          <div class="row muted">{scanning ? 'Searching…' : 'No networks found.'}</div>
        {/each}
      </div>
      <button class="btn ghost rescan" disabled={scanning} onclick={scan}>{scanning ? 'Searching…' : 'Search again'}</button>
    {/if}

    <div class="section-head"><h2>System</h2></div>
    <div class="card list">
      <div class="row"><span class="grow muted">Orbit OS</span><span class="meta">{st?.os.release ?? '—'}</span></div>
      <div class="row"><span class="grow muted">Up for</span><span class="meta">{uptime}</span></div>
    </div>
    <div class="actions">
      <button class="btn" onclick={() => power('restart')}>Restart</button>
      <button class="btn danger" onclick={() => power('poweroff')}>Power off</button>
    </div>
  {/if}
</div>

<style>
  .ic {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--surface-2);
    display: grid;
    place-items: center;
    color: var(--text-2);
    flex: none;
  }
  .ic.wa {
    color: #25d366;
  }
  .grow {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  input[type='range'] {
    accent-color: var(--accent);
  }
  .join input {
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
  }
  .rescan {
    margin-top: var(--s2);
  }
  .actions {
    display: flex;
    gap: var(--s2);
    margin-top: var(--s3);
  }
</style>
