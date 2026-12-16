<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router, href } from '../lib/router.svelte.ts';
  import { NAV, TABS, MORE_SECTIONS, type NavItem } from '../lib/nav.ts';
  import Icon from './Icon.svelte';

  const counts = $derived({
    approvals: store.pendingApprovals.length,
    inbox: store.unreadInbox,
    sessions: store.sessions.filter((s) => s.state === 'waiting').length,
    reminders: store.reminders.filter((r) => !r.done && Date.parse(r.dueAt) <= store.now).length,
  });

  const isActive = (n: NavItem) =>
    n.section === 'more' ? MORE_SECTIONS.has(router.section) : n.section === router.section && !(n.section === '' && router.section === 'commands');
  const badge = (n: NavItem) => (n.badge ? counts[n.badge] : 0);
  const moreDot = $derived(counts.sessions + counts.reminders > 0);
</script>

<nav class="rail" aria-label="Primary">
  <a class="brand press" href={href('/')} aria-label="Orbit home">
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
      <circle cx="16" cy="16" r="10.5" fill="none" stroke="var(--accent)" stroke-width="2.2" opacity=".9" />
      <circle cx="16" cy="16" r="4.2" fill="var(--text)" />
      <circle cx="25.2" cy="10.4" r="2.6" fill="var(--accent)" />
    </svg>
  </a>
  <div class="rail-items">
    {#each NAV as n (n.path)}
      <a class="rail-item press" href={href(n.path)} aria-current={isActive(n) ? 'page' : undefined} aria-label={n.label}>
        <span class="ico">
          <Icon name={n.icon} size={22} />
          {#if badge(n) > 0}<span class="badge" class:accent={n.badge === 'sessions'}>{badge(n) > 99 ? '99+' : badge(n)}</span>{/if}
        </span>
        <span class="lbl">{n.label}</span>
      </a>
    {/each}
  </div>
  <a class="rail-item press" href={href('/settings')} aria-current={router.section === 'settings' ? 'page' : undefined} aria-label="Settings">
    <span class="ico"><Icon name="settings" size={22} /></span>
    <span class="lbl">Settings</span>
  </a>
</nav>

<nav class="tabbar" aria-label="Tabs">
  {#each TABS as n (n.path)}
    <a class="tab press" href={href(n.path)} aria-current={isActive(n) ? 'page' : undefined} aria-label={n.label}>
      <span class="ico">
        <Icon name={n.icon} size={23} />
        {#if badge(n) > 0}<span class="badge">{badge(n) > 99 ? '99+' : badge(n)}</span>{/if}
        {#if n.section === 'more' && moreDot}<span class="mdot"></span>{/if}
      </span>
      <span class="lbl">{n.label}</span>
    </a>
  {/each}
</nav>

<style>
  .rail {
    display: none;
  }
  .tabbar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 30;
    height: calc(var(--tabbar-h) + var(--safe-b));
    padding-bottom: var(--safe-b);
    display: flex;
    background: var(--bg);
  }
  .tab {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    color: var(--text-3);
    min-height: 44px;
  }
  .tab .lbl {
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.01em;
  }
  .tab[aria-current='page'] {
    color: var(--text);
  }
  .tab[aria-current='page'] .ico {
    color: var(--accent);
  }
  .ico {
    position: relative;
    display: inline-flex;
  }
  .ico .badge {
    position: absolute;
    top: -6px;
    left: 14px;
    box-shadow: 0 0 0 2px var(--bg);
  }
  .mdot {
    position: absolute;
    top: -1px;
    right: -3px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--bg);
  }

  @media (min-width: 600px) {
    .tabbar {
      display: none;
    }
    .rail {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: var(--rail-w);
      flex: none;
      padding: calc(14px + var(--safe-t)) 0 14px;
      border-right: 1px solid var(--line);
      background: var(--bg-2);
      gap: 6px;
    }
    .brand {
      display: grid;
      place-items: center;
      width: 48px;
      height: 48px;
      margin-bottom: 10px;
    }
    .rail-items {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 4px;
      overflow-y: auto;
      scrollbar-width: none;
    }
    .rail-item {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      width: 64px;
      padding: 8px 0 7px;
      border-radius: var(--r-sm);
      color: var(--text-3);
    }
    .rail-item .lbl {
      font-size: 10.5px;
      font-weight: 600;
    }
    .rail-item:hover {
      color: var(--text-2);
    }
    .rail-item[aria-current='page'] {
      color: var(--text);
      background: var(--surface-2);
    }
    .rail-item[aria-current='page'] .ico {
      color: var(--accent);
    }
    .rail .ico .badge {
      box-shadow: 0 0 0 2px var(--bg-2);
    }
  }
  /* Short landscape screens (the 960×600 tablet): keep the labels, just tighter. */
  @media (min-width: 600px) and (max-height: 640px) {
    .rail-item {
      gap: 2px;
      padding: 5px 0 4px;
    }
    .rail-item .lbl {
      font-size: 10px;
      line-height: 1.1;
    }
    .rail-item .ico :global(svg) {
      width: 20px;
      height: 20px;
    }
    .rail-items {
      gap: 2px;
    }
    .brand {
      width: 40px;
      height: 40px;
      margin-bottom: 2px;
    }
  }
</style>
