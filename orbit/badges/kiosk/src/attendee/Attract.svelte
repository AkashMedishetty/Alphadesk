<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import { warmRenderer } from '../lib/renderer.ts';

  const s = $derived(app.settings);
  // 7x7 QR-ish glyph for the illustration: three finder squares plus a little noise.
  const QR_ART = '1110111101010111101110001010111010110110111101110'.split('').map((c) => c === '1');
  const meta = $derived([s.eventDate, s.venue].filter(Boolean).join(' · '));

  // Long-press the corner mark for 1.2 s to open staff mode (the lock button works too).
  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  function pressStart() {
    pressTimer = setTimeout(() => void app.enterStaff(), 1200);
  }
  function pressEnd() {
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = null;
  }

  function start(to: 'search' | 'scan' | 'walkup') {
    void warmRenderer().catch(() => undefined);
    app.go({ name: to });
  }
</script>

<main class="attract">
  <header>
    <button class="mark" onpointerdown={pressStart} onpointerup={pressEnd} onpointerleave={pressEnd} aria-label="Orbit Badge Station">
      <span class="logo"><Icon name="badge" size={20} stroke={2.2} /></span>
      <span class="brand">Badge Station</span>
    </button>
    <div class="right">
      <StatusPill />
      <button class="btn icon ghost staff" onclick={() => app.enterStaff()} aria-label="Staff mode"><Icon name="lock" size={20} /></button>
    </div>
  </header>

  <section class="hero">
    <div class="copy rise">
      {#if meta}<p class="eyebrow">{meta}</p>{/if}
      <h1>{s.eventName}</h1>
      <p class="lede">Welcome. Check in and print your badge in seconds.</p>
    </div>

    <div class="actions rise" style="animation-delay:.06s">
      <button class="tile primary" onclick={() => start('search')}>
        <span class="ic"><Icon name="search" size={30} stroke={2.2} /></span>
        <span class="tt">
          <strong>Tap to check in</strong>
          <small>Find your name</small>
        </span>
        <Icon name="arrowRight" size={26} class="go" />
      </button>
      <button class="tile" onclick={() => start('scan')}>
        <span class="ic"><Icon name="qr" size={30} stroke={2} /></span>
        <span class="tt">
          <strong>Scan your QR</strong>
          <small>From your confirmation email</small>
        </span>
        <Icon name="arrowRight" size={26} class="go" />
      </button>
      {#if s.walkupEnabled}
        <button class="walkup" onclick={() => start('walkup')}>
          <Icon name="userPlus" size={20} /> Not registered yet? <u>Register here</u>
        </button>
      {/if}
    </div>

    <div class="art" aria-hidden="true">
      <div class="hang">
      <div class="lanyard"></div>
      <div class="card">
        <div class="clip"></div>
        <div class="ev">{s.eventName}</div>
        <div class="rule"></div>
        <div class="nm">Your<br />name</div>
        <div class="co">Your company</div>
        <div class="qr">
          {#each QR_ART as on}<i class:on></i>{/each}
        </div>
        <div class="band">Delegate</div>
      </div>
      </div>
    </div>
  </section>

  <footer class="hint">
    <Icon name="scan" size={18} /> Have a printed QR? Hold it under the scanner any time.
  </footer>
</main>

<style>
  .attract {
    height: 100%;
    display: grid;
    grid-template-rows: auto 1fr auto;
    padding: 20px 32px 18px;
    background:
      radial-gradient(1200px 600px at 110% -10%, var(--accent-soft), transparent 60%),
      var(--bg);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .mark {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 6px 0;
  }
  .logo {
    width: 36px;
    height: 36px;
    border-radius: 11px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--accent-ink);
  }
  .brand {
    font-weight: 700;
    font-size: 15px;
    letter-spacing: -0.01em;
  }
  .right {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .staff {
    color: var(--ink-3);
  }

  .hero {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 0.75fr);
    grid-template-rows: auto auto;
    grid-template-areas: 'copy art' 'actions art';
    align-content: center;
    column-gap: 40px;
    row-gap: 28px;
    min-height: 0;
  }
  .copy {
    grid-area: copy;
    align-self: end;
  }
  .copy .eyebrow {
    margin-bottom: 12px;
  }
  h1 {
    font-size: clamp(40px, 6.4vw, 72px);
    line-height: 0.98;
    font-weight: 800;
    letter-spacing: -0.035em;
    overflow-wrap: anywhere;
  }
  .lede {
    margin-top: 14px;
    font-size: 19px;
    color: var(--ink-2);
    max-width: 30ch;
  }
  .actions {
    grid-area: actions;
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-self: start;
    max-width: 520px;
  }
  .tile {
    display: flex;
    align-items: center;
    gap: 18px;
    min-height: 88px;
    padding: 0 24px 0 18px;
    border-radius: 24px;
    background: var(--surface);
    border: 1px solid var(--line);
    text-align: left;
    transition: transform 0.14s var(--ease);
  }
  .tile:active {
    transform: scale(0.98);
  }
  .tile .ic {
    width: 56px;
    height: 56px;
    border-radius: 17px;
    display: grid;
    place-items: center;
    background: var(--surface-2);
    color: var(--ink);
    flex: none;
  }
  .tile .tt {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .tile strong {
    font-size: 23px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .tile small {
    font-size: 15px;
    color: var(--ink-2);
  }
  .tile :global(.go) {
    color: var(--ink-3);
  }
  .tile.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }
  .tile.primary .ic {
    background: rgba(255, 255, 255, 0.16);
    color: inherit;
  }
  .tile.primary small,
  .tile.primary :global(.go) {
    color: inherit;
    opacity: 0.8;
  }
  .walkup {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 56px;
    padding: 0 6px;
    font-size: 16px;
    color: var(--ink-2);
  }
  .walkup u {
    color: var(--ink);
    font-weight: 700;
    text-decoration-thickness: 2px;
    text-underline-offset: 4px;
  }

  /* badge illustration */
  .art {
    grid-area: art;
    position: relative;
    display: grid;
    place-items: center;
    min-height: 0;
  }
  /* The lanyard hangs from the card's clip and sways with it (one transform for both). */
  .hang {
    position: relative;
    display: flex;
    width: min(250px, 100%);
    transform: rotate(4deg);
    animation: float 6s ease-in-out infinite;
  }
  .lanyard {
    position: absolute;
    left: 50%;
    bottom: calc(100% - 18px);
    width: 64px;
    height: 84px;
    margin-left: -32px;
    border: 8px solid var(--accent);
    border-bottom: 0;
    border-top: 0;
    opacity: 0.9;
    -webkit-mask-image: linear-gradient(to top, #000 45%, transparent);
    mask-image: linear-gradient(to top, #000 45%, transparent);
  }
  .card {
    position: relative;
    width: 100%;
    aspect-ratio: 105 / 148;
    background: #fff;
    color: #111;
    border-radius: 14px;
    padding: 9% 9% 0;
    box-shadow: var(--paper-shadow);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  @keyframes float {
    0%,
    100% {
      transform: rotate(4deg) translateY(0);
    }
    50% {
      transform: rotate(2.5deg) translateY(-8px);
    }
  }
  .clip {
    position: absolute;
    top: 10px;
    left: 50%;
    width: 44px;
    height: 9px;
    margin-left: -22px;
    border-radius: 5px;
    background: #e7e5df;
  }
  .ev {
    margin-top: 10px;
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .rule {
    height: 1.5px;
    background: #111;
    margin: 8px 0 14px;
  }
  .nm {
    font-size: 34px;
    line-height: 0.95;
    font-weight: 800;
    letter-spacing: -0.04em;
  }
  .co {
    margin-top: 8px;
    font-size: 11px;
    font-weight: 700;
    color: #555;
  }
  .qr {
    margin: auto 0 10px auto;
    width: 46px;
    height: 46px;
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 1px;
  }
  .qr i.on {
    background: #111;
  }
  .band {
    margin: 0 -11% 0;
    height: 15%;
    background: #111;
    color: #fff;
    display: grid;
    place-items: center;
    font-size: 15px;
    font-weight: 800;
    letter-spacing: 0.18em;
    text-transform: uppercase;
  }
  .hint {
    display: flex;
    align-items: center;
    gap: 9px;
    justify-content: center;
    color: var(--ink-3);
    font-size: 14px;
  }

  @media (orientation: portrait) {
    .attract {
      padding: 20px 24px 18px;
    }
    .hero {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr) auto;
      grid-template-areas: 'copy' 'art' 'actions';
      row-gap: 20px;
      align-content: stretch;
    }
    .copy {
      align-self: start;
      padding-top: 18px;
    }
    .art {
      padding-top: 56px;
    }
    .hang {
      width: auto;
      height: min(330px, 100%);
    }
    .card {
      width: auto;
      height: 100%;
    }
    .actions {
      max-width: none;
    }
  }
  @media (max-height: 560px) and (orientation: landscape) {
    .tile {
      min-height: 76px;
    }
    .lede {
      font-size: 17px;
    }
  }
</style>
