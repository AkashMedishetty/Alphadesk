<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import type { StationSettings } from '../lib/types.ts';
  import { isSecure } from '../lib/kiosk.ts';

  let s = $state<StationSettings>(structuredClone($state.snapshot(app.settings) as StationSettings));
  let catText = $state(app.settings.categories.join(', '));
  let newPin = $state('');
  let saving = $state(false);
  let failed = $state(app.outbox?.failed.length ?? 0);

  function toggleIn<T>(arr: T[], v: T): T[] {
    return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
  }

  async function save() {
    saving = true;
    try {
      const categories = catText.split(',').map((c) => c.trim()).filter(Boolean);
      const body: Partial<StationSettings> & { pin?: string } = {
        ...$state.snapshot(s),
        categories,
        walkupCategories: s.walkupCategories.filter((c) => categories.includes(c)),
      };
      if (newPin) {
        if (!/^\d{4,12}$/.test(newPin)) {
          app.toast('warn', 'PIN must be 4–12 digits');
          saving = false;
          return;
        }
        body.pin = newPin;
      }
      await app.saveSettings(body);
      s = structuredClone($state.snapshot(app.settings) as StationSettings);
      catText = s.categories.join(', ');
      newPin = '';
      app.toast('ok', 'Settings saved');
    } catch (e) {
      app.toast('error', `Save failed: ${(e as Error).message}`);
    } finally {
      saving = false;
    }
  }

  async function mockOffline(v: boolean) {
    const m = app.station as unknown as { setOffline?: (v: boolean) => void };
    m.setOffline?.(v);
    if (v) app.conn = 'offline';
    else await app.connect();
  }
  function mockFail() {
    (app.station as unknown as { failNextJob?: () => void }).failNextJob?.();
    app.toast('ok', 'The next print job will fail with “Out of paper”');
  }
  function mockToner() {
    (app.station as unknown as { setToner?: (p: number) => void }).setToner?.(8);
  }
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : 'never');
</script>

<div class="pg-head">
  <div>
    <h1>Settings</h1>
    <p>Event details and walk-ups are shared by every kiosk via the station; the attendee-mode rules below are kept on this tablet.</p>
  </div>
  <button class="btn primary" disabled={saving} onclick={save}><Icon name="check" size={18} /> {saving ? 'Saving…' : 'Save settings'}</button>
</div>

<div class="cols">
  <div class="stack">
    <section class="panel">
      <h2><Icon name="badge" size={18} /> Event</h2>
      <div class="form-grid">
        <label class="field wide"><span>Event name</span><input class="input" bind:value={s.eventName} /></label>
        <label class="field"><span>Date</span><input class="input" bind:value={s.eventDate} placeholder="16–17 December 2026" /></label>
        <label class="field"><span>Venue</span><input class="input" bind:value={s.venue} /></label>
        <label class="field wide"><span>Categories (comma separated)</span><input class="input" bind:value={catText} /></label>
        <label class="field wide"><span>Default back-side text (A4 fold)</span><textarea class="input" rows="3" bind:value={s.backText}></textarea></label>
      </div>
    </section>

    <section class="panel">
      <h2><Icon name="user" size={18} /> Attendee mode <span class="sub">this tablet</span></h2>
      <div class="form-grid">
        <label class="field"><span>Back to start after (s)</span><input class="input" type="number" min="10" max="600" bind:value={s.idleTimeoutS} /></label>
        <label class="field"><span>Staff auto-lock after (s)</span><input class="input" type="number" min="30" max="3600" bind:value={s.staffLockS} /></label>
      </div>
      <div class="label">Reprints</div>
      <div class="seg">
        <button aria-pressed={s.reprintPolicy === 'pin'} onclick={() => (s.reprintPolicy = 'pin')}>Need staff PIN</button>
        <button aria-pressed={s.reprintPolicy === 'allow'} onclick={() => (s.reprintPolicy = 'allow')}>Allow</button>
        <button aria-pressed={s.reprintPolicy === 'deny'} onclick={() => (s.reprintPolicy = 'deny')}>Help desk only</button>
      </div>
      <div class="label">Attendees may correct</div>
      <div class="row-gap">
        {#each [['first', 'First name'], ['last', 'Last name'], ['company', 'Company']] as [k, l]}
          <button class="pick" aria-pressed={s.editableFields.includes(k as 'first')} onclick={() => (s.editableFields = toggleIn(s.editableFields, k as 'first'))}>{l}</button>
        {/each}
      </div>
      <div class="line">
        <div><strong>Walk-up registration</strong><p class="k">Show “Register here” on the start screen.</p></div>
        <button class="switch" role="switch" aria-checked={s.walkupEnabled} aria-label="Walk-up registration" onclick={() => (s.walkupEnabled = !s.walkupEnabled)}></button>
      </div>
      {#if s.walkupEnabled}
        <div class="label">Walk-ups may choose</div>
        <div class="row-gap">
          {#each catText.split(',').map((c) => c.trim()).filter(Boolean) as c}
            <button class="pick" aria-pressed={s.walkupCategories.includes(c)} onclick={() => (s.walkupCategories = toggleIn(s.walkupCategories, c))}>{c}</button>
          {/each}
        </div>
      {/if}
      <div class="line">
        <div><strong>Print dialog when the station is offline</strong><p class="k">Otherwise badges are queued and print when it’s back.</p></div>
        <button class="switch" role="switch" aria-checked={s.dialogFallback} aria-label="Dialog fallback" onclick={() => (s.dialogFallback = !s.dialogFallback)}></button>
      </div>
    </section>

    <section class="panel">
      <h2><Icon name="lock" size={18} /> Staff PIN</h2>
      <label class="field"><span>New PIN (4–12 digits, leave empty to keep)</span><input class="input" type="password" inputmode="numeric" autocomplete="new-password" bind:value={newPin} /></label>
    </section>
  </div>

  <div class="stack">
    <section class="panel">
      <h2><Icon name="wifi" size={18} /> Connection</h2>
      <div class="kv"><span class="k">Station</span><span>{app.mock ? 'Demo station (in this browser)' : location.host}</span></div>
      <div class="kv"><span class="k">Status</span><span class="chip {app.conn === 'online' ? 'ok' : app.conn === 'offline' ? 'warn' : ''}">{app.conn}</span> <span class="k">{app.sse ? 'live updates on' : 'live updates off'}</span></div>
      <div class="kv"><span class="k">Attendees cached</span><span>{app.attendeeCount.toLocaleString()} · synced {fmt(app.lastSync)}</span></div>
      <div class="kv"><span class="k">Saved offline</span><span>{app.pendingOps} pending{failed ? ` · ${failed} rejected` : ''}</span></div>
      <div class="row-gap" style="margin-top:10px">
        <button class="btn sm" onclick={() => app.refresh(true)}><Icon name="sync" size={16} /> Sync now</button>
        {#if app.pendingOps}<button class="btn sm" onclick={() => app.flushOutbox()}>Send saved actions</button>{/if}
        {#if failed}<button class="btn sm ghost" onclick={async () => { await app.outbox.clearFailed(); failed = 0; }}>Clear rejected</button>{/if}
        {#if !app.mock}<button class="btn sm ghost danger" onclick={() => app.unpair()}>Unpair kiosk</button>{/if}
      </div>
    </section>

    <section class="panel">
      <h2><Icon name="sun" size={18} /> Appearance</h2>
      <div class="seg">
        <button aria-pressed={app.theme === 'auto'} onclick={() => app.setTheme('auto')}>Auto</button>
        <button aria-pressed={app.theme === 'light'} onclick={() => app.setTheme('light')}><Icon name="sun" size={16} /> Light</button>
        <button aria-pressed={app.theme === 'dark'} onclick={() => app.setTheme('dark')}><Icon name="moon" size={16} /> Dark</button>
      </div>
    </section>

    {#if app.mock}
      <section class="panel">
        <h2><Icon name="sparkle" size={18} /> Demo & training</h2>
        <p class="k">Rehearse the awkward moments without a real printer.</p>
        <div class="row-gap" style="margin-top:10px">
          <button class="btn sm" onclick={() => mockOffline(app.conn !== 'offline')}><Icon name="wifiOff" size={16} /> {app.conn === 'offline' ? 'Bring station back' : 'Simulate station offline'}</button>
          <button class="btn sm" onclick={mockFail}><Icon name="alert" size={16} /> Fail next print</button>
          <button class="btn sm" onclick={mockToner}><Icon name="toner" size={16} /> Toner low</button>
        </div>
      </section>
    {/if}

    <section class="panel">
      <h2><Icon name="info" size={18} /> Kiosk setup (Lenovo Tab 4 8 Plus)</h2>
      <ol class="tips">
        <li><strong>Secure origin:</strong> camera, wake-lock and offline mode need HTTPS or a trusted origin. In Chrome open <span class="mono">chrome://flags/#unsafely-treat-insecure-origin-as-secure</span>, add <span class="mono">{location.origin}</span>, relaunch. {#if !isSecure}<span class="chip warn">needed on this tablet</span>{/if}</li>
        <li><strong>Install:</strong> Chrome menu → <em>Add to Home screen</em>; open from the icon for fullscreen.</li>
        <li><strong>Lock to the app:</strong> Settings → Security → <em>Screen pinning</em> on, open the kiosk, tap Overview → pin. Or use a kiosk launcher (e.g. Fully Kiosk Browser).</li>
        <li><strong>Stay on:</strong> keep the tablet on its charger; Developer options → <em>Stay awake</em>. The kiosk also holds a screen wake-lock. With the printer on the USB-C port (USB print path) the tablet usually can’t charge — start full.</li>
        <li><strong>USB printer:</strong> USB-C OTG adapter + the BP2310’s USB-B cable, then Printer → <em>USB from this tablet</em> → Connect. Chrome asks once to allow access.</li>
        <li><strong>Scanner:</strong> a USB/Bluetooth barcode scanner in keyboard mode works on every screen — no setup.</li>
      </ol>
    </section>
  </div>
</div>

<style>
  .label {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-2);
    margin: 14px 0 6px;
  }
  .pick {
    height: 40px;
    padding: 0 14px;
    border-radius: 12px;
    border: 1px solid var(--line-2);
    font-weight: 600;
    font-size: 14px;
  }
  .pick[aria-pressed='true'] {
    background: var(--ink);
    color: var(--bg);
    border-color: var(--ink);
  }
  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .kv {
    display: grid;
    grid-template-columns: 130px 1fr;
    gap: 10px;
    padding: 5px 0;
    font-size: 14px;
    align-items: center;
  }
  .tips {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 13.5px;
    line-height: 1.5;
    color: var(--ink-2);
  }
  .tips strong {
    color: var(--ink);
  }
  .tips .mono {
    word-break: break-all;
  }
</style>
