'use strict';
// ============================================================
//  Rift Rumble — game feel: impact, slow motion, vibration,
//  damage numbers, crowns, countdowns, victory confetti.
//  Only watches the battle, so it works the same for the host,
//  for friends who joined, and against bots.
// ============================================================
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FEEL = { s: null, hp: new Map(), pops: [], slowT: 0, slowDur: 1, slowK: 1, punch: 0, punchV: 0, sec: -1, energy: 0, full: false, began: false, late: false, ot: false };

// ---------- Vibration ----------
let hapticsOn = store.get('rr_haptic', true) !== false;
const tapSwitch = (() => {   // iPhones have no vibrate(), but flipping a hidden switch gives a light tick
  if (navigator.vibrate || !/iPhone/.test(navigator.userAgent)) return null;
  const l = document.createElement('label');
  l.innerHTML = '<input type="checkbox" switch tabindex="-1">'; l.setAttribute('aria-hidden', 'true');
  l.style.cssText = 'position:fixed;left:-99px;top:0;opacity:0;pointer-events:none';
  document.body.appendChild(l); return l;
})();
function buzz(p) {
  if (!hapticsOn || (navigator.userActivation && !navigator.userActivation.hasBeenActive)) return;
  try { navigator.vibrate ? navigator.vibrate(p) : tapSwitch && tapSwitch.click(); } catch (_) {}
}

// ---------- Slow motion + camera punch ----------
function slowMo(k, dur) { if (CALM) return; FEEL.slowK = k; FEEL.slowT = FEEL.slowDur = dur; }
function feelSpeed(dt) {     // how fast the battle clock runs right now
  if (FEEL.slowT <= 0) return 1;
  FEEL.slowT -= dt;
  const left = Math.max(0, FEEL.slowT / FEEL.slowDur);
  return left > 0.35 ? FEEL.slowK : FEEL.slowK + (1 - FEEL.slowK) * (1 - left / 0.35);   // ease back to full speed
}
function punch(a) { if (!CALM) FEEL.punchV = Math.max(FEEL.punchV, a * 22); }
function camPunch(dt) {      // a springy zoom, read by the camera every frame
  for (let t = dt; t > 0; t -= 1 / 120) {
    const h = Math.min(t, 1 / 120);
    FEEL.punchV += (-FEEL.punch * 260 - FEEL.punchV * 20) * h; FEEL.punch += FEEL.punchV * h;
  }
  return 1 + clamp(FEEL.punch, -0.02, 0.12);
}

// ---------- Big words in the middle of the screen ----------
function shout(txt, cls = '', ms = 1100) {
  const b = $('#shout'); b.textContent = txt; b.className = ''; void b.offsetWidth; b.className = 'on ' + cls;
  clearTimeout(shout.t); shout.t = setTimeout(() => { b.className = ''; }, ms);
}
const bump = el => { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); };

// ---------- Watching the battle ----------
function towerFell(e) {
  const lost = e.team === myTeamNow();
  slowMo(e.king ? 0.18 : 0.3, e.king ? 1.5 : 0.7); punch(e.king ? 0.1 : 0.06);
  buzz(e.king ? [60, 40, 60, 40, 160] : [40, 30, 90]);
  shout(e.king ? (lost ? 'KING FALLEN' : 'KING DOWN!') : (lost ? 'TOWER LOST' : 'TOWER DOWN!'), lost ? 'bad' : 'good', 1300);
  SFX.play(lost ? 'lost' : 'crown');
  // the crown flies to the score
  const pill = $(lost ? '#crR' : '#crB'), [x, y] = tileToClient(e.x, e.y, 2), r = pill.getBoundingClientRect();
  const c = document.createElement('div'); c.className = 'flycrown'; c.textContent = '👑';
  c.style.left = x + 'px'; c.style.top = y + 'px'; document.body.appendChild(c);
  const dx = r.left + r.width / 2 - x, dy = r.top + r.height / 2 - y;
  c.animate([
    { transform: 'translate(-50%,-50%) scale(.2)', opacity: 0 },
    { transform: 'translate(-50%,-90%) scale(1.5) rotate(-12deg)', opacity: 1, offset: 0.3, easing: 'cubic-bezier(.6,0,.9,.5)' },
    { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.45) rotate(0deg)`, opacity: 1 },
  ], { duration: 1000, easing: 'cubic-bezier(.2,1.4,.4,1)' }).onfinish = () => { c.remove(); bump(pill); };
}
function hurt(e, drop, now) {
  const tower = e.kind === 'tower';
  if (S.mirror) SFX.play('hit');                       // joined friends only get positions, so add the sound here
  if (tower && e.team === myTeamNow() && drop > 60) buzz(12);
  let p = FEEL.pops.find(q => q.id === e.id && now - q.at < 0.4);
  if (!p) { p = { id: e.id, amt: 0, born: now, dx: (Math.random() - 0.5) * 0.8 }; FEEL.pops.push(p); }
  p.amt += drop; p.at = now; p.x = e.x; p.y = e.y; p.foe = e.team !== myTeamNow();
  p.h = tower ? (e.king ? 5.4 : 4.6) : 1.6; p.show = p.show || tower || p.amt >= Math.max(150, e.maxhp * 0.25);
  if (FEEL.pops.length > 30) FEEL.pops.shift();
}
function feelTick(dt) {
  if (!S || screen !== 'battle') return;
  const now = performance.now() / 1000;
  if (S !== FEEL.s) {
    Object.assign(FEEL, { s: S, pops: [], slowT: 0, sec: -1, full: false, began: false, late: false, ot: false, energy: 0 }); FEEL.hp.clear();
  }
  const live = new Set();
  for (const e of S.ents) {
    live.add(e.id);
    const hp = e.alive ? e.hp + (e.shield || 0) : 0, v = FEEL.hp.get(e.id);
    if (!v) { FEEL.hp.set(e.id, { hp, trail: hp, at: 0, alive: e.alive }); continue; }
    if (v.hp - hp >= 1) { hurt(e, v.hp - hp, now); v.at = now; }
    if (hp > v.trail) v.trail = hp;
    if (now - v.at > 0.3) v.trail += (hp - v.trail) * Math.min(1, dt * 7);   // the white part of the bar catches up
    if (e.kind === 'tower' && v.alive && !e.alive) towerFell(e);
    v.hp = hp; v.alive = e.alive;
  }
  for (const id of FEEL.hp.keys()) if (!live.has(id)) FEEL.hp.delete(id);

  // clock moments
  if (!S.paused && !S.over && !S.sandbox) {
    if (!FEEL.began) { FEEL.began = true; shout('FIGHT!', 'go', 900); SFX.play('horn'); buzz(30); punch(0.05); }
    const sec = Math.ceil(S.time);
    if (S.overtime && !FEEL.ot) { FEEL.ot = true; shout('OVERTIME!', 'bad', 1300); SFX.play('horn'); buzz([30, 40, 30]); }
    else if (S.time <= 60 && !S.overtime && !FEEL.late) { FEEL.late = true; shout('2× ENERGY!', 'energy', 1300); SFX.play('horn'); buzz(30); }
    else if (sec !== FEEL.sec && sec <= 10 && sec > 0) { shout(String(sec), 'count', 800); SFX.play(sec <= 3 ? 'tock' : 'tick'); buzz(sec <= 3 ? 25 : 10); }
    FEEL.sec = sec;
  }

  // energy: each new point pops, and a full bar glows so none goes to waste
  const en = me().energy, full = en >= 9.99 && !S.sandbox;
  if (Math.floor(en) > Math.floor(FEEL.energy)) bump($('#enum'));
  if (full && !FEEL.full) SFX.play('full');
  if (full !== FEEL.full) $('#energy').classList.toggle('full', full);
  FEEL.full = full; FEEL.energy = en;
  if (handEls) handEls.forEach((h, i) => h.el.classList.toggle('queued', !!queued && queued.idx === i));
}

// ---------- Drawn over the arena ----------
function trailBar(e, x, y, w, h) {
  const v = FEEL.hp.get(e.id); if (!v) return;
  const a = clamp(e.hp / e.maxhp, 0, 1), b = clamp(v.trail / e.maxhp, 0, 1);
  if (b - a < 0.004) return;
  octx.fillStyle = '#fff3c4'; octx.fillRect(x - w / 2 + w * a, y, w * (b - a), h);
}
function drawFeel(now) {
  octx.textAlign = 'center'; octx.textBaseline = 'middle'; octx.lineJoin = 'round';
  for (let i = FEEL.pops.length - 1; i >= 0; i--) {
    const p = FEEL.pops[i], age = now - p.at;
    if (age > 0.75) { FEEL.pops.splice(i, 1); continue; }
    if (!p.show) continue;
    const [x, y] = proj(p.x + p.dx, p.y, p.h), rise = (now - p.born) * 14;
    const size = clamp(13 + Math.sqrt(p.amt) * 0.4, 14, 26) * (1 + Math.max(0, 0.12 - age) * 4);
    octx.globalAlpha = Math.min(1, (0.75 - age) * 3);
    octx.font = `900 ${size.toFixed(1)}px system-ui`; octx.lineWidth = 4; octx.strokeStyle = '#000c';
    const t = String(Math.round(p.amt));
    octx.strokeText(t, x, y - rise - 14); octx.fillStyle = p.foe ? '#ffe066' : '#ff8a8d'; octx.fillText(t, x, y - rise - 14);
  }
  octx.globalAlpha = 1; octx.lineJoin = 'miter';
}

// ---------- End screen ----------
function celebrate(mineC, won) {
  const box = $('#endStars');
  box.innerHTML = [0, 1, 2].map(i => `<span class="${i < mineC ? 'got' : ''}" style="animation-delay:${0.25 + i * 0.28}s">👑</span>`).join('');
  for (let i = 0; i < mineC; i++) setTimeout(() => { if (!$('#end').classList.contains('hidden')) { SFX.play('star' + i); buzz(25); } }, 400 + i * 280);
  if (won && !CALM) confetti();
}
function confetti() {
  const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:9;pointer-events:none';
  const w = c.width = innerWidth, h = c.height = innerHeight, g = c.getContext('2d'); document.body.appendChild(c);
  const cols = ['#ffd34d', '#6ea0ff', '#d070ff', '#ff6b6e', '#7dff9a', '#fff'];
  const bits = Array.from({ length: 110 }, (_, i) => ({ x: i % 2 ? 0 : w, y: h * 0.65, vx: (i % 2 ? 1 : -1) * (0.2 + Math.random()) * w * 1.1, vy: -(0.5 + Math.random()) * h * 1.15, r: Math.random() * 6, s: 5 + Math.random() * 6, c: cols[i % cols.length] }));
  let t0 = performance.now(), last = t0;
  (function step(now) {
    const dt = Math.min(0.05, Math.max(0, now - last) / 1000); last = now;
    if (now - t0 > 3500 || $('#end').classList.contains('hidden')) return c.remove();
    g.clearRect(0, 0, w, h);
    for (const b of bits) {
      b.vy += h * 1.5 * dt; b.vx *= Math.exp(-dt * 1.6); if (b.vy > h * 0.35) b.vy = h * 0.35;
      b.x += b.vx * dt; b.y += b.vy * dt; b.r += dt * 7;
      g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.scale(1, Math.cos(b.r * 1.7)); g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * 0.66); g.restore();
    }
    requestAnimationFrame(step);
  })(t0);
}

// ---------- Buttons ----------
document.addEventListener('pointerdown', ev => {
  SFX.unlock();
  if (ev.target.closest && ev.target.closest('.btn, .chip, .seg button, .ibtn, .dopt, .grid .card, .sbc')) SFX.play('tap');
}, true);
document.addEventListener('click', ev => { if (ev.isTrusted && ev.target.closest && ev.target.closest('.btn, .chip, .seg button, .ibtn, .dopt')) buzz(8); });
{
  const b = $('#hapticBtn'), label = () => { b.textContent = '📳 Vibration: ' + (hapticsOn ? 'On' : 'Off'); };
  if ((navigator.vibrate && matchMedia('(pointer: coarse)').matches) || tapSwitch) b.classList.remove('hidden');
  b.addEventListener('click', () => { hapticsOn = !hapticsOn; store.set('rr_haptic', hapticsOn); label(); buzz(30); }); label();
}
