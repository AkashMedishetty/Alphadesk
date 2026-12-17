// A floating "◀ Orbit" button on every Orbit OS web window (WhatsApp, badge kiosk, browser tabs).
// It only switches screens:
// nothing here reads or changes the page.
(() => {
  if (document.getElementById('orbit-back')) return;
  const b = document.createElement('button');
  b.id = 'orbit-back';
  b.type = 'button';
  b.textContent = '◀ Orbit';
  b.setAttribute('aria-label', 'Back to Orbit');
  Object.assign(b.style, {
    position: 'fixed',
    left: '12px',
    bottom: '12px',
    zIndex: '2147483647',
    padding: '10px 16px',
    border: '0',
    borderRadius: '999px',
    font: '600 15px/1 Inter, system-ui, sans-serif',
    color: '#fff',
    background: 'rgba(17, 20, 28, 0.88)',
    boxShadow: '0 4px 16px rgba(0,0,0,.35)',
    touchAction: 'manipulation',
  });
  b.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'orbit:show' }));
  document.documentElement.appendChild(b);
})();
