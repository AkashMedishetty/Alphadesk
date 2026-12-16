<script lang="ts">
  import { app, toRenderAttendee } from '../lib/app.svelte.ts';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import BadgePreview from '../components/BadgePreview.svelte';
  import type { DesignOptions } from '../lib/types.ts';

  // Use the event data's spelling of each category (a CSV's "DELEGATE" rather than the default "Delegate"),
  // so walk-ups count and filter together with the imported attendees.
  const cats = $derived.by(() => {
    const known = new Map(app.eventCategories().map((c) => [c.toLowerCase(), c]));
    const list = app.settings.walkupCategories.length ? app.settings.walkupCategories : ['Delegate'];
    return list.map((c) => known.get(c.toLowerCase()) ?? c);
  });
  let f = $state({ first: '', last: '', company: '', title: '', email: '', phone: '', category: '' });
  let busy = $state(false);
  let touched = $state(false);

  $effect(() => {
    if (!f.category || !cats.includes(f.category)) f.category = cats[0] ?? '';
  });

  const emailOk = $derived(!f.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim()));
  const valid = $derived(f.first.trim().length > 0 && f.last.trim().length > 0 && emailOk);

  const req = $derived.by(() => {
    const prof = app.activeProfile();
    return {
      template: app.savedTemplate?.template && app.design ? (app.savedTemplate.template as Record<string, unknown>) : app.activeTemplateId(),
      design: app.design ? ($state.snapshot(app.design) as DesignOptions) : null,
      attendee: toRenderAttendee({
        id: 'walkup',
        code: 'WALK-UP',
        first: f.first.trim() || 'First',
        last: f.last.trim() || 'Last name',
        company: f.company.trim() || undefined,
        title: f.title.trim() || undefined,
        category: f.category,
        printedCount: 0,
      }),
      context: app.renderContext(),
      mode: 'face' as const,
      printerMarginMm: prof?.printableMarginMm ?? 4,
    };
  });

  async function submit(e: Event) {
    e.preventDefault();
    touched = true;
    if (!valid || busy) return;
    busy = true;
    try {
      const a = await app.register({
        first: f.first.trim(),
        last: f.last.trim(),
        company: f.company.trim() || undefined,
        title: f.title.trim() || undefined,
        email: f.email.trim() || undefined,
        phone: f.phone.trim() || undefined,
        category: f.category,
      });
      await app.startPrint(a);
    } catch (err) {
      app.toast('error', `Registration failed: ${(err as Error).message}`, 6000);
    } finally {
      busy = false;
    }
  }
</script>

<main class="walkup">
  <header>
    <button class="btn lg ghost back" onclick={() => app.home()}><Icon name="back" /> Start over</button>
    <div class="ttl">Register as a walk-up</div>
    <StatusPill />
  </header>

  <section class="body">
    <form id="walkup-form" class="form scroll" onsubmit={submit} novalidate>
      <h1>Tell us who you are</h1>
      <p class="muted lede">This is what goes on your badge. Fields marked * are required.</p>
      <div class="grid">
        <label class="field">
          <span>First name *</span>
          <input class="input big" class:bad={touched && !f.first.trim()} bind:value={f.first} autocomplete="given-name" autocapitalize="words" enterkeyhint="next" data-testid="walkup-first" />
        </label>
        <label class="field">
          <span>Last name *</span>
          <input class="input big" class:bad={touched && !f.last.trim()} bind:value={f.last} autocomplete="family-name" autocapitalize="words" enterkeyhint="next" />
        </label>
        <label class="field">
          <span>Company</span>
          <input class="input big" bind:value={f.company} autocomplete="organization" enterkeyhint="next" />
        </label>
        <label class="field">
          <span>Job title</span>
          <input class="input big" bind:value={f.title} autocomplete="organization-title" enterkeyhint="next" />
        </label>
        <label class="field">
          <span>Email</span>
          <input class="input big" class:bad={!emailOk} type="email" inputmode="email" bind:value={f.email} autocomplete="email" autocapitalize="off" enterkeyhint="next" />
        </label>
        <label class="field">
          <span>Phone</span>
          <input class="input big" type="tel" inputmode="tel" bind:value={f.phone} autocomplete="tel" enterkeyhint="done" />
        </label>
      </div>
      {#if cats.length > 1}
        <div class="field cat">
          <span>I am attending as</span>
          <div class="cats">
            {#each cats as c}
              <button type="button" class="catbtn" aria-pressed={f.category === c} onclick={() => (f.category = c)}>{c}</button>
            {/each}
          </div>
        </div>
      {/if}
      <p class="privacy faint">Your details are used for this event’s check-in only.</p>
      <button class="btn xl primary submit in-form" type="submit" disabled={busy}>
        <Icon name="printer" size={24} /> {busy ? 'Registering…' : 'Register & print badge'}
      </button>
    </form>

    <aside class="pv" aria-label="Live badge preview">
      <BadgePreview {req} channel="walkup" maxW={230} maxH={330} label="Your badge" />
      <p class="faint cap">Live preview</p>
      <!-- Landscape: the action stays in view next to the preview while the form scrolls. -->
      <button class="btn lg primary submit in-aside" type="submit" form="walkup-form" disabled={busy}>
        <Icon name="printer" size={22} /> {busy ? 'Registering…' : 'Register & print'}
      </button>
    </aside>
  </section>
</main>

<style>
  .walkup {
    height: 100%;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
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
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 32px;
    padding: 0 32px 0 40px;
    min-height: 0;
  }
  .form {
    padding: 14px 4px 28px 0;
    min-height: 0;
  }
  h1 {
    font-size: 32px;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  .lede {
    margin: 6px 0 18px;
    font-size: 16px;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px 16px;
  }
  .input.bad {
    border-color: var(--bad);
  }
  .cat {
    margin-top: 16px;
  }
  .cats {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .catbtn {
    min-height: 56px;
    padding: 0 22px;
    border-radius: 16px;
    border: 1px solid var(--line-2);
    background: var(--surface);
    font-weight: 700;
    font-size: 17px;
    transition: transform 0.12s var(--ease);
  }
  .catbtn:active {
    transform: scale(0.97);
  }
  .catbtn[aria-pressed='true'] {
    background: var(--ink);
    color: var(--bg);
    border-color: var(--ink);
  }
  .privacy {
    margin: 18px 0 14px;
    font-size: 13.5px;
  }
  .submit {
    width: 100%;
  }
  .in-form {
    display: none;
  }
  .in-aside {
    margin-top: 18px;
  }
  .pv {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding-top: 22px;
    width: 250px;
  }
  .pv :global(.paper) {
    height: 330px;
  }
  .cap {
    margin-top: 12px;
    font-size: 13px;
  }
  @media (orientation: portrait) {
    header {
      grid-template-columns: 1fr auto;
      padding: 14px 16px 0 4px;
    }
    .ttl {
      display: none;
    }
    .body {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      padding: 0 24px;
      gap: 0;
    }
    .pv {
      order: -1;
      width: auto;
      padding-top: 8px;
      flex-direction: row;
      gap: 14px;
      justify-content: center;
    }
    .pv :global(.paper) {
      height: 170px;
    }
    .in-form {
      display: inline-flex;
    }
    .in-aside {
      display: none;
    }
  }
</style>
