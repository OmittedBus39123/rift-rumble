'use strict';
// ============================================================
//  Rift Rumble — phone app: install button, updates, screen on
// ============================================================
(() => {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isPhone = isIOS || /Android/.test(navigator.userAgent);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  // Offline copy. Skipped on localhost so edits always show up right away (?pwa=1 forces it for testing).
  if ('serviceWorker' in navigator && (!isLocal || /[?&]pwa=1/.test(location.search))) {
    const hadCopy = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('/sw.js').catch(e => console.warn('offline copy unavailable:', e.message));
    // a newer version arrived: switch to it, but never in the middle of a game or lobby
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCopy && screen === 'menu') location.reload(); });
  }

  // Install button
  const btn = $('#installBtn');
  let prompt = null;
  if (!installed && isPhone) btn.classList.remove('hidden');
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; if (!installed) btn.classList.remove('hidden'); });
  addEventListener('appinstalled', () => { btn.classList.add('hidden'); });
  btn.addEventListener('click', async () => {
    if (prompt) { const p = prompt; prompt = null; p.prompt(); await p.userChoice; return; }
    $('#installSteps').innerHTML = (isIOS
      ? ['Tap the <b>Share</b> button (a square with an arrow pointing up). If you don\'t see it, tap <b>•••</b> first.', 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>, then open Rift Rumble from your home screen.']
      : ['Tap the <b>⋮</b> menu in the corner of Chrome.', 'Tap <b>Add to Home screen</b> or <b>Install app</b>.', 'Open Rift Rumble from your home screen.']
    ).map(s => `<li>${s}</li>`).join('');
    $('#install').classList.remove('hidden');
  });
  $('#installClose').addEventListener('click', () => $('#install').classList.add('hidden'));

  // Share the room link with the phone's own share sheet
  const share = $('#shareRoom');
  if (navigator.share) share.classList.remove('hidden');
  share.addEventListener('click', () => navigator.share({ title: 'Rift Rumble', text: `Join my Rift Rumble room! Code: ${NET.code}`, url: $('#roomLink').textContent }).catch(() => {}));

  // Keep the screen on while in a lobby or battle: if the host's phone sleeps, the match stops for everyone
  let lock = null, asking = false;
  async function keepAwake() {
    const want = !document.hidden && (screen === 'battle' || NET.role !== 'local');
    if (!('wakeLock' in navigator) || asking) return;
    if (want && !lock) {
      asking = true;
      try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch (_) {}
      asking = false;
    } else if (!want && lock) lock.release();
  }
  setInterval(keepAwake, 3000);
})();
