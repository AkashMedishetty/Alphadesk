// Orbit OS on-screen keyboard: one keyboard for the Orbit client and the WhatsApp panel.
// Injected by the Orbit OS extension. It opens when an editable field gets focus, types into
// it (inputs/textareas: native value setter + "input" event, so frameworks see the change;
// contenteditable such as WhatsApp's composer: execCommand insertText), and docks at the
// bottom, or at the top when the field sits in the lower part of the screen.
(() => {
  if (window.__orbitOsk) return;
  window.__orbitOsk = true;

  const LAYOUTS = {
    abc: [
      ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
      ['⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '⌫'],
      ['?123', ',', ' ', '.', '⏎', '⌄'],
    ],
    sym: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['@', '#', '₹', '_', '&', '-', '+', '(', ')', '/'],
      ['=', '*', '"', "'", ':', ';', '!', '?', '⌫'],
      ['ABC', ',', ' ', '.', '⏎', '⌄'],
    ],
  };

  let target = null;
  let layer = 'abc';
  let shift = false;
  let hideTimer;

  const isEditable = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    return ['text', 'search', 'email', 'url', 'tel', 'password', 'number', ''].includes((el.type || '').toLowerCase());
  };

  const root = document.createElement('div');
  root.id = 'orbit-osk';
  root.setAttribute('aria-hidden', 'true');
  const style = document.createElement('style');
  style.textContent = `
    #orbit-osk{position:fixed;left:0;right:0;bottom:0;z-index:2147483646;display:none;
      padding:8px 6px 10px;background:rgba(18,21,30,.97);box-shadow:0 -6px 24px rgba(0,0,0,.35);
      font:500 20px/1 Inter,system-ui,sans-serif;user-select:none;-webkit-user-select:none;touch-action:manipulation}
    #orbit-osk.top{top:0;bottom:auto;box-shadow:0 6px 24px rgba(0,0,0,.35)}
    #orbit-osk.open{display:block}
    #orbit-osk .r{display:flex;gap:6px;justify-content:center;margin:0 auto 6px;max-width:940px}
    #orbit-osk .r:last-child{margin-bottom:0}
    #orbit-osk button{flex:1 1 0;min-width:0;height:52px;border:0;border-radius:10px;
      background:#2a2f3d;color:#f3f4f8;font:inherit;padding:0}
    #orbit-osk button:active{background:#4a54e8}
    #orbit-osk button.f{background:#1f2330;color:#aab0c4;font-size:17px}
    #orbit-osk button.on{background:#4a54e8;color:#fff}
    #orbit-osk button.sp{flex:5 1 0}
    #orbit-osk button.w{flex:1.5 1 0}`;

  function render() {
    root.textContent = '';
    for (const row of LAYOUTS[layer]) {
      const r = document.createElement('div');
      r.className = 'r';
      for (const k of row) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.k = k;
        const letter = k.length === 1 && /[a-z]/.test(k);
        b.textContent = k === ' ' ? 'space' : letter && shift ? k.toUpperCase() : k;
        if (k === ' ') b.className = 'sp';
        else if (['⇧', '⌫', '?123', 'ABC', '⏎', '⌄'].includes(k)) b.className = 'f' + (['⇧', '⌫', '⏎'].includes(k) ? ' w' : '');
        if (k === '⇧' && shift) b.classList.add('on');
        r.appendChild(b);
      }
      root.appendChild(r);
    }
  }

  // insert text into the focused field so that the page's own handlers see a normal edit
  function insert(text) {
    const el = target;
    if (!el) return;
    if (el.isContentEditable) {
      document.execCommand('insertText', false, text);
      return;
    }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    let s = el.selectionStart ?? el.value.length;
    let e = el.selectionEnd ?? el.value.length;
    if (el.type === 'number' || el.type === 'email') { s = e = el.value.length; }
    const v = el.value.slice(0, s) + text + el.value.slice(e);
    setter.call(el, v);
    try { el.setSelectionRange(s + text.length, s + text.length); } catch {}
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }
  function backspace() {
    const el = target;
    if (!el) return;
    if (el.isContentEditable) {
      document.execCommand('delete', false);
      return;
    }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    let s = el.selectionStart ?? el.value.length;
    let e = el.selectionEnd ?? el.value.length;
    if (el.type === 'number' || el.type === 'email') { s = e = el.value.length; }
    if (s === e && s > 0) s -= 1;
    setter.call(el, el.value.slice(0, s) + el.value.slice(e));
    try { el.setSelectionRange(s, s); } catch {}
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  }
  function enter() {
    const el = target;
    if (!el) return;
    if (el.tagName === 'TEXTAREA') return insert('\n');
    // let the page react to Enter (WhatsApp sends on Enter; forms submit)
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const ok = el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
    if (ok && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
  }

  function place() {
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const kbH = root.offsetHeight || 260;
    const top = rect.bottom > window.innerHeight - kbH - 12;
    root.classList.toggle('top', top);
  }
  function open(el) {
    clearTimeout(hideTimer);
    target = el;
    if (!root.classList.contains('open')) {
      layer = 'abc';
      shift = false;
      render();
      root.classList.add('open');
    }
    place();
  }
  function close() {
    root.classList.remove('open');
    target = null;
  }

  // keep focus in the field while typing on the keyboard
  root.addEventListener('pointerdown', (e) => e.preventDefault());
  root.addEventListener('mousedown', (e) => e.preventDefault());
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.k;
    switch (k) {
      case '⇧': shift = !shift; return render();
      case '⌫': return backspace();
      case '?123': layer = 'sym'; return render();
      case 'ABC': layer = 'abc'; return render();
      case '⏎': return enter();
      case '⌄': if (target) target.blur(); return close();
      default:
        insert(k.length === 1 && shift ? k.toUpperCase() : k);
        if (shift) { shift = false; render(); }
    }
  });

  document.addEventListener('focusin', (e) => {
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    if (isEditable(el)) open(el);
  }, true);
  document.addEventListener('focusout', () => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      const a = document.activeElement;
      if (!isEditable(a)) close();
      else open(a);
    }, 120);
  }, true);
  window.addEventListener('resize', place);

  const mount = () => {
    document.documentElement.appendChild(style);
    document.documentElement.appendChild(root);
    const a = document.activeElement;
    if (isEditable(a)) open(a);
  };
  if (document.documentElement) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
