<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { groupThreads, type Thread } from '../lib/derive.ts';
  import { CHANNEL_ICON, CHANNEL_LABEL, TRIAGE_LABEL, TRIAGE_TONE } from '../lib/labels.ts';
  import { relative, fmtTime, fmtDay, dayKey } from '../lib/time.ts';
  import { markRead } from '../lib/actions.ts';
  import Icon from '../components/Icon.svelte';
  import ApprovalCard from '../components/ApprovalCard.svelte';
  import BackHead from '../components/BackHead.svelte';

  let { thread }: { thread?: string } = $props();

  type Filter = 'all' | 'urgent' | 'needs-reply' | 'fyi' | 'unread' | 'whatsapp' | 'email' | 'slack';
  const FILTERS: Array<[Filter, string]> = [
    ['all', 'All'],
    ['urgent', 'Urgent'],
    ['needs-reply', 'Needs reply'],
    ['unread', 'Unread'],
    ['fyi', 'FYI'],
    ['whatsapp', 'WhatsApp'],
    ['email', 'Email'],
    ['slack', 'Slack'],
  ];
  let filter = $state<Filter>((router.query.get('f') as Filter) || 'all');

  const threads = $derived(groupThreads(store.inbox));
  const shown = $derived(
    threads
      .filter((t: Thread) => {
        switch (filter) {
          case 'all':
            return true;
          case 'unread':
            return t.unread > 0;
          case 'urgent':
          case 'needs-reply':
          case 'fyi':
            return t.triage === filter;
          default:
            return t.channel === filter;
        }
      })
      .slice(0, 100),
  );
  const counts = $derived({
    urgent: threads.filter((t) => t.triage === 'urgent' && t.unread).length,
    'needs-reply': threads.filter((t) => t.triage === 'needs-reply').length,
    unread: threads.filter((t) => t.unread).length,
  });

  const current = $derived(thread ? threads.find((t) => t.key === thread) : undefined);
  const messages = $derived(
    thread
      ? store.inbox
          .filter((m) => m.threadKey === thread)
          .slice(0, 100)
          .reverse()
      : [],
  );
  const draft = $derived(current?.draftApprovalId ? store.db.approvals[current.draftApprovalId] : undefined);
  const phone = $derived(current && /^\+?\d{7,15}$/.test(current.key) ? current.key.replace(/^\+/, '') : null);
  const event = $derived.by(() => {
    const eid = messages.find((m) => m.eventId)?.eventId;
    return eid ? store.db.events[eid] : undefined;
  });

  // Opening a thread marks its inbound messages read.
  $effect(() => {
    if (!thread) return;
    const unread = store.inbox.filter((m) => m.threadKey === thread && m.direction === 'in' && !m.read).map((m) => m.id);
    if (unread.length) markRead(unread);
  });

  function draftReply() {
    if (!current) return;
    const last = messages.filter((m) => m.direction === 'in').at(-1);
    const via = current.channel === 'email' ? 'an email' : current.channel === 'whatsapp' ? 'a WhatsApp' : 'a message';
    void store
      .command(`Draft ${via} reply to ${current.title}${last ? ` about: “${last.body.slice(0, 160)}”` : ''}`)
      .then((tmp) => router.go('/commands/' + tmp));
  }

  const PHONE = /^\+?[\d\s-]{7,16}$/;
  /** Human name for a thread: linked vendor → sender name → prettified phone. */
  function threadName(t: Thread): string {
    if (!PHONE.test(t.title)) return t.title;
    const vid = store.inbox.find((m) => m.threadKey === t.key && m.vendorId)?.vendorId;
    const v = vid ? store.db.vendors[vid] : undefined;
    if (v) return v.name;
    const d = t.title.replace(/[^\d+]/g, '');
    return d.startsWith('+91') && d.length === 13 ? `+91 ${d.slice(3, 8)} ${d.slice(8)}` : t.title;
  }

  const initials = (s: string) =>
    s
      .replace(/[<(].*$/, '')
      .split(/[\s·]+/)
      .filter((w) => /^[\p{L}\p{N}]/u.test(w))
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
</script>

{#if thread}
  <div class="screen thread">
    <BackHead title={current ? threadName(current) : 'Conversation'} sub={current ? `${CHANNEL_LABEL[current.channel]}${event ? ' · ' + event.title : ''}` : undefined} fallback="/inbox">
      {#snippet actions()}
        {#if phone}
          <a class="btn icon-only" href={'tel:+' + phone} aria-label="Call"><Icon name="phone" size={19} /></a>
          <a class="btn icon-only" href={'https://wa.me/' + phone} target="_blank" rel="noopener noreferrer" aria-label="Open in WhatsApp"><Icon name="whatsapp" size={19} /></a>
        {/if}
      {/snippet}
    </BackHead>

    <div class="msgs">
      {#each messages as m, i (m.id)}
        {#if i === 0 || dayKey(messages[i - 1].receivedAt) !== dayKey(m.receivedAt)}
          <div class="day faint">{fmtDay(m.receivedAt)}</div>
        {/if}
        <div class="msg {m.direction}">
          {#if m.subject}<div class="subj">{m.subject}</div>{/if}
          <div class="body">{m.body}</div>
          <div class="mt faint">
            {#if m.triage && m.direction === 'in'}<span class="pill {TRIAGE_TONE[m.triage]}">{TRIAGE_LABEL[m.triage]}</span>{/if}
            <span class="num">{fmtTime(m.receivedAt)}</span>
          </div>
        </div>
      {/each}
    </div>

    {#if draft}
      <div class="draft">
        <div class="section-head"><h2><Icon name="spark" size={13} /> Orbit drafted a reply</h2></div>
        <ApprovalCard approval={draft} mode={draft.state === 'pending' ? 'full' : 'compact'} />
      </div>
    {:else}
      <button class="btn block draftbtn" onclick={draftReply}><Icon name="spark" size={18} />Draft a reply with Orbit</button>
    {/if}
  </div>
{:else}
  <div class="screen">
    <div class="screen-head">
      <h1>Inbox</h1>
      {#if counts.unread}<span class="pill accent">{counts.unread} unread</span>{/if}
    </div>
    <div class="chips filters" role="toolbar" aria-label="Filter">
      {#each FILTERS as [k, label] (k)}
        <button class="chip" aria-pressed={filter === k} onclick={() => (filter = k)}>
          {label}
          {#if k === 'urgent' && counts.urgent}<span class="badge">{counts.urgent}</span>{/if}
        </button>
      {/each}
    </div>

    {#if shown.length}
      <div class="card list">
        {#each shown as t (t.key)}
          {@const name = threadName(t)}
          <a class="row th" class:unread={t.unread > 0} href={'#/inbox/' + encodeURIComponent(t.key)}>
            <span class="av ch-{t.channel}">
              {#if PHONE.test(name)}<Icon name="user" size={18} />{:else}{initials(name.replace(/@.*/, ''))}{/if}
              <span class="chb"><Icon name={CHANNEL_ICON[t.channel]} size={11} stroke={2.2} /></span>
            </span>
            <span class="grow">
              <span class="l1">
                <span class="title clamp-1">{name}</span>
                <span class="meta">{relative(t.last.receivedAt, store.now)}</span>
              </span>
              <span class="sub clamp-2">
                {#if t.last.direction === 'out'}<span class="faint">{'You: '}</span>{/if}{t.last.subject ? t.last.subject + ' — ' : ''}{t.last.body}
              </span>
              {#if t.triage || t.draftApprovalId}
                <span class="tags">
                  {#if t.triage && t.triage !== 'fyi'}<span class="pill {TRIAGE_TONE[t.triage]}">{TRIAGE_LABEL[t.triage]}</span>{/if}
                  {#if t.draftApprovalId && store.db.approvals[t.draftApprovalId]?.state === 'pending'}<span class="pill accent"><Icon name="spark" size={11} />Draft ready</span>{/if}
                </span>
              {/if}
            </span>
            {#if t.unread}<span class="badge accent">{t.unread}</span>{/if}
          </a>
        {/each}
      </div>
    {:else}
      <div class="card empty"><Icon name="inbox" size={30} />Nothing here.</div>
    {/if}
  </div>
{/if}

<style>
  .filters {
    margin: 0 calc(-1 * var(--s4)) 16px;
    padding: 0 var(--s4);
  }
  .chip .badge {
    margin-left: 2px;
  }
  .th {
    align-items: flex-start;
    gap: 12px;
  }
  .av {
    position: relative;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    background: var(--surface-3);
    color: var(--text-2);
    font-weight: 700;
    font-size: 14px;
    display: grid;
    place-items: center;
    flex: none;
  }
  .chb {
    position: absolute;
    right: -3px;
    bottom: -3px;
    width: 19px;
    height: 19px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--surface);
    box-shadow: 0 0 0 2px var(--surface);
    color: var(--text-2);
  }
  .ch-whatsapp .chb {
    color: var(--success);
  }
  .ch-email .chb {
    color: var(--accent);
  }
  .grow {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .l1 {
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .l1 .title {
    flex: 1;
    min-width: 0;
  }
  .unread .title {
    font-weight: 700;
  }
  .unread .sub {
    color: var(--text);
  }
  .tags {
    display: flex;
    gap: 6px;
    margin-top: 6px;
  }
  .th .badge {
    margin-top: 24px;
  }

  .thread {
    display: flex;
    flex-direction: column;
    max-width: 760px;
  }
  .msgs {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 20px;
  }
  .day {
    align-self: center;
    font-size: var(--t-2xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-weight: 650;
    margin: 10px 0 4px;
  }
  .msg {
    max-width: 86%;
    padding: 10px 14px 8px;
    border-radius: 16px;
    background: var(--surface);
    border: 1px solid var(--line);
    align-self: flex-start;
    border-bottom-left-radius: 6px;
  }
  .msg.out {
    align-self: flex-end;
    background: var(--accent-soft);
    border-color: transparent;
    border-bottom-left-radius: 16px;
    border-bottom-right-radius: 6px;
  }
  .subj {
    font-weight: 650;
    font-size: var(--t-sm);
    margin-bottom: 4px;
  }
  .body {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.5;
  }
  .mt {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: flex-end;
    font-size: var(--t-2xs);
    margin-top: 4px;
  }
  .draft {
    border-top: 1px solid var(--line);
    padding-top: 18px;
  }
  .draft h2 {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    color: var(--accent);
  }
  .draftbtn {
    min-height: 50px;
  }
  @media (min-width: 600px) {
    .filters {
      margin: 0 0 16px;
      padding: 0;
      flex-wrap: wrap;
    }
  }
</style>
