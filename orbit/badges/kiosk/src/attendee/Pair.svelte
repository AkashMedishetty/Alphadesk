<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import PinPad from '../components/PinPad.svelte';
  import Icon from '../components/Icon.svelte';

  let open = $state(true);
</script>

<main class="pair">
  <div class="card rise">
    <div class="ic"><Icon name="printer" size={30} /></div>
    <h1>Connect this kiosk</h1>
    <p class="muted">Enter the station’s staff PIN to pair this tablet. You only need to do this once.</p>
    <p class="faint small">Station: {location.host || 'this device'}</p>
    <button class="btn xl primary" onclick={() => (open = true)}><Icon name="lock" /> Enter PIN</button>
  </div>
  {#if open}
    <PinPad title="Pair kiosk" reason="Staff PIN of the badge station" verify={(pin) => app.pair(pin)} onresult={() => (open = false)} />
  {/if}
</main>

<style>
  .pair {
    height: 100%;
    display: grid;
    place-items: center;
    padding: 24px;
  }
  .card {
    max-width: 460px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .ic {
    width: 72px;
    height: 72px;
    border-radius: 22px;
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent);
  }
  h1 {
    font-size: 34px;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  .small {
    font-size: 13px;
    margin-bottom: 10px;
  }
</style>
