// Switch the tablet back to the Orbit screen through the local device service.
// Only this one action is accepted from the extension (see orbit-device.mjs).
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== 'orbit:show') return false;
  fetch('http://127.0.0.1:8790/apps/show', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orbit-device': '1' },
    body: JSON.stringify({ app: 'orbit' }),
  })
    .then((r) => reply({ ok: r.ok }))
    .catch((e) => reply({ ok: false, error: String(e) }));
  return true; // reply asynchronously
});
