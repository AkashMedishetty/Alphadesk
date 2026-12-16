/**
 * Tiny, safe markdown → HTML. Everything is HTML-escaped first; only a fixed set of tags is ever
 * produced (p, strong, em, code, pre, ul, ol, li, a, h3, h4, br). Links are restricted to
 * http(s), mailto, tel, wa.me and in-app "#/" or "/" routes. Handles partial (streaming) input.
 */

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^(https?:|mailto:|tel:)/i.test(href)) return href;
  if (href.startsWith('#/')) return href;
  if (href.startsWith('/') && !href.startsWith('//')) return '#' + href;
  return null;
}

/** Inline formatting on an already-escaped string. */
function inline(escaped: string): string {
  // Protect code spans first so their contents are not formatted.
  const codes: string[] = [];
  let s = escaped.replace(/`([^`\n]+)`/g, (_m, c: string) => {
    codes.push(`<code>${c}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  // Links: [text](url) — url is escaped text; unescape &amp; for validation only.
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, text: string, url: string) => {
    const href = safeHref(url.replace(/&amp;/g, '&'));
    if (!href) return text;
    const ext = /^https?:/i.test(href);
    return `<a href="${escapeHtml(href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${text}</a>`;
  });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]);
}

export function renderMarkdown(src: string): string {
  if (!src) return '';
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let para: string[] = [];
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null;

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map((l) => inline(escapeHtml(l))).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(escapeHtml(i))}</li>`).join('')}</${list.type}>`);
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```/.exec(line);
    if (fence) {
      flushPara();
      flushList();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      flushList();
      const tag = h[1].length <= 2 ? 'h3' : 'h4';
      out.push(`<${tag}>${inline(escapeHtml(h[2]))}</${tag}>`);
      continue;
    }
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const type = ul ? 'ul' : 'ol';
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push((ul ?? ol)![1]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ' ' + line.trim();
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return out.join('');
}

/**
 * Incremental renderer for a growing (streaming) answer. Completed blocks — everything up to the last
 * blank line outside a code fence — are rendered once and kept (`head`); only the open tail block is
 * re-rendered per update. Total work is O(n) instead of O(n²) over a long answer, and the head's DOM
 * can stay untouched. Render the final text with renderMarkdown() once streaming ends.
 */
export function streamRenderer(): (src: string) => { head: string; tail: string } {
  let doneSrc = '';
  let head = '';
  return (src) => {
    if (!src.startsWith(doneSrc)) {
      doneSrc = '';
      head = '';
    }
    const cut = src.lastIndexOf('\n\n');
    if (cut > doneSrc.length) {
      const block = src.slice(doneSrc.length, cut);
      const fences = (src.slice(0, cut).match(/^```/gm) ?? []).length;
      if (fences % 2 === 0) {
        head += renderMarkdown(block);
        doneSrc = src.slice(0, cut + 2);
      }
    }
    return { head, tail: renderMarkdown(src.slice(doneSrc.length)) };
  };
}
