<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import MediaProfiles from './MediaProfiles.svelte';
  import { driverlessHint } from '../lib/printer-info.ts';
  import { usbPrinter } from '../lib/usb-direct.svelte.ts';
  import { PANTUM_DIRECT_OPTIONS } from '../lib/pantum-map.ts';
  import type { DiscoveredPrinter, DriverOption, Printer, PrinterBackend, PrintPath } from '../lib/types.ts';

  let printers = $state<Printer[]>([]);
  let found = $state<DiscoveredPrinter[] | null>(null);
  let advice = $state<string | null>(null);
  let usbTesting = $state(false);
  let discovering = $state(false);
  let selected = $state<string | null>(null);
  let options = $state<DriverOption[]>([]);
  let optLoading = $state(false);
  let ip = $state('');
  let cupsCmd = $state<{ command: string; output?: string; ok: boolean } | null>(null);
  let section = $state<'printers' | 'profiles'>('printers');

  onMount(() => {
    void load();
    usbPrinter.preload();
  });

  async function load() {
    try {
      printers = await app.station.printers();
      const def = printers.find((p) => p.isDefault) ?? printers[0];
      if (def && !selected) await select(def.id);
    } catch (e) {
      app.toast('error', `Printers: ${(e as Error).message}`);
    }
  }

  async function select(id: string) {
    selected = id;
    optLoading = true;
    try {
      options = await app.station.printerOptions(id);
    } catch {
      options = [];
    } finally {
      optLoading = false;
    }
  }

  async function discover() {
    discovering = true;
    try {
      const r = await app.station.discover();
      found = r.found;
      advice = r.recommendation ?? null;
    } catch (e) {
      app.toast('error', `Discovery failed: ${(e as Error).message}`);
    } finally {
      discovering = false;
    }
  }

  async function add(d: { backend: PrinterBackend; queue?: string; uri?: string; name?: string }) {
    try {
      const p = await app.station.addPrinter({ ...d, isDefault: printers.length === 0 });
      app.toast('ok', `Added ${p.name}`);
      await load();
      await select(p.id);
    } catch (e) {
      app.toast('error', `Add failed: ${(e as Error).message}`);
    }
  }

  async function addByIp() {
    const v = ip.trim();
    if (!v) return;
    const uri = /^(ipps?|https?):\/\//i.test(v) ? v : `ipp://${v}/ipp/print`;
    await add({ backend: 'ipp', uri, name: `Network printer ${v}` });
    ip = '';
  }

  async function cupsSetup(d: DiscoveredPrinter) {
    try {
      const r = await app.station.cupsSetup({ deviceUri: d.deviceUri ?? d.uri ?? '', model: d.makeAndModel });
      cupsCmd = r;
      if (r.ok) {
        app.toast('ok', `CUPS queue ${r.queue ?? ''} created`);
        await discover();
      }
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function setDefault(p: Printer) {
    try {
      await app.station.updatePrinter(p.id, { isDefault: true });
      await load();
      app.printer = printers.find((x) => x.id === p.id) ?? app.printer;
      app.toast('ok', `${p.name} is now the default`);
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function test(p: Printer) {
    try {
      const j = await app.station.testPrint(p.id);
      app.toast('ok', `Test page sent (job ${j.id})`);
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  async function setPath(path: PrintPath) {
    try {
      await app.saveSettings({ printPath: path });
      if (path === 'usb-direct' && !usbPrinter.connected) void usbPrinter.reconnect();
    } catch (e) {
      app.toast('error', (e as Error).message);
    }
  }

  /** Tap handler: Chrome's USB chooser needs the user gesture, so nothing may be awaited before it. */
  async function connectUsb() {
    const ok = await usbPrinter.connect();
    if (ok) app.toast('ok', `Connected: ${usbPrinter.model ?? 'USB printer'}`);
    else if (usbPrinter.lastError) app.toast('warn', usbPrinter.lastError, 6000);
  }

  /** Print the driver's full-sheet test page over USB (A4, plain) — step 3 of the safe first-print procedure. */
  async function usbTestPage() {
    usbTesting = true;
    try {
      const drv = await import('@orbit/pantum-driver');
      const page = drv.makeTestPage('A4');
      const bytes = drv.encodePantumJob([page], { pageSize: 'A4', mediaType: 'Plain', jobOwner: 'orbit-kiosk' });
      await usbPrinter.write(bytes);
      app.toast('ok', 'Test page sent — check the 8 mm frame and the gray wedge');
    } catch (e) {
      app.toast('error', (e as Error).message, 6000);
    } finally {
      usbTesting = false;
    }
  }


  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      app.toast('ok', 'Copied');
    } catch {
      app.toast('warn', 'Copy not available — select the text instead');
    }
  }

  const sel = $derived(printers.find((p) => p.id === selected));
  const hint = $derived(driverlessHint(sel?.deviceId));
  const usbAvail = usbPrinter.availability;
  const usbChoices = $derived(sel?.backend === 'usb-direct' ? PANTUM_DIRECT_OPTIONS : null);
  const shownOptions = $derived<DriverOption[]>(options.length ? options : (usbChoices ?? []));
</script>

<div class="pg-head">
  <div>
    <h1>Printer</h1>
    <p>Print through the station (CUPS or IPP), straight to a USB BP2310 from this tablet, or via the Android print dialog.</p>
  </div>
  <div class="seg">
    <button aria-pressed={section === 'printers'} onclick={() => (section = 'printers')}>Printers</button>
    <button aria-pressed={section === 'profiles'} onclick={() => (section = 'profiles')}>Media profiles & calibration</button>
  </div>
</div>

{#if section === 'profiles'}
  <MediaProfiles {printers} options={app.printPath === 'usb-direct' && !options.length ? PANTUM_DIRECT_OPTIONS : shownOptions} printerId={selected} />
{:else}
  <section class="panel path">
    <h2><Icon name="printer" size={18} /> Print path</h2>
    <div class="paths">
      <button class="pathbtn" aria-pressed={app.settings.printPath === 'station'} onclick={() => setPath('station')}>
        <strong>Station (silent)</strong>
        <span>Kiosk → station → printer. No dialogs, every driver setting. Recommended.</span>
      </button>
      <button class="pathbtn" aria-pressed={app.settings.printPath === 'usb-direct'} onclick={() => setPath('usb-direct')}>
        <strong>USB from this tablet</strong>
        <span>Tablet → USB-C OTG → BP2310 with Orbit’s own Pantum driver. No station or laptop needed.</span>
      </button>
      <button class="pathbtn" aria-pressed={app.settings.printPath === 'dialog'} onclick={() => setPath('dialog')}>
        <strong>System print dialog</strong>
        <span>Tablet renders the badge and opens Android printing (Pantum app / Mopria). One extra tap.</span>
      </button>
    </div>
    <div class="row-gap dev">
      <span class="k">This tablet:</span>
      <div class="seg">
        <button aria-pressed={app.printPathOverride === null} onclick={() => app.setPrintPathOverride(null)}>Follow station</button>
        <button aria-pressed={app.printPathOverride === 'station'} onclick={() => app.setPrintPathOverride('station')}>Station</button>
        <button aria-pressed={app.printPathOverride === 'usb-direct'} onclick={() => app.setPrintPathOverride('usb-direct')}>USB</button>
        <button aria-pressed={app.printPathOverride === 'dialog'} onclick={() => app.setPrintPathOverride('dialog')}>Dialog</button>
      </div>
    </div>
  </section>

  {#if app.printPath === 'usb-direct'}
    <section class="panel usb" data-testid="usb-panel">
      <h2><Icon name="usb" size={18} /> USB printer on this tablet <span class="sub">WebUSB · Orbit Pantum driver</span></h2>
      {#if !usbAvail.ok}
        <div class="callout"><Icon name="alert" size={20} /><div>{usbAvail.message}</div></div>
      {:else}
        <div class="usbrow">
          <span class="chip {usbPrinter.connected ? 'ok' : 'bad'}">{usbPrinter.connected ? 'Connected' : 'Not connected'}</span>
          <strong class="grow">{usbPrinter.connected ? usbPrinter.model : 'Plug the BP2310 into the tablet with a USB-C OTG adapter'}</strong>
          <button class="btn {usbPrinter.connected ? '' : 'primary'}" onclick={connectUsb}><Icon name="usb" size={18} /> {usbPrinter.connected ? 'Reconnect' : 'Connect USB printer'}</button>
          <button class="btn" disabled={!usbPrinter.connected || usbTesting} onclick={usbTestPage}><Icon name="file" size={18} /> {usbTesting ? 'Sending…' : 'A4 test page'}</button>
        </div>
        {#if usbPrinter.deviceId}<div class="kv" style="margin-top:8px"><span class="k">IEEE-1284 ID</span><code class="mono wrap">{usbPrinter.deviceId}</code></div>{/if}
        {#if usbPrinter.lastError && !usbPrinter.connected}<p class="k" style="margin-top:6px">{usbPrinter.lastError}</p>{/if}
      {/if}
      <p class="k" style="margin-top:8px">Paper size, type (synthetic → heaviest type, manual slot), darkness and calibration come from the event’s media profile. While the USB-C port drives the printer the tablet usually can’t charge — start the event fully charged.</p>
    </section>
  {/if}

  <div class="cols top">
    <section class="panel">
      <h2><Icon name="printer" size={18} /> Configured printers <span class="sub">{printers.length}</span></h2>
      <ul class="plist">
        {#each printers as p (p.id)}
          <li class:sel={p.id === selected}>
            <button class="pmain" onclick={() => select(p.id)}>
              <span class="pi"><Icon name={p.backend === 'cups' || p.backend === 'usb-direct' ? 'usb' : p.backend === 'ipp' ? 'wifi' : 'file'} size={20} /></span>
              <span class="pt">
                <strong>{p.name}</strong>
                <small class="mono">{p.backend.toUpperCase()} · {p.queue ?? p.uri ?? ''}</small>
              </span>
              {#if p.isDefault}<span class="chip accent">Default</span>{/if}
              <span class="chip {p.state === 'idle' ? 'ok' : p.state === 'processing' ? 'accent' : 'bad'}">{p.summary || p.state}</span>
            </button>
            {#if p.tonerPercent != null}
              <div class="toner"><span class="k">Toner</span><div class="meter"><i style="transform:scaleX({p.tonerPercent / 100})" class:low={p.tonerPercent < 15}></i></div><span class="k">{p.tonerPercent}%</span></div>
            {/if}
            <div class="row-gap acts">
              {#if !p.isDefault}<button class="btn sm" onclick={() => setDefault(p)}>Set default</button>{/if}
              <button class="btn sm" onclick={() => test(p)}><Icon name="file" size={16} /> Test page</button>
            </div>
          </li>
        {:else}
          <li class="k">No printers yet — run discovery.</li>
        {/each}
      </ul>
    </section>

    <section class="panel">
      <h2><Icon name="search" size={18} /> Find printers</h2>
      <p class="k">Looks for USB printers on the station (<span class="mono">/dev/usb/lp*</span>, <span class="mono">lpinfo -v</span>), CUPS queues and network printers (mDNS).</p>
      <button class="btn primary" style="margin:10px 0 12px" disabled={discovering} onclick={discover}><Icon name="sync" size={18} /> {discovering ? 'Searching…' : 'Discover'}</button>
      {#if advice}
        <div class="callout info advice"><Icon name="info" size={20} /><div>{advice}</div></div>
      {/if}
      {#if found}
        <ul class="found">
          {#each found as d}
            <li>
              <span class="pi sm"><Icon name={d.source === 'mdns' ? 'wifi' : 'usb'} size={18} /></span>
              <span class="pt">
                <strong>{d.name}</strong>
                <small class="mono">{d.source === 'usb-direct' ? 'USB DIRECT' : d.source.toUpperCase()} · {d.source === 'usb' ? (d.deviceUri ?? '') : (d.queue ?? d.uri ?? d.deviceUri ?? '')}</small>
              </span>
              {#if d.configured}
                <span class="chip ok">Added</span>
              {:else if d.source === 'usb-direct' && d.supported === false}
                <span class="chip">Not a BP2300/2310</span>
              {:else if d.source === 'usb'}
                <button class="btn sm" onclick={() => cupsSetup(d)}>Create queue</button>
              {:else}
                <button class="btn sm" onclick={() => add({ backend: d.backend, queue: d.queue, uri: d.uri, name: d.name })}>Add</button>
              {/if}
            </li>
          {:else}
            <li class="k">Nothing found. Is the printer switched on and connected?</li>
          {/each}
        </ul>
      {/if}
      {#if cupsCmd}
        <div class="cmd">
          <p class="k">{cupsCmd.output ?? (cupsCmd.ok ? 'Queue created.' : 'Run on the station:')}</p>
          <pre class="mono">{cupsCmd.command}</pre>
          <button class="btn sm" onclick={() => copy(cupsCmd!.command)}><Icon name="copy" size={16} /> Copy</button>
        </div>
      {/if}
      <div class="byip">
        <label class="field"><span>Add network printer by IP or URI</span>
          <input class="input" bind:value={ip} placeholder="192.168.1.50 or ipp://…/ipp/print" inputmode="url" autocapitalize="off" />
        </label>
        <button class="btn" disabled={!ip.trim()} onclick={addByIp}><Icon name="plus" size={18} /> Add</button>
      </div>
    </section>
  </div>

  {#if sel}
    <div class="cols">
      <section class="panel">
        <h2><Icon name="info" size={18} /> Device <span class="sub">{sel.makeAndModel ?? ''}</span></h2>
        {#if sel.deviceId}
          <div class="kv"><span class="k">IEEE-1284 ID</span><code class="mono wrap">{sel.deviceId}</code></div>
          <div class="kv"><span class="k">Command set</span><span>{#each hint.commandSets as c}<span class="chip">{c}</span> {/each}</span></div>
        {/if}
        <div class="callout {hint.driverless ? 'info' : ''}" style="margin-top:10px">
          <Icon name={hint.driverless ? 'info' : 'alert'} size={20} />
          <div>{hint.note}</div>
        </div>
      </section>
      <section class="panel">
        <h2><Icon name="settings" size={18} /> Live driver options <span class="sub">{sel.backend === 'cups' ? 'lpoptions -l' : sel.backend === 'usb-direct' ? 'Orbit Pantum driver' : 'IPP'}</span></h2>
        {#if optLoading}
          <p class="k">Reading options…</p>
        {:else if options.length || usbChoices}
          <table class="tbl">
            <tbody>
              {#each shownOptions as o}
                <tr>
                  <td><strong>{o.label}</strong><div class="k mono">{o.key}</div></td>
                  <td class="choices">{#each o.choices as c}<span class="chip" class:accent={c === o.default}>{c}</span> {/each}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <p class="k" style="margin-top:8px">Pick these per paper in <button class="link" onclick={() => (section = 'profiles')}>Media profiles</button>.</p>
        {:else}
          <p class="k">This printer exposes no driver options.</p>
        {/if}
      </section>
    </div>
  {/if}
{/if}

<style>
  .path {
    margin-bottom: 14px;
  }
  .usb {
    margin-bottom: 14px;
  }
  .usbrow {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .usbrow .grow {
    flex: 1 1 200px;
    min-width: 0;
  }
  .advice {
    margin-bottom: 10px;
  }
  .paths {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .pathbtn {
    text-align: left;
    padding: 14px 16px;
    border-radius: 14px;
    border: 1px solid var(--line-2);
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: transform 0.12s var(--ease);
  }
  .pathbtn:active {
    transform: scale(0.99);
  }
  .pathbtn span {
    font-size: 13.5px;
    color: var(--ink-2);
  }
  .pathbtn[aria-pressed='true'] {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .dev {
    margin-top: 12px;
  }
  .top {
    margin-bottom: 14px;
  }
  .plist,
  .found {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .plist li {
    border: 1px solid var(--line);
    border-radius: 14px;
    padding: 10px 12px;
  }
  .plist li.sel {
    border-color: var(--accent-line);
    background: var(--surface-2);
  }
  .pmain {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    text-align: left;
    flex-wrap: wrap;
  }
  .pi {
    width: 38px;
    height: 38px;
    border-radius: 11px;
    display: grid;
    place-items: center;
    background: var(--surface-2);
    color: var(--ink-2);
    flex: none;
  }
  .pi.sm {
    width: 32px;
    height: 32px;
  }
  .pt {
    flex: 1;
    min-width: 120px;
    display: flex;
    flex-direction: column;
  }
  .pt strong {
    font-size: 14.5px;
  }
  .pt small {
    color: var(--ink-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .toner {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 10px;
    align-items: center;
    margin-top: 10px;
  }
  .toner i.low {
    background: var(--bad);
  }
  .acts {
    margin-top: 10px;
  }
  .found li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
  }
  .cmd {
    margin-top: 12px;
    padding: 12px;
    border-radius: 12px;
    background: var(--surface-2);
  }
  pre {
    white-space: pre-wrap;
    word-break: break-all;
    margin: 6px 0 10px;
  }
  .byip {
    display: flex;
    gap: 8px;
    align-items: flex-end;
    margin-top: 14px;
  }
  .byip .field {
    flex: 1;
  }
  .kv {
    display: grid;
    grid-template-columns: 110px 1fr;
    gap: 10px;
    padding: 6px 0;
    align-items: baseline;
  }
  .wrap {
    word-break: break-all;
  }
  .choices {
    line-height: 2;
  }
  .link {
    color: var(--accent);
    font-weight: 600;
    text-decoration: underline;
  }
  @media (orientation: portrait) {
    .paths {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
