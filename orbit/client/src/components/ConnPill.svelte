<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  const label = $derived(
    store.demo ? 'Demo' : store.conn === 'live' ? 'Live' : store.conn === 'offline' ? 'Offline' : store.conn === 'connecting' ? 'Connecting' : 'Reconnecting',
  );
  const tone = $derived(store.conn === 'live' ? 'success' : store.conn === 'offline' ? 'urgent' : 'warn');
</script>

<span class="pill {tone}" role="status" aria-live="polite" title="Connection to your hub">
  <span class="dot" class:live={tone === 'success'} class:urgent={tone === 'urgent'} class:warn={tone === 'warn'} class:pulse={tone === 'warn'}></span>
  {label}
</span>
