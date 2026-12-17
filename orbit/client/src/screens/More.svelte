<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { relative } from '../lib/time.ts';
  import type { IconName } from '../lib/icons.ts';
  import Icon from '../components/Icon.svelte';
  import { isOrbitOS, tablet } from '../lib/orbitOs.ts';

  const orbitOS = isOrbitOS();

  const waiting = $derived(store.sessions.filter((s) => s.state === 'waiting').length);
  const dueNow = $derived(store.reminders.filter((r) => !r.done && Date.parse(r.dueAt) <= store.now).length);
  const items = $derived<Array<{ path: string; label: string; icon: IconName; meta: string; badge?: number }>>([
    { path: '/sessions', label: 'Agents', icon: 'sessions', meta: `${store.liveSessions.length} active`, badge: waiting },
    { path: '/reminders', label: 'Reminders', icon: 'reminders', meta: `${store.reminders.filter((r) => !r.done).length} open`, badge: dueNow },
    { path: '/devices', label: 'Devices', icon: 'devices', meta: `${store.devices.filter((d) => d.online).length} online` },
    { path: '/settings', label: 'Settings', icon: 'settings', meta: '' },
  ]);
  const notices = $derived(store.notices.slice(0, 20));
  const TONE: Record<string, string> = { urgent: 'urgent', warn: 'warn', success: 'live', info: 'accent' };

  function open(n: (typeof notices)[number]) {
    if (!n.read) void store.optimistic('notices', n.id, { read: true }, () => store.api('PATCH', `/notices/${n.id}`, { read: true }), 'Could not update');
    if (n.href) router.go(n.href);
  }
</script>

<div class="screen">
  <div class="screen-head"><h1>More</h1></div>
  {#if orbitOS}
    <div class="card list os">
      <button class="row" onclick={() => tablet.show('whatsapp').catch((e) => store.toast('urgent', (e as Error).message))}>
        <span class="ic wa"><Icon name="whatsapp" size={20} /></span>
        <span class="grow title">WhatsApp</span>
        <span class="meta">personal</span>
        <Icon name="chevron" size={18} />
      </button>
      <a class="row" href="#/tablet">
        <span class="ic"><Icon name="screen" size={20} /></span>
        <span class="grow title">This tablet</span>
        <span class="meta">Wi-Fi, brightness, power</span>
        <Icon name="chevron" size={18} />
      </a>
    </div>
  {/if}
  <div class="card list">
    {#each items as it (it.path)}
      <a class="row" href={'#' + it.path}>
        <span class="ic"><Icon name={it.icon} size={20} /></span>
        <span class="grow title">{it.label}</span>
        {#if it.badge}<span class="badge">{it.badge}</span>{/if}
        <span class="meta">{it.meta}</span>
        <Icon name="chevron" size={18} />
      </a>
    {/each}
  </div>

  <div class="section-head nh"><h2>Notifications</h2></div>
  {#if notices.length}
    <div class="card list">
      {#each notices as n (n.id)}
        <button class="row" class:unread={!n.read} onclick={() => open(n)}>
          <span class="dot {TONE[n.level]}"></span>
          <span class="grow">
            <span class="title clamp-1">{n.title}</span>
            {#if n.body}<span class="sub clamp-2">{n.body}</span>{/if}
          </span>
          <span class="meta">{relative(n.createdAt, store.now)}</span>
        </button>
      {/each}
    </div>
  {:else}
    <div class="card empty">No notifications.</div>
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
  }
  .grow {
    display: flex;
    flex-direction: column;
  }
  .row :global(svg:last-child) {
    color: var(--text-3);
  }
  .nh {
    margin-top: var(--s6);
  }
  .os {
    margin-bottom: var(--s3);
  }
  .wa {
    color: #25d366;
  }
  .unread .title {
    font-weight: 700;
  }
  button.row {
    font: inherit;
  }
</style>
