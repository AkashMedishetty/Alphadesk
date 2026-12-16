<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import type { Attendee } from '../lib/types.ts';
  import type { SearchHit } from '../lib/search.ts';

  let q = $state('');
  let input: HTMLInputElement | undefined = $state();
  let hits = $state.raw<SearchHit<Attendee>[]>([]);
  let searchMs = $state(0);

  $effect(() => {
    void app.dataVersion;
    const t0 = performance.now();
    hits = q.trim().length ? app.search(q, 24) : [];
    // Local first: reading `searchMs` back inside this effect would make it depend on the state it
    // just wrote and re-run itself (dozens of searches per keystroke on a throttled CPU).
    const ms = performance.now() - t0;
    searchMs = ms;
    app.perf.searchMs = ms;
  });

  onMount(() => {
    // Focus opens the soft keyboard on Android; small delay lets the screen transition settle.
    const t = setTimeout(() => input?.focus(), 60);
    return () => clearTimeout(t);
  });

  function initials(a: Attendee) {
    return ((a.first[0] ?? '') + (a.last[0] ?? '')).toUpperCase() || '?';
  }

  function open(a: Attendee) {
    input?.blur();
    app.go({ name: 'confirm', id: a.id });
  }

  function onkey(e: KeyboardEvent) {
    if (e.key === 'Enter' && hits.length === 1) open(hits[0]!.item);
    if (e.key === 'Escape') app.home();
  }
  const fuzzyOnly = $derived(hits.length > 0 && hits.every((h) => h.fuzzy));
</script>

<main class="search">
  <header>
    <button class="btn lg ghost back" onclick={() => app.home()}><Icon name="back" /> Start over</button>
    <div class="ttl">Find your name</div>
    <StatusPill />
  </header>

  <div class="bar">
    <label class="box">
      <Icon name="search" size={26} stroke={2.2} />
      <span class="sr-only">Search attendees</span>
      <input
        bind:this={input}
        bind:value={q}
        onkeydown={onkey}
        type="search"
        inputmode="search"
        enterkeyhint="search"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="words"
        spellcheck="false"
        placeholder="Type your first or last name"
        data-testid="search-input"
      />
      {#if q}
        <button class="clear" onclick={() => ((q = ''), input?.focus())} aria-label="Clear"><Icon name="x" size={22} /></button>
      {/if}
    </label>
  </div>

  <section class="results scroll" data-testid="results">
    {#if !q.trim()}
      <div class="empty rise">
        <div class="big"><Icon name="keyboard" size={34} stroke={1.8} /></div>
        <h2>Start typing your name</h2>
        <p class="muted">Two or three letters is usually enough. You can also type your company or registration ID.</p>
        <div class="alt">
          <button class="btn lg" onclick={() => app.go({ name: 'scan' })}><Icon name="qr" /> Scan QR instead</button>
          {#if app.settings.walkupEnabled}
            <button class="btn lg" onclick={() => app.go({ name: 'walkup' })}><Icon name="userPlus" /> I’m not registered</button>
          {/if}
        </div>
      </div>
    {:else if hits.length === 0}
      <div class="empty rise">
        <div class="big warn"><Icon name="search" size={34} stroke={1.8} /></div>
        <h2>No one found for “{q.trim()}”</h2>
        <p class="muted">Check the spelling, try just your last name — or register now and get your badge.</p>
        <div class="alt">
          {#if app.settings.walkupEnabled}
            <button class="btn lg primary" onclick={() => app.go({ name: 'walkup' })}><Icon name="userPlus" /> Register as a walk-up</button>
          {/if}
          <button class="btn lg" onclick={() => app.go({ name: 'scan' })}><Icon name="qr" /> Scan QR</button>
        </div>
      </div>
    {:else}
      {#if fuzzyOnly}<p class="note">No exact match — did you mean:</p>{/if}
      <ul class="grid">
        {#each hits as h (h.item.id)}
          {@const a = h.item}
          <li>
            <button class="result" onclick={() => open(a)}>
              <span class="av">{initials(a)}</span>
              <span class="who">
                <strong>{a.first} {a.last}</strong>
                <span class="co">{a.company || a.title || '—'}</span>
              </span>
              <span class="meta">
                {#if a.category}<span class="chip">{a.category}</span>{/if}
                {#if a.printedCount > 0}<span class="chip ok"><Icon name="check" size={14} stroke={3} /> Printed</span>{/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
      <p class="foot faint">{hits.length >= 24 ? 'Showing the best 24 matches — keep typing to narrow down.' : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`}</p>
    {/if}
  </section>
</main>

<style>
  .search {
    height: 100%;
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    background: var(--bg);
  }
  header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    padding: 14px 24px 0 12px;
  }
  header :global(.pill) {
    justify-self: end;
  }
  .back {
    justify-self: start;
    color: var(--ink-2);
  }
  .ttl {
    font-weight: 700;
    font-size: 17px;
  }
  .bar {
    padding: 12px 24px 14px;
  }
  .box {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 76px;
    padding: 0 12px 0 24px;
    border-radius: 22px;
    background: var(--surface);
    border: 2px solid var(--accent);
    box-shadow: 0 0 0 6px var(--accent-soft);
    color: var(--ink-3);
  }
  .box input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    outline: 0;
    background: transparent;
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .box input::placeholder {
    color: var(--ink-3);
    font-weight: 500;
  }
  .box input::-webkit-search-cancel-button {
    display: none;
  }
  .clear {
    width: 56px;
    height: 56px;
    border-radius: 16px;
    display: grid;
    place-items: center;
    color: var(--ink-2);
    background: var(--surface-2);
  }
  .results {
    padding: 4px 24px 24px;
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .result {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 92px;
    padding: 14px 18px;
    border-radius: 20px;
    background: var(--surface);
    border: 1px solid var(--line);
    text-align: left;
    transition: transform 0.12s var(--ease);
  }
  .result:active {
    transform: scale(0.98);
    border-color: var(--accent);
  }
  .av {
    width: 54px;
    height: 54px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 800;
    font-size: 18px;
    letter-spacing: 0.02em;
    flex: none;
  }
  .who {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .who strong {
    font-size: 21px;
    font-weight: 800;
    letter-spacing: -0.02em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .co {
    font-size: 15px;
    color: var(--ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
    flex: none;
  }
  .note {
    margin: 2px 0 10px;
    font-weight: 600;
    color: var(--warn);
  }
  .foot {
    margin-top: 14px;
    text-align: center;
    font-size: 14px;
  }
  .empty {
    max-width: 560px;
    margin: 4vh auto 0;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }
  .empty h2 {
    font-size: 26px;
    font-weight: 800;
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
  }
  .empty p {
    font-size: 17px;
  }
  .big {
    width: 76px;
    height: 76px;
    border-radius: 24px;
    display: grid;
    place-items: center;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--ink-2);
    margin-bottom: 6px;
  }
  .big.warn {
    color: var(--warn);
  }
  .alt {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    justify-content: center;
    margin-top: 14px;
  }
  @media (orientation: portrait) {
    header {
      padding: 14px 16px 0 4px;
    }
    .bar,
    .results {
      padding-left: 16px;
      padding-right: 16px;
    }
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .ttl {
      display: none;
    }
    header {
      grid-template-columns: 1fr auto;
    }
  }
</style>
