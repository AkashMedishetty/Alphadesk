<script lang="ts">
  import { app, type StaffTab } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import Dashboard from './Dashboard.svelte';
  import Attendees from './Attendees.svelte';
  import Batch from './Batch.svelte';
  import Import from './Import.svelte';
  import Designer from './Designer.svelte';
  import PrinterSetup from './PrinterSetup.svelte';
  import Settings from './Settings.svelte';

  const TABS: Array<{ id: StaffTab; label: string; icon: string }> = [
    { id: 'dashboard', label: 'Dashboard', icon: 'grid' },
    { id: 'attendees', label: 'Attendees', icon: 'users' },
    { id: 'batch', label: 'Batch print', icon: 'layers' },
    { id: 'import', label: 'Import CSV', icon: 'upload' },
    { id: 'designer', label: 'Badge design', icon: 'palette' },
    { id: 'printer', label: 'Printer', icon: 'printer' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];
  const tab = $derived(app.route.name === 'staff' ? app.route.tab : 'dashboard');
  const arg = $derived(app.route.name === 'staff' ? app.route.arg : undefined);
</script>

<div class="staff">
  <nav class="rail" aria-label="Staff" data-hscroll>
    <div class="who">
      <span class="logo"><Icon name="badge" size={18} stroke={2.2} /></span>
      <div class="wt">
        <strong>Staff</strong>
        <small>{app.settings.eventName}</small>
      </div>
    </div>
    <ul>
      {#each TABS as t}
        <li>
          <button class="item" aria-current={tab === t.id ? 'page' : undefined} onclick={() => app.go({ name: 'staff', tab: t.id })}>
            <Icon name={t.icon} size={20} />
            <span>{t.label}</span>
          </button>
        </li>
      {/each}
    </ul>
    <div class="foot">
      <StatusPill onclick={() => app.go({ name: 'staff', tab: 'settings' })} />
      <button class="btn lock" onclick={() => app.lockStaff()} aria-label="Lock and exit staff mode"><Icon name="lock" size={18} /> <span class="lbl">Lock & exit</span></button>
    </div>
  </nav>

  <section class="main scroll">
    {#key tab}
      <div class="page fade">
        {#if tab === 'dashboard'}<Dashboard />
        {:else if tab === 'attendees'}<Attendees {arg} />
        {:else if tab === 'batch'}<Batch />
        {:else if tab === 'import'}<Import />
        {:else if tab === 'designer'}<Designer />
        {:else if tab === 'printer'}<PrinterSetup />
        {:else if tab === 'settings'}<Settings />
        {/if}
      </div>
    {/key}
  </section>
</div>

<style>
  .staff {
    height: 100%;
    display: grid;
    grid-template-columns: 210px minmax(0, 1fr);
    background: var(--bg);
  }
  .rail {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 16px 12px 14px;
    border-right: 1px solid var(--line);
    background: var(--bg-2);
    min-height: 0;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 6px 14px;
  }
  .logo {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--accent-ink);
    flex: none;
  }
  .wt {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .wt strong {
    font-size: 15px;
  }
  .wt small {
    font-size: 12px;
    color: var(--ink-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    height: 46px;
    padding: 0 12px;
    border-radius: 12px;
    font-weight: 600;
    font-size: 15px;
    color: var(--ink-2);
    transition: transform 0.1s var(--ease);
  }
  .item:active {
    transform: scale(0.98);
  }
  .item[aria-current='page'] {
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--line);
  }
  .item[aria-current='page'] :global(.icon) {
    color: var(--accent);
  }
  .foot {
    margin-top: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .foot :global(.pill) {
    width: 100%;
    overflow: hidden;
  }
  .lock {
    width: 100%;
  }
  .main {
    min-height: 0;
    height: 100%;
  }
  .page {
    padding: 22px 26px 40px;
    max-width: 1100px;
  }

  /* shared staff styles */
  .staff :global(.pg-head) {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 18px;
    flex-wrap: wrap;
  }
  .staff :global(.pg-head h1) {
    font-size: 26px;
    font-weight: 800;
    letter-spacing: -0.025em;
  }
  .staff :global(.pg-head p) {
    color: var(--ink-2);
    font-size: 14.5px;
    margin-top: 2px;
  }
  .staff :global(.panel) {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 18px;
    padding: 18px;
  }
  .staff :global(.panel h2) {
    font-size: 16px;
    font-weight: 700;
    margin-bottom: 12px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .staff :global(.panel h2 .sub) {
    margin-left: auto;
    font-weight: 500;
    font-size: 13px;
    color: var(--ink-3);
  }
  .staff :global(.cols) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .staff :global(.stack) {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .staff :global(.tbl) {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  .staff :global(.tbl th) {
    text-align: left;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-3);
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
  }
  .staff :global(.tbl td) {
    padding: 10px;
    border-bottom: 1px solid var(--line);
    vertical-align: middle;
  }
  .staff :global(.tbl tr:last-child td) {
    border-bottom: 0;
  }
  .staff :global(.row-gap) {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .staff :global(.form-grid) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 14px;
  }
  .staff :global(.form-grid .wide) {
    grid-column: 1 / -1;
  }
  .staff :global(.callout) {
    display: flex;
    gap: 12px;
    padding: 14px 16px;
    border-radius: 14px;
    background: var(--warn-soft);
    color: var(--ink);
    font-size: 14px;
    line-height: 1.5;
  }
  .staff :global(.callout .icon) {
    color: var(--warn);
    margin-top: 1px;
  }
  .staff :global(.callout.info) {
    background: var(--accent-soft);
  }
  .staff :global(.callout.info .icon) {
    color: var(--accent);
  }
  .staff :global(.meter) {
    height: 8px;
    border-radius: 99px;
    background: var(--line);
    overflow: hidden;
  }
  .staff :global(.meter > i) {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
    transform-origin: left;
  }
  .staff :global(.mono) {
    font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
    font-size: 12.5px;
  }
  .staff :global(.k) {
    font-size: 12.5px;
    color: var(--ink-3);
  }

  @media (orientation: portrait) {
    .staff {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .rail {
      flex-direction: row;
      align-items: center;
      padding: 10px 12px;
      border-right: 0;
      border-bottom: 1px solid var(--line);
      overflow-x: auto;
      gap: 4px;
    }
    .who {
      padding: 0 6px 0 0;
    }
    .wt {
      display: none;
    }
    ul {
      flex-direction: row;
    }
    .item {
      width: auto;
      padding: 0 12px;
      white-space: nowrap;
    }
    .item span {
      display: none;
    }
    .item[aria-current='page'] span {
      display: inline;
    }
    .foot {
      margin: 0 0 0 auto;
      flex-direction: row;
    }
    .foot :global(.pill) {
      display: none;
    }
    .lock {
      width: auto;
      white-space: nowrap;
      padding: 0 14px;
    }
    /* icon-only in the top bar so all seven tabs fit at 600px */
    .lock :global(.lbl) {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
    .page {
      padding: 18px 16px 40px;
    }
    .staff :global(.cols) {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
