'use strict';
// ============================================================
//  Rift Rumble — menus, deck builder, drafts, HUD, input, sound, lobby
// ============================================================
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const validDeck = d => Array.isArray(d) && d.length === 8 && new Set(d).size === 8 && d.every(k => CARDS[k]) && d.filter(isChampion).length <= 1;
const aiDeck = () => pick(PRESETS).cards.slice();

let myDeck = validDeck(store.get('rr_deck')) ? store.get('rr_deck') : PRESETS[0].cards.slice();
let editDeck = myDeck.slice();
let difficulty = DIFF[store.get('rr_diff')] ? store.get('rr_diff') : 'normal';
let format = store.get('rr_format', '1v1') === '2v2' ? '2v2' : '1v1';
let myName = store.get('rr_name', '') || 'Player';
let muted = !!store.get('rr_mute', false);
let lastMode = 'chaos', screen = 'menu', userPaused = false;
let sel = -1, hover = null, dragging = false, handSig = '';
let lobbyMode = 'chaos', lobbyFormat = '1v1';

const me = () => S.players[S.me];
const myTeamNow = () => me().team;

// ---------- Sound (tiny synth, no files) ----------
const SFX = (() => {
  let ac = null; const last = {};
  const ctxA = () => { if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } return ac; };
  function tone(f, dur, type = 'square', vol = 0.05, slide = 0) {
    const a = ctxA(); if (!a || muted) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f * slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol = 0.1, lp = 800) {
    const a = ctxA(); if (!a || muted) return;
    const b = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = b; f.type = 'lowpass'; f.frequency.value = lp; g.gain.value = vol;
    s.connect(f).connect(g).connect(a.destination); s.start();
  }
  const defs = {
    deploy: () => tone(520, 0.12, 'triangle', 0.07, 1.6), hit: () => noise(0.06, 0.05, 1400),
    shoot: () => tone(880, 0.05, 'square', 0.015, 0.5), boom: () => noise(0.35, 0.16, 500),
    tower: () => { noise(0.9, 0.3, 300); tone(120, 0.8, 'sawtooth', 0.07, 0.4); },
    twist: () => tone(260, 0.45, 'sawtooth', 0.05, 3), pick: () => tone(660, 0.15, 'triangle', 0.08, 1.5),
    break: () => tone(1400, 0.12, 'square', 0.03, 0.3), zap: () => tone(1800, 0.15, 'sawtooth', 0.04, 0.2),
    freeze: () => tone(1200, 0.3, 'sine', 0.06, 2), dash: () => tone(300, 0.12, 'sawtooth', 0.03, 3),
    dig: () => noise(0.4, 0.08, 300),
    rally: () => [440, 554].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'square', 0.04), i * 90)),
    win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'triangle', 0.08), i * 120)),
    lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.08), i * 160)),
    error: () => tone(180, 0.12, 'square', 0.04),
  };
  const gap = { hit: 0.07, shoot: 0.07, boom: 0.08, break: 0.1, deploy: 0.05 };
  return {
    play(n) { const now = performance.now() / 1000; if (gap[n] && last[n] && now - last[n] < gap[n]) return; last[n] = now; try { defs[n] && defs[n](); } catch (e) {} },
    unlock() { const a = ctxA(); if (a && a.state === 'suspended') a.resume(); },
  };
})();

// ---------- Engine hooks ----------
Hooks.sfx = n => SFX.play(n);
Hooks.toast = toast;
Hooks.twist = ev => {
  $('#bico').textContent = ev.icon; $('#bname').textContent = ev.name; $('#bdesc').textContent = ev.desc;
  const b = $('#banner'); b.classList.add('show'); clearTimeout(Hooks.twist.t);
  Hooks.twist.t = setTimeout(() => b.classList.remove('show'), 2200);
  SFX.play('twist');
};
Hooks.draft = draft => {
  if (NET.role === 'host') NET.sendDraft(draft);
  if (screen !== 'battle') return;
  if (draft.pending[S.me]) showDraft(draft.label, draft.pending[S.me]);
  else showDraftWaiting();
};
Hooks.end = res => {
  const battle = S;
  setTimeout(() => {
    if (screen !== 'battle' || S !== battle) return;
    const mine = myTeamNow(), outcome = !res.winner ? 'draw' : res.winner === mine ? 'win' : 'lose';
    $('#endTitle').textContent = { win: 'VICTORY!', lose: 'DEFEAT', draw: 'DRAW' }[outcome];
    $('#endTitle').style.color = outcome === 'win' ? '#7fb0ff' : outcome === 'lose' ? '#ff7b7e' : '#ddd';
    const mineC = mine === 'blue' ? res.b : res.r, theirC = mine === 'blue' ? res.r : res.b;
    $('#endCrowns').textContent = `${format === '2v2' || S.players.length > 2 ? 'Your team' : 'You'} ${mineC} 👑  —  ${theirC} 👑 Enemy`;
    $('#endNote').textContent = res.note || '';
    $('#rematchBtn').className = 'btn ' + (lastMode === 'chaos' ? 'chaos' : 'classic');
    $('#rematchBtn').classList.toggle('hidden', NET.role === 'client');
    $('#endWait').classList.toggle('hidden', NET.role !== 'client');
    show('end'); SFX.play(outcome === 'win' ? 'win' : 'lose');
  }, 1000);
};

function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.style.opacity = 1;
  clearTimeout(toast.t); toast.t = setTimeout(() => el.style.opacity = 0, 1600);
}
const OVERLAYS = ['menu', 'deck', 'draft', 'pause', 'end', 'lobby'];
function show(id) { for (const o of OVERLAYS) $('#' + o).classList.toggle('hidden', o !== id); }

// ---------- Battle flow ----------
function enterBattle(mode) {
  if (typeof sbKey !== 'undefined') { sbKey = null; $('#sandbox').classList.add('hidden'); $('#row').classList.remove('hidden'); $('#energy').classList.remove('hidden'); }
  if (typeof CAM !== 'undefined') { camSetMode('fixed'); possessArm = false; keys.clear(); }
  lastMode = mode; screen = 'battle'; userPaused = false; sel = -1; handSig = '';
  $('#stage').classList.toggle('chaos', mode === 'chaos');
  $('#twistTag').style.display = mode === 'chaos' ? '' : 'none';
  show(null);
  resizeCanvas(); updateCamUI();
}
let sbKey = null, sbSide = 'blue', sbTier = null;
function startSandbox() {
  NET.role === 'local' || NET.leave();
  const seats = [{ team: 'blue', deck: myDeck, ai: false, name: myName }, { team: 'red', deck: PRESETS[1].cards, ai: false, name: 'Dummy' }];
  enterBattle('classic');
  newBattle({ mode: 'classic', seats, difficulty, me: 0, sandbox: true });
  sbKey = null; sbSide = 'blue'; sbTier = null;
  renderSandbox();
  toast('Sandbox: pick any card below and place it anywhere');
}
function renderSandbox() {
  const on = !!(S && S.sandbox && screen === 'battle');
  $('#sandbox').classList.toggle('hidden', !on);
  $('#row').classList.toggle('hidden', on); $('#energy').classList.toggle('hidden', on);
  if (!on) return;
  $('#sbCards').innerHTML = Object.keys(CARDS).map(k => `<div class="sbc ${k === sbKey ? 'on' : ''} ${CARDS[k].champion ? 'champ' : ''}" data-k="${k}" title="${CARDS[k].name}"><span>${CARDS[k].icon}</span><b>${CARDS[k].name}</b></div>`).join('');
  $('#sbSide').textContent = sbSide === 'blue' ? '🔵 Your team' : '🔴 Enemy team';
  $('#sbSide').className = 'chip ' + sbSide;
  $('#sbTier').textContent = sbTier ? RARITY[sbTier].label : 'No upgrade';
  $('#sbTier').style.background = sbTier ? RARITY[sbTier].col : '';
  $('#sbTier').style.color = sbTier ? '#111' : '';
  $('#sbAI').textContent = S.players[1].ai ? '🤖 Enemy bot: ON' : '🤖 Enemy bot: OFF';
}
$('#sbCards').addEventListener('pointerdown', ev => {
  const c = ev.target.closest('.sbc'); if (!c) return;
  ev.preventDefault(); SFX.unlock();
  sbKey = sbKey === c.dataset.k ? null : c.dataset.k; dragging = !!sbKey; renderSandbox(); SFX.play('pick');
});
$('#sbSide').addEventListener('click', () => { sbSide = sbSide === 'blue' ? 'red' : 'blue'; renderSandbox(); });
$('#sbTier').addEventListener('click', () => { sbTier = { null: 'common', common: 'rare', rare: 'epic', epic: null }[sbTier]; renderSandbox(); });
$('#sbAI').addEventListener('click', () => { S.players[1].ai = !S.players[1].ai; renderSandbox(); });
$('#sbClear').addEventListener('click', () => { if (CAM.mode === 'possess') releasePossess(true); sandboxClear(); toast('Field cleared'); });
$('#sbTowers').addEventListener('click', () => { sandboxResetTowers(); toast('Towers rebuilt'); });
$('#sandboxBtn').addEventListener('click', () => { SFX.unlock(); startSandbox(); });
function startLocal(mode) {
  NET.role === 'local' || NET.leave();
  const seats = [{ team: 'blue', deck: myDeck, ai: false, name: myName }];
  if (format === '2v2') seats.push({ team: 'red', deck: aiDeck(), ai: true, name: 'Rival 1' }, { team: 'blue', deck: aiDeck(), ai: true, name: 'Ally' }, { team: 'red', deck: aiDeck(), ai: true, name: 'Rival 2' });
  else seats.push({ team: 'red', deck: aiDeck(), ai: true, name: 'Rival' });
  enterBattle(mode);
  newBattle({ mode, seats, difficulty, me: 0 });
}

// ---------- Drafts ----------
let offers = [];
function showDraft(label, list) {
  offers = list; sel = -1;
  $('#dround').textContent = label;
  $('#dsub').textContent = 'Choose an upgrade for one of your cards. Everyone else is picking too.';
  $('#dopts').innerHTML = offers.map((o, i) => {
    const c = CARDS[o.k], mod = MODS[o.k][o.r], cur = me().mods[o.k];
    return `<div class="dopt" data-i="${i}" style="--rc:${RARITY[o.r].col}">
      <div class="di">${c.icon}</div>
      <div><div class="dr">${RARITY[o.r].label} · ${c.name}${cur ? ' · replaces ' + MODS[o.k][cur].name : ''}</div>
      <div class="dn">${mod.name}</div><div class="dd">${mod.desc}</div></div></div>`;
  }).join('');
  renderModList();
  show('draft');
}
function showDraftWaiting() {
  offers = [];
  $('#dsub').textContent = 'Waiting for the other players to pick…';
  $('#dopts').innerHTML = '<div style="font-size:40px;text-align:center">⏳</div>';
  renderModList(); show('draft');
}
function renderModList() {
  const entries = Object.entries(me().mods);
  $('#myMods').innerHTML = entries.length
    ? entries.map(([k, r]) => `<span class="emod" style="border-color:${RARITY[r].col}">${CARDS[k].icon} ${MODS[k][r].name}</span>`).join('')
    : '<span style="color:#667;font-size:12px">None yet</span>';
}
$('#dopts').addEventListener('click', ev => {
  const el = ev.target.closest('.dopt'); if (!el) return;
  const i = +el.dataset.i, o = offers[i]; if (!o) return;
  SFX.play('pick');
  if (NET.role === 'client') { me().mods[o.k] = o.r; NET.toHost({ a: 'pick', i }); showDraftWaiting(); return; }
  chooseDraft(S.me, i); handSig = '';
  if (S.paused && !(S.draft && S.draft.pending[S.me])) showDraftWaiting();
  if (!S.paused) toast(`${CARDS[o.k].icon} ${MODS[o.k][o.r].name} equipped!`);
});

// ---------- HUD ----------
// The four hand slots are kept on screen and updated in place, so they can animate.
let handEls = null, slotKeys = [], handOwner = null, lastNext = '';
function ensureHand() {
  if (handEls && handOwner === S) return;
  $('#hand').innerHTML = [0, 1, 2, 3].map(i => `<div class="card" data-i="${i}"><div class="fill"></div><div class="cost"></div><div class="ico"></div><div class="nm"></div><div class="mod"></div><div class="onfield">ON FIELD</div></div>`).join('');
  handEls = [...document.querySelectorAll('#hand .card')].map(el => ({ el, cost: el.querySelector('.cost'), ico: el.querySelector('.ico'), nm: el.querySelector('.nm'), mod: el.querySelector('.mod'), fill: el.querySelector('.fill'), of: el.querySelector('.onfield'), wasNo: false }));
  slotKeys = [null, null, null, null]; handOwner = S; lastNext = '';
}
function updateHand(P0, champOn) {
  ensureHand();
  P0.hand.forEach((k, i) => {
    const h = handEls[i], c = CARDS[k]; if (!h || !c) return;
    const r = P0.mods[k], id = k + ':' + (r || '');
    if (slotKeys[i] !== id) {
      const replaced = slotKeys[i] !== null;
      slotKeys[i] = id;
      h.ico.textContent = c.icon; h.nm.textContent = c.name;
      h.mod.style.display = r ? '' : 'none';
      if (r) { h.mod.textContent = MODS[k][r].name; h.mod.style.background = RARITY[r].col; }
      if (replaced) { h.el.classList.remove('dealt'); void h.el.offsetWidth; h.el.classList.add('dealt'); }
    }
    const cost = costOf(k), blocked = !!(c.champion && champOn), no = cost > P0.energy || blocked, cl = h.el.classList;
    if (h.cost.textContent !== String(cost)) h.cost.textContent = cost;
    cl.toggle('sel', i === sel); cl.toggle('no', no); cl.toggle('cheap', twist('cheap')); cl.toggle('champ', !!c.champion);
    for (const rr of RARITIES) cl.toggle('m-' + rr, r === rr);
    if (h.wasNo && !no) { cl.remove('ready'); void h.el.offsetWidth; cl.add('ready'); }   // little pop when it becomes affordable
    h.wasNo = no;
    h.of.style.display = blocked ? '' : 'none';
    h.fill.style.height = blocked ? '0%' : (Math.max(0, 1 - P0.energy / cost) * 100).toFixed(1) + '%';
  });
}
function flyCard(i, tx, ty) {
  const h = handEls && handEls[i]; if (!h) return;
  const r = h.el.getBoundingClientRect();
  const c = h.el.cloneNode(true);
  c.classList.remove('sel', 'dealt', 'no', 'ready'); c.classList.add('flycard');
  Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  document.body.appendChild(c);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    c.style.transform = `translate(${tx - r.left - r.width / 2}px, ${ty - r.top - r.height / 2}px) scale(.22) rotate(25deg)`;
    c.style.opacity = '0';
  }));
  setTimeout(() => c.remove(), 420);
}
function renderHUD() {
  const P0 = me(), mine = P0.team, foeT = other(mine);
  const champOn = P0.champ && P0.champ.alive;
  if (!S.sandbox) updateHand(P0, champOn);
  const sig = [S.players.filter(p => p.team === foeT).map(p => JSON.stringify(p.mods)).join(), P0.queue[0], JSON.stringify(P0.mods)].join('|');
  if (sig !== handSig) {
    handSig = sig;
    const nk = P0.queue[0];
    $('#next').textContent = nk ? CARDS[nk].icon : '';
    $('#next').style.borderColor = nk && P0.mods[nk] ? RARITY[P0.mods[nk]].col : '';
    if (nk && nk !== lastNext) { const n = $('#next'); n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); lastNext = nk; }
    const em = []; for (const p of S.players) if (p.team === foeT) for (const [k, r] of Object.entries(p.mods)) em.push([k, r]);
    $('#enemyMods').innerHTML = em.length ? '<span class="etag">ENEMY</span>' +
      em.map(([k, r]) => `<span class="echip" title="${CARDS[k].name}: ${MODS[k][r].name}" style="border-color:${RARITY[r].col}">${CARDS[k].icon}</span>`).join('') : '';
  }
  $('#efill').style.width = (P0.energy * 10) + '%';
  $('#enum').textContent = Math.floor(P0.energy);
  const t = Math.max(0, Math.ceil(S.time));
  $('#timer').textContent = S.sandbox ? '🧪 SANDBOX' : (S.overtime ? 'OT ' : '') + Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  $('#timer').classList.toggle('ot', S.overtime);
  $('#x2').style.display = (S.overtime || S.time <= 60) ? '' : 'none';
  $('#x2').textContent = S.overtime ? '3× ⚡' : '2× ⚡';
  $('#crB').textContent = S.crowns[mine] + ' 👑'; $('#crR').textContent = S.crowns[foeT] + ' 👑';
  $('#crB').style.color = mine === 'blue' ? '#8fb2ff' : '#ff8a8d'; $('#crR').style.color = mine === 'blue' ? '#ff8a8d' : '#8fb2ff';
  if (S.mode === 'chaos') {
    if (S.twist) { $('#ttxt').textContent = `${S.twist.icon} ${S.twist.name}`; $('#tbar').style.width = (S.twistT / TWIST_DUR * 100) + '%'; }
    else { $('#ttxt').textContent = `🌀 Twist in ${Math.ceil(S.twistT)}s`; $('#tbar').style.width = ((1 - S.twistT / (S.lastTwist ? TWIST_GAP : 25)) * 100) + '%'; }
  }
  // champion ability button
  const ab = $('#abilityBtn');
  if (champOn && !S.over) {
    const A = CARDS[P0.champ.key].ability, ready = P0.abilityCd <= 0 && P0.energy >= A.cost;
    ab.classList.remove('hidden'); ab.classList.toggle('ready', ready);
    $('#abIco').textContent = A.icon; $('#abName').textContent = A.name; $('#abCost').textContent = A.cost;
    $('#abCd').style.height = (P0.abilityCd / A.cd * 100) + '%';
  } else ab.classList.add('hidden');
}

// ---------- Battle input ----------
function toWorld(ev) { return screenToTile(ev.clientX, ev.clientY); }
function battleLive() { return screen === 'battle' && S && !S.over && !S.paused && !userPaused; }
function selectedKey() {
  if (!S || screen !== 'battle' || !S.players[S.me]) return null;
  if (S.sandbox) return sbKey;
  return sel >= 0 ? me().hand[sel] : null;
}
function tryDeploy(p) {
  if (!battleLive() || !p) return;
  if (S.sandbox) {
    if (!sbKey) return;
    const q = snapPlace(sbKey, p);
    if (!sandboxSpawn(sbSide, sbKey, q.x, q.y, sbTier)) { toast("Can't place there"); SFX.play('error'); return; }
    placeBurst(sbKey, q.x, q.y);
    return;
  }
  if (sel < 0) return;
  const P0 = me(), key = P0.hand[sel];
  if (!key) return;
  p = snapPlace(key, p);
  if (costOf(key) > P0.energy) { toast('Not enough energy'); SFX.play('error'); return; }
  if (CARDS[key].champion && P0.champ && P0.champ.alive) { toast('Your champion is already on the field'); SFX.play('error'); return; }
  if (!canDeploy(P0.team, p.x, p.y, key)) { toast(CARDS[key].type === 'building' ? 'Buildings go on your side, clear of towers' : "Can't deploy there"); SFX.play('error'); return; }
  const [cx, cy] = tileToClient(p.x, p.y, 0.4);
  if (NET.role === 'client') { flyCard(sel, cx, cy); NET.toHost({ a: 'play', idx: sel, x: p.x, y: p.y }); sel = -1; SFX.play('deploy'); placeBurst(key, p.x, p.y); return; }
  const idx = sel;
  if (play(S.me, idx, p.x, p.y)) { flyCard(idx, cx, cy); placeBurst(key, p.x, p.y); sel = -1; }
}
function tryAbility() {
  if (!battleLive()) return;
  if (NET.role === 'client') NET.toHost({ a: 'ability' });
  else if (!useAbility(S.me)) SFX.play('error');
}
function selectCard(i) {
  sel = sel === i ? -1 : i;
  if (sel >= 0) {
    const k = me().hand[sel], r = me().mods[k];
    if (r) toast(`${RARITY[r].label} · ${MODS[k][r].name}: ${MODS[k][r].desc}`);
    else if (CARDS[k].anywhere) toast('Tunneler: tap anywhere on the map');
  }
}
$('#hand').addEventListener('pointerdown', ev => {
  SFX.unlock();
  const c = ev.target.closest('.card'); if (!c || !battleLive() || S.sandbox) return;
  selectCard(+c.dataset.i); dragging = sel >= 0; ev.preventDefault();
});
// ---- Camera + possession controls ----
let possessArm = false;
const keys = new Set();
const ptrs = new Map();           // active pointers on the arena (for drag / pinch)
let joyVec = { x: 0, y: 0 }, lastSteer = { mx: 0, my: 0, t: 0, fire: false };
let fireMouse = false, fireBtn = false;
const possessedId = () => S && S.players[S.me] ? (S.players[S.me].possessId || (NET.role === 'client' && CAM.mode === 'possess' ? CAM.follow : 0)) : 0;
function setCamMode(mode) {
  if (mode !== 'possess' && CAM.mode === 'possess') releasePossess(true);
  camSetMode(mode);
  updateCamUI();
}
function updateCamUI() {
  $('#camBtn').classList.toggle('on', CAM.mode === 'free');
  $('#possessBtn').classList.toggle('on', CAM.mode === 'possess' || possessArm);
  $('#possessBar').classList.toggle('hidden', CAM.mode !== 'possess');
  $('#joy').classList.toggle('hidden', CAM.mode !== 'possess');
  $('#attackBtn').classList.toggle('hidden', CAM.mode !== 'possess');
  $('#camHint').classList.toggle('hidden', CAM.mode !== 'free');
}
function armPossess() {
  if (CAM.mode === 'possess') return releasePossess();
  possessArm = !possessArm; updateCamUI();
  if (possessArm) toast('Tap one of your troops to take control');
}
function doPossess(e) {
  possessArm = false;
  if (NET.role === 'client') NET.toHost({ a: 'possess', id: e.id });
  else if (!possess(S.me, e.id)) { toast("Can't control that one"); updateCamUI(); return; }
  camSetMode('possess', e.id);
  $('#possessName').textContent = (CARDS[e.key] || EXTRA[e.key] || { name: 'Troop' }).name;
  SFX.play('pick'); updateCamUI();
}
function releasePossess(silent) {
  fireMouse = false; fireBtn = false; AIM = null;
  if (NET.role === 'client') NET.toHost({ a: 'unpossess' }); else if (S && S.players[S.me]) unpossess(S.me);
  if (CAM.mode === 'possess') camSetMode('free');
  possessArm = false; updateCamUI();
  if (!silent) toast('Released control');
}
function canvasClick(p) {
  if (!p) return;
  if (possessArm) { const e = pickOwnTroop(p); if (e) doPossess(e); else toast('Tap one of YOUR troops'); return; }
  tryDeploy(p);
}
const mouse = { x: 0, y: 0, cx: 0, cy: 0, vx: 0, rot: 0, type: 'mouse', over: false };
window.addEventListener('pointermove', ev => {
  const r = cv.getBoundingClientRect();
  mouse.vx = ev.clientX - mouse.x; mouse.x = ev.clientX; mouse.y = ev.clientY; mouse.type = ev.pointerType;
  mouse.over = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom && !ev.target.closest('#bar, #hudBtns, #possessBar, #joy, #attackBtn, #abilityBtn, #sandbox');
  hover = toWorld(ev);
  const pt = ptrs.get(ev.pointerId); if (!pt || screen !== 'battle') return;
  const dx = ev.clientX - pt.x, dy = ev.clientY - pt.y;
  pt.x = ev.clientX; pt.y = ev.clientY;
  if (Math.hypot(ev.clientX - pt.sx, ev.clientY - pt.sy) > 6) pt.moved = true;
  if (!pt.moved || CAM.mode === 'fixed' || pt.attack) return;
  if (ptrs.size >= 2) { // pinch to zoom + two-finger pan
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pt.pinch) camZoom(pt.pinch / Math.max(20, d));
    for (const q of ptrs.values()) q.pinch = d;
    camPan(dx / 2, dy / 2);
  } else if (CAM.mode === 'free' && (pt.btn === 2 || ev.shiftKey)) camPan(dx, dy);
  else camOrbit(dx, dy);
});
window.addEventListener('pointerup', ev => {
  if (dragging) { const p = toWorld(ev); if (p) tryDeploy(p); }
  dragging = false;
  const pt = ptrs.get(ev.pointerId);
  if (pt && pt.attack) fireMouse = false;
  if (pt) { ptrs.delete(ev.pointerId); if (!pt.moved && !pt.done && ptrs.size === 0) canvasClick(toWorld(ev)); }
});
window.addEventListener('pointercancel', ev => { const pt = ptrs.get(ev.pointerId); if (pt && pt.attack) fireMouse = false; ptrs.delete(ev.pointerId); });
window.addEventListener('blur', () => { fireMouse = false; fireBtn = false; });
cv.addEventListener('pointerdown', ev => {
  SFX.unlock(); hover = toWorld(ev);
  const pt = { x: ev.clientX, y: ev.clientY, sx: ev.clientX, sy: ev.clientY, btn: ev.button, moved: false, done: false };
  // classic camera: deploy instantly on press, like before
  if (CAM.mode === 'fixed' && !possessArm && ev.button === 0) { tryDeploy(hover); pt.done = true; }
  if (CAM.mode === 'possess' && ev.pointerType === 'mouse' && ev.button === 0 && selectedKey() === null) { fireMouse = true; pt.done = true; pt.attack = true; }
  ptrs.set(ev.pointerId, pt);
});
cv.addEventListener('contextmenu', ev => ev.preventDefault());
cv.addEventListener('wheel', ev => {
  if (screen !== 'battle') return;
  ev.preventDefault();
  if (CAM.mode === 'fixed') { setCamMode('free'); toast('Free camera: drag to look, right-drag to pan, WASD to move'); }
  camZoom(Math.exp(ev.deltaY * 0.0012));
}, { passive: false });
$('#camBtn').addEventListener('click', () => { if (!S || screen !== 'battle') return; setCamMode(CAM.mode === 'free' ? 'fixed' : 'free'); if (CAM.mode === 'free') toast('Free camera: drag to look, right-drag to pan, WASD to move'); });
$('#possessBtn').addEventListener('click', () => { if (screen === 'battle' && battleLive()) armPossess(); });
$('#releaseBtn').addEventListener('click', () => releasePossess());
{
  const ab = $('#attackBtn');
  ab.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); fireBtn = true; ab.setPointerCapture(ev.pointerId); });
  const up = () => { fireBtn = false; };
  ab.addEventListener('pointerup', up); ab.addEventListener('pointercancel', up); ab.addEventListener('lostpointercapture', up);
}
// on-screen joystick (possession)
(() => {
  const joy = $('#joy'), knob = $('#joyKnob'); let jid = null;
  const setFrom = ev => {
    const r = joy.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let x = (ev.clientX - cx) / (r.width / 2), y = (ev.clientY - cy) / (r.height / 2); const L = Math.hypot(x, y); if (L > 1) { x /= L; y /= L; }
    joyVec = { x, y: -y }; knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
  };
  joy.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); jid = ev.pointerId; joy.setPointerCapture(jid); setFrom(ev); });
  joy.addEventListener('pointermove', ev => { if (ev.pointerId === jid) setFrom(ev); });
  const end = ev => { if (ev.pointerId !== jid) return; jid = null; joyVec = { x: 0, y: 0 }; knob.style.transform = ''; };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
})();
// a little card follows the mouse while a card is selected; the system cursor hides
let ccKey = '';
function cursorTick(dt) {
  const key = selectedKey(), cc = $('#cursorCard');
  const show = !!key && mouse.over && mouse.type === 'mouse' && battleLive();
  cv.style.cursor = show ? 'none' : (CAM.mode !== 'fixed' ? 'grab' : '');
  if (!show) { cc.classList.add('hidden'); mouse.cx = mouse.x; mouse.cy = mouse.y; return; }
  if (cc.classList.contains('hidden')) { cc.classList.remove('hidden'); cc.classList.remove('pop'); void cc.offsetWidth; cc.classList.add('pop'); }
  if (ccKey !== key + (S.sandbox ? sbTier : '')) {
    ccKey = key + (S.sandbox ? sbTier : '');
    cc.querySelector('.ci').textContent = CARDS[key].icon;
    cc.querySelector('.cc').textContent = S.sandbox ? '∞' : costOf(key);
  }
  const p = hover && snapPlace(key, hover);
  cc.classList.toggle('bad', !p || !placeOk(key, p));
  const k = Math.min(1, dt * 22);
  mouse.cx += (mouse.x + 16 - mouse.cx) * k; mouse.cy += (mouse.y + 14 - mouse.cy) * k;
  mouse.rot += (clamp(mouse.vx * 1.4, -28, 28) - 6 - mouse.rot) * Math.min(1, dt * 10); mouse.vx *= 0.8;
  cc.style.transform = `translate(${mouse.cx}px, ${mouse.cy}px) rotate(${mouse.rot}deg)`;
}

// per-frame: WASD / joystick drive the free camera or the possessed troop
function controlTick(dt) {
  if (screen !== 'battle' || !S) return;
  let ix = joyVec.x, iy = joyVec.y;
  if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
  if (keys.has('d') || keys.has('arrowright')) ix += 1;
  if (keys.has('w') || keys.has('arrowup')) iy += 1;
  if (keys.has('s') || keys.has('arrowdown')) iy -= 1;
  const L = Math.hypot(ix, iy); if (L > 1) { ix /= L; iy /= L; }
  if (CAM.mode === 'free') { if (L > 0) camMove(ix, iy, dt); return; }
  if (CAM.mode !== 'possess') return;
  const pid = possessedId(), e = pid && S.ents.find(x => x.id === CAM.follow);
  if (!e || !e.alive) {
    if (!lastSteer.lost) lastSteer.lost = performance.now();
    if (performance.now() - lastSteer.lost > 600) { lastSteer.lost = 0; releasePossess(true); toast('Your troop was defeated'); }
    return;
  }
  lastSteer.lost = 0;
  const { mx, my } = L > 0.05 ? steerFromInput(ix, iy) : { mx: 0, my: 0 };
  const hold = fireMouse || fireBtn;
  $('#attackBtn').classList.toggle('held', hold);
  // aim: the mouse on the ground; on touch, the nearest enemy in reach, else straight ahead
  if (mouse.type === 'mouse' && mouse.over && hover) AIM = { x: hover.x, y: hover.y };
  else if (mouse.type !== 'mouse') {
    let best = null, bd = (e.range || 1) + 3;
    for (const o of S.ents) if (o.alive && o.team !== e.team && !o.under && (!o.air || e.hitsAir || e.air)) { const d = Math.hypot(o.x - e.x, o.y - e.y) - o.r; if (d < bd) { bd = d; best = o; } }
    const b = camBasis();
    AIM = best ? { x: best.x, y: best.y } : { x: e.x + (L > 0.05 ? mx : b.fx) * 3, y: e.y + (L > 0.05 ? my : b.fz) * 3 };
  } else if (!AIM) AIM = { x: e.x, y: e.y + fwd(e.team) * 3 };
  if (NET.role === 'client') {
    const now = performance.now();
    if (Math.hypot(mx - lastSteer.mx, my - lastSteer.my) > 0.08 || hold !== lastSteer.hold || Math.hypot(AIM.x - (lastSteer.ax || 0), AIM.y - (lastSteer.ay || 0)) > 0.3 || (now - lastSteer.t > 150 && (mx || my || hold))) {
      NET.toHost({ a: 'steer', mx, my, hold, ax: AIM.x, ay: AIM.y }); lastSteer = { mx, my, t: now, hold, ax: AIM.x, ay: AIM.y };
    }
    if (e.possess) { e.possess.ax = AIM.x; e.possess.ay = AIM.y; }   // reticle follows instantly
  } else steer(S.me, mx, my, hold, AIM.x, AIM.y);
}
window.addEventListener('keyup', ev => keys.delete(ev.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
$('#abilityBtn').addEventListener('pointerdown', ev => { ev.preventDefault(); tryAbility(); });
window.addEventListener('keydown', ev => {
  if (screen !== 'battle' || !S || ev.target.tagName === 'INPUT') return;
  if (ev.key === 'Escape') {
    if (sel >= 0) sel = -1;
    else if (possessArm) { possessArm = false; updateCamUI(); }
    else if (CAM.mode === 'possess') releasePossess();
    else if (CAM.mode === 'free') setCamMode('fixed');
    else togglePause();
    return;
  }
  const k = ev.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { keys.add(k); if (CAM.mode !== 'fixed') ev.preventDefault(); return; }
  if (!battleLive()) return;
  if (k === 'c') { setCamMode(CAM.mode === 'free' ? 'fixed' : 'free'); return; }
  if (k === 'v') { armPossess(); return; }
  if (ev.key >= '1' && ev.key <= '4' && !S.sandbox) selectCard(+ev.key - 1);

  if (ev.key === 'q' || ev.key === 'Q') tryAbility();
  if (ev.key === ' ' && hover) { ev.preventDefault(); tryDeploy(hover); }
});
function togglePause() {
  if (!S || S.over) return;
  if (NET.role !== 'local') { show(userPaused ? null : 'pause'); userPaused = !userPaused; $('#resumeBtn').textContent = 'Back to battle'; return; }
  if (S.paused) return;
  userPaused = !userPaused; show(userPaused ? 'pause' : null);
}
$('#pauseBtn').addEventListener('click', togglePause);
$('#resumeBtn').addEventListener('click', togglePause);
$('#quitBtn').addEventListener('click', () => { userPaused = false; NET.leave(); goMenu(); });
$('#muteBtn').addEventListener('click', () => { muted = !muted; store.set('rr_mute', muted); $('#muteBtn').textContent = muted ? '🔇' : '🔊'; });
$('#muteBtn').textContent = muted ? '🔇' : '🔊';
$('#rematchBtn').addEventListener('click', () => NET.role === 'host' ? hostLaunch() : startLocal(lastMode));
$('#endMenu').addEventListener('click', () => { if (NET.role === 'host') { NET.toAll({ a: 'lobby' }); NET.raw({ t: 'reopen' }); NET.inBattle = false; openLobbyRoom(); } else { NET.leave(); goMenu(); } });

// ---------- Menu ----------
function goMenu() {
  screen = 'menu'; show('menu'); renderMenu();
  sbKey = null; $('#sandbox').classList.add('hidden'); $('#row').classList.remove('hidden'); $('#energy').classList.remove('hidden');
  camSetMode('fixed'); possessArm = false; updateCamUI();
  newBattle({ mode: 'classic', seats: [{ team: 'blue', deck: myDeck, ai: true }, { team: 'red', deck: PRESETS[1].cards, ai: true }], difficulty: 'easy', me: 0 }); // backdrop
}
function renderMenu() {
  $$('#diffSeg button').forEach(b => b.classList.toggle('on', b.dataset.diff === difficulty));
  $$('#fmtSeg button').forEach(b => b.classList.toggle('on', b.dataset.fmt === format));
  const avg = (myDeck.reduce((s, k) => s + CARDS[k].cost, 0) / 8).toFixed(1);
  $('#deckSummary').textContent = myDeck.map(k => CARDS[k].icon).join(' ') + `  ·  avg ${avg}`;
}
$$('[data-start]').forEach(b => b.addEventListener('click', () => { SFX.unlock(); startLocal(b.dataset.start); }));
$('#diffSeg').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; difficulty = b.dataset.diff; store.set('rr_diff', difficulty); renderMenu(); });
$('#fmtSeg').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; format = b.dataset.fmt; store.set('rr_format', format); renderMenu(); });

// ---------- Deck builder ----------
const typeLabel = c => c.champion ? 'Champion' : c.type === 'spell' ? 'Spell' : c.type === 'building' ? 'Building' : (c.air ? 'Air troop' : 'Troop');
function cardTile(k, extra = '') {
  const c = CARDS[k];
  return `<div class="card ${extra} ${c.champion ? 'champ' : ''}" data-k="${k}"><div class="cost">${c.cost}</div><div class="ico">${c.icon}</div><div class="nm">${c.name}</div><div class="type">${typeLabel(c)}</div></div>`;
}
function renderDeck() {
  $('#deckSlots').innerHTML = Array.from({ length: 8 }, (_, i) => editDeck[i] ? cardTile(editDeck[i]) : '<div class="slot">+</div>').join('');
  $('#collection').innerHTML = Object.keys(CARDS).map(k => cardTile(k, editDeck.includes(k) ? 'indeck' : '')).join('');
  const avg = editDeck.length ? (editDeck.reduce((s, k) => s + CARDS[k].cost, 0) / editDeck.length).toFixed(1) : '–';
  $('#avgCost').textContent = `${editDeck.length}/8 · avg cost ${avg}`;
  $('#deckDone').textContent = editDeck.length === 8 ? 'Save Deck' : `Pick ${8 - editDeck.length} more`;
  $('#deckDone').style.opacity = editDeck.length === 8 ? 1 : 0.5;
}
$('#presets').innerHTML = PRESETS.map((p, i) => `<button class="chip" data-p="${i}">${p.name}</button>`).join('');
$('#presets').addEventListener('click', ev => { const b = ev.target.closest('[data-p]'); if (!b) return; editDeck = PRESETS[+b.dataset.p].cards.slice(); renderDeck(); });
$('#deckBtn').addEventListener('click', () => { editDeck = myDeck.slice(); screen = 'deck'; show('deck'); renderDeck(); });
$('#deckDone').addEventListener('click', () => {
  if (editDeck.length !== 8) { toast('A deck needs exactly 8 cards'); return; }
  myDeck = editDeck.slice(); store.set('rr_deck', myDeck); goMenu();
});
$('#deck').addEventListener('click', ev => { const c = ev.target.closest('.card[data-k]'); if (c) openInfo(c.dataset.k); });

function statRows(c) {
  const rows = [];
  const tgt = c.bldg ? 'Buildings' : c.hitsAir ? 'Air & Ground' : 'Ground';
  if (c.type !== 'spell') {
    rows.push(['Hitpoints', Math.round(c.hp) + (c.count > 1 ? ` ×${c.count}` : '')]);
    if (c.shield) rows.push(['Shield', c.shield]);
    if (c.dmg) { rows.push(['Damage', c.dmg + (c.ramp ? ' (ramps)' : '')]); rows.push(['Hit speed', c.hs + 's']); rows.push(['DPS', Math.round(c.dmg / c.hs * (c.count || 1))]); }
    if (c.dmg) rows.push(['Targets', tgt]);
    if (c.range) rows.push(['Range', c.range < 1.5 ? 'Melee' : c.range]);
    if (c.speed) rows.push(['Speed', c.speed >= 2 ? 'Very fast' : c.speed >= 1.5 ? 'Fast' : c.speed >= 1 ? 'Medium' : 'Slow']);
    if (c.splash || c.cleave) rows.push(['Splash', c.splash || c.cleave]);
    if (c.heal) rows.push(['Healing', c.heal.amt + '/s']);
    if (c.life) rows.push(['Lifetime', c.life + 's']);
  } else {
    if (c.dmg) rows.push(['Damage', c.dmg]);
    if (c.dmg) rows.push(['Tower damage', Math.round(c.dmg * c.towerMul)]);
    rows.push(['Radius', c.radius]);
    if (c.freeze) rows.push(['Freeze', c.freeze + 's']);
    if (c.waves) rows.push(['Waves', c.waves]);
    if (c.rallyDur) rows.push(['Duration', c.rallyDur + 's']);
    if (c.summon) rows.push(['Militia', c.summon.n]);
    if (c.pull) rows.push(['Pull', c.pull + ' tiles']);
  }
  return rows;
}
function openInfo(k) {
  const c = CARDS[k], inDeck = editDeck.includes(k);
  $('#infoPanel').innerHTML = `
    <div class="ihead"><div class="big">${c.icon}</div><div><div class="t1">${c.name}</div><div class="t2">${typeLabel(c)} · ${c.cost} energy</div></div></div>
    <p style="margin:10px 0 0;color:#c3cadc;font-size:14px">${c.desc}</p>
    ${c.ability ? `<div class="mrow" style="border-color:#ffd34d"><div class="r" style="color:#ffd34d">ABILITY · ${c.ability.cost} energy · ${c.ability.cd}s cooldown</div><div class="n">${c.ability.icon} ${c.ability.name}</div><div class="d">${c.ability.desc}</div></div>` : ''}
    <div class="stats">${statRows(c).map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('')}</div>
    <div class="label" style="margin:0">CHAOS UPGRADES</div>
    ${RARITIES.map(r => `<div class="mrow" style="border-color:${RARITY[r].col}"><div class="r" style="color:${RARITY[r].col}">${RARITY[r].label}</div><div class="n">${MODS[k][r].name}</div><div class="d">${MODS[k][r].desc}</div></div>`).join('')}
    <div class="pbtns">
      <button class="btn ${inDeck ? 'ghost' : 'classic'}" id="infoToggle">${inDeck ? 'Remove from deck' : 'Add to deck'}</button>
      <button class="btn ghost" id="infoClose" style="width:110px">Close</button>
    </div>`;
  $('#info').classList.remove('hidden');
  $('#infoClose').onclick = () => $('#info').classList.add('hidden');
  $('#infoToggle').onclick = () => {
    if (inDeck) editDeck = editDeck.filter(x => x !== k);
    else if (editDeck.length >= 8) { toast('Deck is full. Remove a card first.'); return; }
    else if (c.champion && editDeck.some(isChampion)) { toast('Only one champion per deck.'); return; }
    else editDeck.push(k);
    $('#info').classList.add('hidden'); renderDeck();
  };
}
$('#info').addEventListener('click', ev => { if (ev.target.id === 'info') $('#info').classList.add('hidden'); });

// ---------- Play with friends (lobby) ----------
$('#friendsBtn').addEventListener('click', () => { screen = 'lobby'; $('#lobbyName').value = myName; openLobbyHome(); });
function openLobbyHome() {
  show('lobby'); $('#lobbyHome').classList.remove('hidden'); $('#lobbyRoom').classList.add('hidden'); $('#lobbyErr').textContent = '';
}
function openLobbyRoom() {
  screen = 'lobby'; show('lobby'); $('#lobbyHome').classList.add('hidden'); $('#lobbyRoom').classList.remove('hidden');
  renderLobby();
}
function saveName() { myName = ($('#lobbyName').value || 'Player').trim().slice(0, 16) || 'Player'; store.set('rr_name', myName); }
$('#createRoom').addEventListener('click', async () => {
  saveName();
  try { await NET.create(myName, myDeck); } catch (e) { $('#lobbyErr').textContent = e.message; }
});
$('#joinRoom').addEventListener('click', async () => {
  saveName();
  const code = $('#joinCode').value.trim().toUpperCase();
  if (code.length !== 4) { $('#lobbyErr').textContent = 'Room codes are 4 letters.'; return; }
  try { await NET.join(code, myName, myDeck); } catch (e) { $('#lobbyErr').textContent = e.message; }
});
$('#lobbyBack').addEventListener('click', () => { NET.leave(); goMenu(); });
$('#leaveRoom').addEventListener('click', () => { NET.leave(); openLobbyHome(); });
$('#lobbyFmt').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; lobbyFormat = b.dataset.fmt; renderLobby(); });
$('#lobbyModeSeg').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; lobbyMode = b.dataset.mode; renderLobby(); });
$('#startOnline').addEventListener('click', () => hostLaunch());
function renderLobby() {
  const host = NET.role === 'host';
  $('#roomCode').textContent = NET.code || '····';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const url = local && NET.ip ? `http://${NET.ip}:${NET.port}/?room=${NET.code}` : location.origin + '/?room=' + NET.code;
  $('#roomLink').textContent = host ? url : '';
  $('#roomLinkRow').classList.toggle('hidden', !host);
  const teams = lobbyFormat === '2v2' ? ['blue', 'red', 'blue', 'red'] : ['blue', 'red'];
  const slots = teams.map((t, i) => {
    const h = NET.roster[i];
    return `<div class="seat ${t}"><span>${t === 'blue' ? '🔵' : '🔴'}</span><b>${h ? h.name + (h.id === NET.id ? ' (you)' : '') + (h.host ? ' ★' : '') : 'Bot'}</b></div>`;
  });
  const extra = NET.roster.length > teams.length ? `<p style="font-size:12px;color:#ffb347">${NET.roster.length - teams.length} player(s) won't fit in 1v1. Switch to 2v2.</p>` : '';
  $('#seats').innerHTML = slots.join('') + extra;
  $$('#lobbyFmt button').forEach(b => b.classList.toggle('on', b.dataset.fmt === lobbyFormat));
  $$('#lobbyModeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === lobbyMode));
  $('#hostControls').classList.toggle('hidden', !host);
  $('#clientWait').classList.toggle('hidden', host);
}
function hostLaunch() {
  format = lobbyFormat;
  const cfg = NET.hostStart({ mode: lobbyMode, format: lobbyFormat, difficulty, hostDeck: myDeck, aiDeckFn: aiDeck });
  enterBattle(lobbyMode);
  newBattle(cfg);
}
NET.on.roster = () => { if (screen === 'lobby') openLobbyRoom(); };
NET.on.error = msg => { $('#lobbyErr').textContent = msg; NET.leave(); };
NET.on.hostleft = () => { toast('The host left the game.'); goMenu(); };
NET.on.closed = () => { if (screen !== 'menu') { toast('Disconnected from the game server.'); goMenu(); } };
NET.on.lobby = () => openLobbyRoom();
NET.on.start = msg => {
  format = msg.seats.length > 2 ? '2v2' : '1v1';
  enterBattle(msg.mode);
  makeMirror(msg, msg.pidOf[NET.id]);
  if (msg.mode === 'chaos') showDraftWaiting();
};
NET.on.draft = msg => { if (screen === 'battle') showDraft(msg.label, msg.offers); };

// ---------- Main loop ----------
let last = performance.now(), lastFrameAt = performance.now();
function frame(now) {
  lastFrameAt = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (S) {
    if (screen === 'battle') {
      controlTick(dt); cursorTick(dt);
      if (NET.role === 'client') NET.clientFrame(dt);
      else if (!userPaused || NET.role === 'host') update(dt);
      if (NET.role === 'host') NET.hostTick(dt);
      // close the draft screen once everyone has picked
      if (!S.paused && !$('#draft').classList.contains('hidden')) show(userPaused ? 'pause' : null);
    }
    const selKey = selectedKey();
    draw(selKey, hover);
    if (screen === 'battle') renderHUD();
  }
  requestAnimationFrame(frame);
}
// Browsers pause animation frames in background tabs. A host must keep the
// battle running for everyone, so a worker heartbeat drives it while hidden.
try {
  const hb = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' })));
  let lastHb = performance.now();
  hb.onmessage = () => {
    const now = performance.now(); let dt = Math.min(0.2, (now - lastHb) / 1000); lastHb = now;
    // take over only when animation frames have stopped arriving
    if (now - lastFrameAt < 250 || NET.role !== 'host' || screen !== 'battle' || !S) return;
    while (dt > 0.0001) { const step = Math.min(0.05, dt); update(step); NET.hostTick(step); dt -= step; }
  };
} catch (e) { /* workers unavailable: host must keep the tab in front */ }
window.addEventListener('resize', resizeCanvas);
document.addEventListener('visibilitychange', () => { if (document.hidden && battleLive() && NET.role === 'local') togglePause(); });
goMenu();
resizeCanvas();
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam) { screen = 'lobby'; openLobbyHome(); $('#lobbyName').value = myName; $('#joinCode').value = roomParam.toUpperCase(); }
requestAnimationFrame(frame);
