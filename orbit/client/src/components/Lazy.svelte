<script lang="ts" module>
  import type { Component } from 'svelte';
  export type Loader = () => Promise<{ default: Component<any> }>;
  const loaded = new Map<Loader, Component<any>>();
  /** Warm lazily-loaded screens (and the SW cache) once the app is idle. */
  export function preload(loaders: Loader[]) {
    for (const l of loaders) if (!loaded.has(l)) void l().then((m) => loaded.set(l, m.default)).catch(() => {});
  }
</script>

<script lang="ts">
  let { loader, props = {} }: { loader: Loader; props?: Record<string, unknown> } = $props();

  let version = $state(0);
  let failed = $state(false);
  // Synchronous when already loaded, so revisiting a screen never flashes.
  const Comp = $derived.by(() => {
    void version;
    return loaded.get(loader) ?? null;
  });

  $effect(() => {
    const l = loader;
    if (loaded.has(l)) return;
    failed = false;
    l().then(
      (m) => {
        loaded.set(l, m.default);
        version++;
      },
      () => (failed = true),
    );
  });
</script>

{#if Comp}
  <Comp {...props} />
{:else if failed}
  <div class="empty">
    <p>This screen couldn’t load. Check your connection.</p>
    <button class="btn sm" onclick={() => location.reload()}>Reload</button>
  </div>
{/if}
