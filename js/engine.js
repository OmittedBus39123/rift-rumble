'use strict';
// ============================================================
//  Rift Rumble — battle engine (1v1 and 2v2, per-player hands)
// ============================================================
let S = null, NEXT_ID = 1;
const nid = () => NEXT_ID++;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const edge = (a, b) => dist(a, b) - a.r - b.r;
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const other = t => t === 'blue' ? 'red' : 'blue';
const fwd = t => t === 'blue' ? -1 : 1;          // y-direction toward the enemy
const sideOf = y => y > 16 ? 1 : -1;
const inRiver = e => e.y > RT - 0.05 && e.y < RB + 0.05;
const nearestBridge = x => Math.abs(x - BRIDGES[0]) < Math.abs(x - BRIDGES[1]) ? BRIDGES[0] : BRIDGES[1];
const twist = id => !!(S && S.twist && S.twist.id === id);
const costOf = key => twist('cheap') ? 1 : CARDS[key].cost;
const P = pid => S.players[pid];

// UI layer fills these in
const Hooks = { sfx() {}, draft() {}, end() {}, twist() {}, toast() {}, dealt() {} };

// ---------- Setup ----------
function ent(o) {
  return Object.assign({ id: nid(), alive: true, flash: 0, atk: 0, frozen: 0, stunT: 0, slowT: 0, rageT: 0, rageDmg: 1,
    burn: null, brittle: false, cd: 0, rt: 0, target: null, shield: 0, maxShield: 0, deploy: 0, air: false, hitsAir: false,
    mod: null, r: 0.4, speed: 0, dmg: 0, multishot: 1, owner: -1, under: false, whirl: 0 }, o);
}
function makePlayer(pid, seat) {
  const d = shuffle(seat.deck);
  return { pid, team: seat.team, name: seat.name || 'Player ' + (pid + 1), deck: seat.deck.slice(), ai: !!seat.ai,
    energy: 5, hand: d.slice(0, 4), queue: d.slice(4), mods: {}, aiT: 2 + Math.random(), abilityCd: 0, champ: null };
}
function makeTower(team, king, x, y) {
  const hp = king ? 4000 : 2500;
  return ent({ kind: 'tower', team, king, key: king ? 'king' : 'princess', icon: king ? '👑' : '🏰', x, y: team === 'blue' ? y : H - y,
    r: king ? 1.6 : 1.25, hp, maxhp: hp, dmg: king ? 100 : 90, hs: king ? 1.0 : 0.8, range: king ? 7 : 7.5,
    hitsAir: true, proj: true, projSpd: 14, active: !king });
}
// seats: [{ team, deck, ai, name }]; me = the local player's index
function newBattle({ mode, seats, difficulty, me = 0, sandbox = false }) {
  NEXT_ID = 1;
  S = { mode, difficulty, me, time: 180, overtime: false, over: false, result: null, paused: false,
    ents: [], projs: [], bolts: [], zones: [], fx: [], texts: [],
    players: seats.map((s, i) => makePlayer(i, mode === 'triple' ? { ...s, deck: [] } : s)), crowns: { blue: 0, red: 0 },
    twist: null, lastTwist: null, twistT: 25, metT: 0, rainT: 0, shake: 0, draft: null, draftRounds: [],
    sandbox, marks: mode === 'chaos' && !sandbox ? [{ at: 120, boost: 1, label: 'MID-BATTLE PICK' }, { at: 60, boost: 2, label: 'FINAL MINUTE PICK' }] : [] };
  for (const t of ['blue', 'red']) S.ents.push(makeTower(t, true, 9, 29.4), makeTower(t, false, 3.5, 26.2), makeTower(t, false, 14.5, 26.2));
  if (mode === 'chaos' && !sandbox) {
    S.draftRounds = [{ boost: 0, label: 'PRE-BATTLE PICK 1 OF 2' }, { boost: 1, label: 'PRE-BATTLE PICK 2 OF 2' }];
    nextDraftRound();
  } else if (mode === 'triple') {
    S.draftRounds = Array.from({ length: 8 }, (_, i) => ({ cards: true, label: `CARD ${i + 1} OF 8` }));
    nextDraftRound();
  }
}
const princess = (team, left) => S.ents.find(e => e.kind === 'tower' && !e.king && e.team === team && (e.x < 9) === left);
const kingOf = team => S.ents.find(e => e.kind === 'tower' && e.king && e.team === team);
const teamPlayers = team => S.players.filter(p => p.team === team);

// ---------- Modifier drafting ----------
const rank = r => r ? RARITY[r].rank : 0;
function rollRarity(boost) {
  const w = DRAFT_WEIGHTS[boost], r = Math.random();
  return r < w[0] ? 'common' : r < w[0] + w[1] ? 'rare' : 'epic';
}
function makeOffers(p, boost, n = 3) {
  const offers = [];
  for (const k of shuffle(p.deck)) {
    if (offers.length >= n) break;
    const cur = rank(p.mods[k]);
    if (cur >= 3) continue;
    let r = rollRarity(boost);
    if (rank(r) <= cur) r = RARITIES[cur]; // a card can only be upgraded
    offers.push({ k, r });
  }
  return offers;
}
// Triple draft: three cards to choose from, never one you already have.
// Decks stay playable: one champion and three spells at most, and something that can hit flyers.
function makeCardOffers(p) {
  const has = f => p.deck.filter(k => f(CARDS[k])).length, antiAir = c => c.type !== 'spell' && c.hitsAir;
  const ok = Object.keys(CARDS).filter(k => !p.deck.includes(k)
    && !(CARDS[k].champion && has(c => c.champion)) && !(CARDS[k].type === 'spell' && has(c => c.type === 'spell') >= 3)
    && !(p.deck.length >= 6 && !has(antiAir) && !antiAir(CARDS[k])));
  return shuffle(ok).slice(0, 3).map(k => ({ k, card: 1 }));
}
function aiDraft(p, boost) {
  const best = makeOffers(p, boost).sort((a, b) => rank(b.r) - rank(a.r))[0];
  if (best) p.mods[best.k] = best.r;
}
function nextDraftRound() {
  const r = S.draftRounds.shift();
  if (!r) {
    S.draft = null; S.paused = false;
    if (S.mode === 'triple') {
      for (const p of S.players) { const d = shuffle(p.deck); p.hand = d.slice(0, 4); p.queue = d.slice(4); }
      Hooks.dealt();
    }
    return;
  }
  S.paused = true; S.draft = { label: r.label, pending: {} };
  for (const p of S.players) {
    if (p.ai) { if (r.cards) p.deck.push(makeCardOffers(p)[0].k); else aiDraft(p, r.boost); }
    else S.draft.pending[p.pid] = r.cards ? makeCardOffers(p) : makeOffers(p, r.boost);
  }
  if (!Object.keys(S.draft.pending).length) return nextDraftRound();
  Hooks.draft(S.draft);
}
function chooseDraft(pid, i) {
  if (!S.draft || !S.draft.pending[pid]) return null;
  const o = S.draft.pending[pid][i]; if (!o) return null;
  if (o.card) P(pid).deck.push(o.k); else P(pid).mods[o.k] = o.r;
  delete S.draft.pending[pid];
  if (!Object.keys(S.draft.pending).length) nextDraftRound();
  return o;
}
function autoDraft(pid) { // for players who disconnect mid-draft
  const offers = S.draft && S.draft.pending[pid]; if (!offers) return;
  let bi = 0; offers.forEach((o, i) => { if (rank(o.r) > rank(offers[bi].r)) bi = i; });
  chooseDraft(pid, bi);
}

// ---------- Deploying ----------
function canDeploy(team, x, y, key) {
  const c = CARDS[key];
  if (c.type === 'spell') return x >= 0 && x <= W && y >= 0 && y <= H;
  if (x < 0.5 || x > W - 0.5 || y < 0.5 || y > H - 0.5) return false;
  if (c.anywhere) {
    if (y > RT - 0.3 && y < RB + 0.3) return false;
    return !S.ents.some(e => e.alive && e.kind !== 'troop' && dist(e, { x, y }) < e.r + 0.4);
  }
  const left = x < 9;
  const home = team === 'blue' ? y >= RB + 0.5 : y <= RT - 0.5;
  const pocket = team === 'blue' ? (!princess('red', left).alive && y >= 10 && y <= RT - 0.2)
                                 : (!princess('blue', left).alive && y <= 22 && y >= RB + 0.2);
  if (c.type === 'building') {
    if (!home) return false;
    const sz = c.size || 0.9;
    for (const e of S.ents) if (e.alive && e.kind !== 'troop' && dist(e, { x, y }) < e.r + sz + 0.05) return false;
    return true;
  }
  return home || pocket;
}
const canPlay = (pid, key) => !(CARDS[key].champion && P(pid).champ && P(pid).champ.alive);
function statsFor(pid, key, noMod) {
  const st = structuredClone(CARDS[key] || EXTRA[key]);
  st.key = key; st.mod = null;
  const r = noMod || pid < 0 ? null : P(pid).mods[key];
  if (r && MODS[key]) { st.mod = r; MODS[key][r].fx(st); }
  return st;
}
function play(pid, idx, x, y) {
  const p = P(pid), key = p.hand[idx];
  if (!key || S.over || S.paused) return false;
  const cost = costOf(key);
  if (p.energy < cost || !canPlay(pid, key) || !canDeploy(p.team, x, y, key)) return false;
  p.energy -= cost;
  p.hand[idx] = p.queue.shift(); p.queue.push(key);
  const st = statsFor(pid, key);
  if (st.type === 'spell') castSpell(pid, st, x, y);
  else {
    const out = spawnFrom(pid, st, x, y, 1);
    if (st.champion) p.champ = out[0];
    else if (twist('mirror')) spawnFrom(pid, statsFor(pid, key), W - x, y, 1);
  }
  S.texts.push({ x, y: y - 0.8, txt: '-' + cost, col: '#e58bff', t: 1, dur: 1 });
  Hooks.sfx('deploy');
  return true;
}
function makeUnit(pid, st, x, y, deploy) {
  const isB = st.type === 'building', team = P(pid).team;
  return ent({ kind: isB ? 'building' : 'troop', team, owner: pid, key: st.key, name: st.name, icon: st.icon, mod: st.mod,
    x, y, r: st.size || 0.4, hp: st.hp, maxhp: st.hp, shield: st.shield || 0, maxShield: st.shield || 0,
    dmg: st.dmg || 0, hs: st.hs || 1, range: st.range || 0, speed: isB ? 0 : st.speed, sight: 5.5,
    air: !!st.air, hitsAir: !!st.hitsAir, bldgOnly: !!st.bldg, heavy: !!st.heavy, proj: !!st.proj, projSpd: st.lob ? 7 : 10, lob: !!st.lob,
    splash: st.splash || 0, cleave: st.cleave || 0, cleaveSelf: !!st.cleaveSelf, chain: st.chain || 0, multishot: st.multishot || 1, pierce: !!st.pierce,
    kamikaze: !!st.kamikaze, dash: st.dash || null, dashMul: st.dashMul || 1, dashCd: 0, charge: !!st.charge, charging: false, run: 0,
    stealth: !!st.stealth, storm: !!st.storm, stormT: 3, thorns: st.thorns || 0, slowOnHit: st.slowOnHit || 0,
    stunOnHit: st.stunOnHit || 0, burnOnHit: st.burnOnHit || null, towerEnergy: st.towerEnergy || 0,
    deathDmg: st.deathDmg || null, deathSpawn: st.deathSpawn || null, deathZone: st.deathZone || null,
    lifeMax: st.life || 0, spawn: st.spawn ? Object.assign({}, st.spawn, { t: st.spawn.first ?? st.spawn.every }) : null,
    heal: st.heal ? Object.assign({}, st.heal, { t: 0.5 }) : null, beam: !!st.beam, ramp: !!st.ramp, rampFast: !!st.rampFast, rampT: 0, rampTgt: null,
    tunnelSpeed: st.tunnelSpeed || 3, ambush: st.ambush || 0, crew: st.crew || 0, burnShot: st.burnShot || null,
    bombEvery: st.bombEvery || 0, bombT: st.bombEvery || 0, rageAura: st.rageAura || null, auraT: 0,
    replicate: st.replicate || 0, gen: st.gen || 0,
    champion: !!st.champion, whirlDur: st.whirlDur || 0, whirlT: 0, galeStep: !!st.galeStep, aegis: st.aegis || 0, nova: st.nova || 0,
    boom: !!st.boom, bloodlust: !!st.bloodlust, execute: !!st.execute,
    leapSlam: st.leapSlam ? Object.assign({}, st.leapSlam) : null, deploySlam: st.deploySlam || null, aftershock: !!st.aftershock, slamStun: st.slamStun || 0, leapCd: 0, leapPrep: 0, leapTgt: null,
    deploy, mass: (st.size || 0.4) ** 2 * (st.heavy ? 3 : 1), cd: (st.hs || 1) * 0.4 });
}
function spawnFrom(pid, st, x, y, deploy = 1) {
  st = Object.assign({}, st);
  if (st.leap) { st.kamikaze = true; st.splash = 1.1; st.dmg *= 2.2; st.dash = { min: 0.8, max: 4 }; st.dashMul = 1; st.boom = true; }
  const team = P(pid).team;
  if (st.type === 'troop' && twist('giant')) { st.size *= 1.5; st.hp *= 1.9; st.dmg *= 1.35; if (st.shield) st.shield *= 1.9; }
  if (st.type === 'troop' && twist('tiny') && !st.champion) { st.size *= 0.65; st.hp *= 0.5; st.dmg *= 0.6; st.count = (st.count || 1) * 2; if (st.shield) st.shield *= 0.5; }
  if (st.anywhere && deploy >= 1) { // tunnel out from the King tower
    const k = kingOf(team);
    const e = makeUnit(pid, st, k.x, k.y + fwd(team) * 2, 0);
    e.under = true; e.tunnelTo = { x, y };
    S.ents.push(e); Hooks.sfx('dig');
    return [e];
  }
  const n = st.count || 1, out = [];
  for (let i = 0; i < n; i++) {
    let ox = 0, oy = 0;
    if (n > 1) { const a = i / n * Math.PI * 2 + Math.PI / 2; const rr = 0.3 + st.size * 0.9; ox = Math.cos(a) * rr; oy = Math.sin(a) * rr; }
    const e = makeUnit(pid, st, clamp(x + ox, 0.4, W - 0.4), clamp(y + oy, 0.4, H - 0.4), deploy);
    S.ents.push(e); out.push(e);
  }
  ring(x, y, 1.2, team === 'blue' ? '#6ea0ff' : '#ff6b6e', 0.4);
  return out;
}
function surface(u) {
  u.under = false; u.deploy = 0.5;
  ring(u.x, u.y, 1.4, '#c9a27a', 0.5); S.shake = Math.max(S.shake, 0.12); Hooks.sfx('boom');
  if (u.ambush) aoe({ team: u.team, x: u.x, y: u.y, r: 2.2, dmg: 0, stun: u.ambush, air: true });
  if (u.crew) spawnFrom(u.owner, Object.assign(statsFor(u.owner, 'imps', true), { count: u.crew }), u.x, u.y, 0.4);
}

// ---------- Spells ----------
function pushBolt(b) { b.id = nid(); S.bolts.push(b); return b; }
function pushZone(z) { z.id = nid(); S.zones.push(z); return z; }
function castSpell(pid, st, x, y) {
  const team = P(pid).team, k = kingOf(team), base = { team, pid, sx: k.x, sy: k.y };
  switch (st.key) {
    case 'firebolt': {
      const shots = st.cluster ? [[0, 0, 0], [1.5, 0.9, 0.22], [-1.5, 0.9, 0.44]] : [[0, 0, 0]];
      for (const [ox, oy, dl] of shots) {
        const bx = clamp(x + ox, 0, W), by = y + oy * fwd(team), r = st.cluster ? 2 : st.radius;
        pushBolt(Object.assign({}, base, { kind: 'fall', x: bx, y: by, t: 0.75 + dl, dur: 0.75 + dl,
          a: { team, x: bx, y: by, r, dmg: st.cluster ? st.dmg * 0.6 : st.dmg, towerMul: st.towerMul, kb: st.kb, air: true },
          zone: st.burnZone ? { r, dps: st.burnZone.dps, t: st.burnZone.t, air: false, col: '#ff6a00' } : null }));
      }
      break;
    }
    case 'thunder':
      ring(x, y, st.radius, '#fff6a0', 0.45);
      {
        const storm = { x, y, r: st.radius, dmg: st.dmg, towerMul: st.towerMul, stun: st.stun || 0, chain: !!st.chain, hit: new Set() };
        for (let i = 0; i < (st.strikes || 3); i++) pushBolt(Object.assign({}, base, { kind: 'none', x, y, t: 0.35 + i * 0.28, dur: 0.35 + i * 0.28, zap: storm }));
      }
      Hooks.sfx('zap');
      break;
    case 'hellfire':
      ring(x, y, st.radius, '#ff5a1f', 0.6);
      pushBolt(Object.assign({}, base, { kind: 'none', x, y, t: 0.6, dur: 0.6,
        hell: { r: st.radius, pool: st.pool, towerMul: st.towerMul, overflow: !!st.overflow, burn: st.burnZone || null } }));
      break;
    case 'frost':
      pushBolt(Object.assign({}, base, { kind: 'pulse', col: '#aef4ff', x, y, t: 0.15, dur: 0.15,
        a: { team, x, y, r: st.radius, dmg: st.dmg, towerMul: st.towerMul, freeze: st.freeze, brittle: !!st.brittle, air: true } }));
      Hooks.sfx('freeze');
      break;
    case 'gale':
      if (st.cyclone) pushZone({ team, x, y, r: 1.7, vx: 0, vy: fwd(team) * 7, t: 9 / 7, hitDmg: st.dmg, towerMul: st.towerMul, kb: 1.4, hit: new Set(), air: false, icon: '🌪️' });
      else pushBolt(Object.assign({}, base, { kind: 'pulse', col: '#e8fbff', x, y, t: 0.12, dur: 0.12,
        a: { team, x, y, r: st.radius, dmg: st.dmg, towerMul: st.towerMul, air: false,
             kb: st.pull ? 0 : st.kb, kbDir: st.pull ? null : { x: 0, y: fwd(team) }, pull: !!st.pull, stun: st.pull ? 1 : 0 } }));
      break;
    case 'undertow':
      pushBolt(Object.assign({}, base, { kind: 'pulse', col: '#4fb3ff', x, y, t: 0.15, dur: 0.15,
        a: { team, x, y, r: st.radius, dmg: st.dmg, towerMul: st.towerMul, air: st.hitAirToo ? undefined : false,
             kb: st.pull, kbDir: { x: 0, y: -fwd(team) }, stun: st.stun || 0 } }));
      Hooks.sfx('freeze');
      break;
    case 'volley':
      for (let w = 0; w < st.waves; w++)
        pushBolt(Object.assign({}, base, { kind: 'rain', x, y, r: st.radius, t: 0.45 + w * 0.3, dur: 0.45 + w * 0.3,
          a: { team, x, y, r: st.radius, dmg: st.dmg, towerMul: st.towerMul, air: true, slow: st.slow || 0 } }));
      if (st.thornZone) pushBolt(Object.assign({}, base, { kind: 'none', x, y, t: 0.5, dur: 0.5,
        zone: { r: st.radius, dps: st.thornZone.dps, t: st.thornZone.t, slow: true, air: false, col: '#5fbf3a' } }));
      break;
    case 'rally':
      pushBolt(Object.assign({}, base, { kind: 'rally', x, y, t: 0.1, dur: 0.1, rally: { r: st.radius, dur: st.rallyDur, dmg: st.rallyDmg, spawn: st.rallySpawn || 0 } }));
      break;
    case 'impot':
      pushBolt(Object.assign({}, base, { kind: 'pot', x, y, t: 1.1, dur: 1.1,
        pot: { n: st.potN || 3, stun: !!st.potStun, hive: !!st.potHive, r: st.radius } }));
      Hooks.sfx('shoot');
      break;
    case 'muster': {
      const n = st.summon.n;
      for (let i = 0; i < n; i++) {
        const a = rand(0, Math.PI * 2), rr = Math.sqrt(Math.random()) * st.radius;
        pushBolt(Object.assign({}, base, { kind: 'summon', x: clamp(x + Math.cos(a) * rr, 0.6, W - 0.6), y: clamp(y + Math.sin(a) * rr, 0.6, H - 0.6),
          t: 0.4 + i * st.summon.gap, dur: 0.4 + i * st.summon.gap, summon: { key: st.summon.key, hp: st.summonHp || 1 } }));
      }
      if (st.banner) pushBolt(Object.assign({}, base, { kind: 'summon', x, y, t: 0.3, dur: 0.3, summon: { key: 'banner', hp: 1 } }));
      break;
    }
  }
}

// ---------- Champion abilities ----------
function useAbility(pid) {
  const p = P(pid), c = p.champ;
  if (!c || !c.alive || c.deploy > 0 || c.under || p.abilityCd > 0 || S.over || S.paused) return false;
  const ab = CARDS[c.key].ability;
  if (p.energy < ab.cost) return false;
  p.energy -= ab.cost; p.abilityCd = ab.cd;
  if (c.key === 'skyblade') { c.whirl = c.whirlDur; c.whirlT = 0; }
  else if (c.key === 'hexwarden') {
    for (const e of S.ents) if (e.alive && e.team === c.team && e.kind === 'troop' && dist(e, c) <= 4 + e.r) {
      e.shield += c.aegis; e.maxShield = Math.max(e.maxShield, e.shield);
    }
    ring(c.x, c.y, 4, '#d7b8ff', 0.6);
    if (c.nova) { aoe({ team: c.team, x: c.x, y: c.y, r: 4, dmg: 0, stun: c.nova, air: true }); ring(c.x, c.y, 4, '#b06bff', 0.5); }
  }
  S.texts.push({ x: c.x, y: c.y - 1, txt: ab.name + '!', col: '#ffe27a', t: 1.2, dur: 1.2 });
  Hooks.sfx('rally');
  return true;
}

// ---------- Possession: a player drives one of their own troops ----------
const entById = id => S.ents.find(x => x.id === id);
function possess(pid, id) {
  const p = P(pid); if (!p) return false;
  unpossess(pid);
  const e = entById(id);
  if (!e || !e.alive || (e.owner !== pid && !S.sandbox) || e.kind !== 'troop' || e.under) return false;
  e.possess = { mx: 0, my: 0, hold: false, wasHold: false, armed: false, charge: 0, ax: e.x, ay: e.y + fwd(e.team) * 2, beamT: 0 }; p.possessId = id;
  e.cd = 0;   // ready to strike the moment you take control
  return true;
}
function unpossess(pid) {
  const p = P(pid); if (!p || !p.possessId) return;
  const e = entById(p.possessId); if (e) e.possess = null;
  p.possessId = 0;
}
function steer(pid, mx, my, hold, ax, ay) {
  const p = P(pid); if (!p || !p.possessId) return;
  const e = entById(p.possessId);
  if (!e || !e.alive || !e.possess) { p.possessId = 0; return; }
  const L = Math.hypot(mx, my);
  e.possess.mx = L > 1 ? mx / L : mx; e.possess.my = L > 1 ? my / L : my;
  e.possess.hold = !!hold;
  if (isFinite(ax) && isFinite(ay)) { e.possess.ax = clamp(ax, 0, W); e.possess.ay = clamp(ay, 0, H); }
}
// Possessed troops go where they're steered and fight whatever is in reach while standing still.
const chargeTime = u => clamp(u.hs * 0.9, 0.45, 1.2);
function possessedAct(u, dt, mul) {
  const m = u.possess;
  if (m.ax === undefined) { m.ax = u.x; m.ay = u.y + fwd(u.team) * 2; m.charge = 0; }
  const mv = Math.hypot(m.mx, m.my);
  u.target = null;
  if (u.cd > 0) u.cd -= dt * mul;
  if (u.whirl > 0) {
    u.whirl -= dt; u.whirlT -= dt;
    if (u.whirlT <= 0) { u.whirlT = 0.33; aoe({ team: u.team, x: u.x, y: u.y, r: 1.8, dmg: u.dmg * 0.55, src: u, air: true, pullK: u.galeStep ? 0.25 : 0 }); ring(u.x, u.y, 1.8, '#bfe6ff', 0.25); Hooks.sfx('hit'); }
  }
  if (u.dashing) return dashStep(u, dt);
  const canAttack = u.dmg > 0 && u.whirl <= 0;
  // ---- charging: hold to wind up (only once the last swing has recovered)
  if (m.hold && canAttack && u.cd <= 0) {
    m.armed = true;                       // even a quick tap will strike on release
    if (u.beam) beamTick(u, m, dt, mul);
    else m.charge = Math.min(1, m.charge + dt * mul / chargeTime(u));
  }
  if (!m.hold && m.wasHold) {
    if (!u.beam && m.armed && canAttack) releaseAttack(u, m);
    m.armed = false; m.charge = 0; u.rampT = 0;
  }
  if (!m.hold) m.charge = 0;
  m.wasHold = m.hold;
  u.windup = u.beam ? (m.hold ? Math.min(1, u.rampT / 4) : 0) : m.charge;
  // ---- movement (slower while winding up)
  if (mv > 0.12) {
    const sp = u.speed * mul * dt * (u.whirl > 0 && u.galeStep ? 1.5 : 1) * (m.hold ? 0.5 : 1);
    u.x += m.mx * sp; u.y += m.my * sp; u.run = 0;
  }
}
// ---------- Armored Bastion: leap + ground slam ----------
function startLeap(u, tg) {
  if (!tg) return;
  // land just in front of the target (or on the spot, for a point aim)
  const dx = tg.x - u.x, dy = tg.y - u.y, L = Math.hypot(dx, dy) || 1, back = tg.r ? (u.r + tg.r) * 0.55 : 0;
  u.dashing = { fx: u.x, fy: u.y, tx: clamp(tg.x - dx / L * back, 0.5, W - 0.5), ty: clamp(tg.y - dy / L * back, 0.5, H - 0.5), t: 0, tgt: tg, leap: true, dur: 0.85 };
  u.stealth = false; Hooks.sfx('dash');
}
function slam(u, x, y, r, dmg) {
  aoe({ team: u.team, x, y, r, dmg: dmg * (u.rageT > 0 ? u.rageDmg : 1), src: u, air: false, towerMul: 0.5, kb: 0.9, stun: u.slamStun || 0 });
  S.fx.push({ id: nid(), slam: true, x, y, r, color: '#efe2c4', t: 0.75, dur: 0.75 });
  S.shake = Math.max(S.shake, 0.4); Hooks.sfx('boom');
  if (u.aftershock) pushBolt({ team: u.team, kind: 'none', x, y, t: 0.5, dur: 0.5, slamFx: r * 1.3,
    a: { team: u.team, x, y, r: r * 1.3, dmg: dmg * 0.4, towerMul: 0.5, air: false, kb: 0.5 } });
}

// The Crucible's beam burns whatever is first along your aim while you hold, heating up over time.
function beamTick(u, m, dt, mul) {
  let dx = m.ax - u.x, dy = m.ay - u.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  const t = firstAlong(u, dx, dy, u.range + u.r + 0.3);
  if (t !== m.beamTgt) { m.beamTgt = t; u.rampT = 0; }
  if (t) u.rampT += dt * mul;
  m.beamT -= dt * mul;
  if (m.beamT > 0) return;
  m.beamT = u.hs;
  const amt = u.dmg * (u.rageT > 0 ? u.rageDmg : 1) * (u.ramp ? rampMul(u) : 1);
  const ex = t ? t.x : u.x + dx * (u.range + u.r), ey = t ? t.y : u.y + dy * (u.range + u.r);
  if (t) applyHit(u, t, amt);
  const lvl = u.ramp ? rampMul(u) : 1;
  line(u.x, u.y, ex, ey, lvl >= 5 ? '#ffffff' : lvl >= 2.5 ? '#ff5a1f' : '#ffb347', 0.14, 2 + lvl * 0.6);
  u.atk = 0.12;
}
function firstAlong(u, dx, dy, len) {
  let best = null, bd = Infinity;
  for (const e of S.ents) {
    if (!e.alive || e.team === u.team || e.under || (e.air && !u.hitsAir)) continue;
    const px = e.x - u.x, py = e.y - u.y, along = px * dx + py * dy;
    if (along < 0 || along > len + e.r) continue;
    if (Math.abs(px * dy - py * dx) <= e.r + 0.3 && along < bd) { bd = along; best = e; }
  }
  return best;
}
// Let go of the button: damage scales from 60% (tap) to 200% (full charge).
function releaseAttack(u, m) {
  const k = m.charge, mult = 0.6 + 1.4 * k;
  let dx = m.ax - u.x, dy = m.ay - u.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  const amt = u.dmg * mult * (u.rageT > 0 ? u.rageDmg : 1);
  u.atk = 0.18; u.stealth = false; u.cd = u.hs * 0.35; u.face = Math.atan2(dx, dy);
  if (k >= 0.99) S.texts.push({ x: u.x, y: u.y - 1, txt: 'MAX!', col: '#ffe066', t: 0.8, dur: 0.8 });
  if (u.kamikaze) { // fling yourself at the aim point and burst
    const reach = Math.min(L, u.range + 3 + k * 2);
    const tx = u.x + dx * reach, ty = u.y + dy * reach;
    line(u.x, u.y, tx, ty, '#ffb347', 0.25, 4);
    aoe({ team: u.team, x: tx, y: ty, r: u.splash * (1 + k * 0.5), dmg: amt, src: u, air: true });
    ring(tx, ty, u.splash * (1 + k * 0.5), '#ff9a3c', 0.45);
    if (u.deathZone) pushZone({ team: u.team, x: tx, y: ty, r: u.deathZone.r, dps: u.deathZone.dps, t: u.deathZone.t, air: false, col: '#ff6a00' });
    u.alive = false; Hooks.sfx('boom'); return;
  }
  if (u.leapSlam && k > 0.6 && !u.air) { // big charge: leap to where you're aiming
    const reach = Math.min(Math.max(L, 1.5), u.leapSlam.max);
    startLeap(u, { x: u.x + dx * reach, y: u.y + dy * reach, r: 0, alive: true });
    return;
  }
  if (u.air && u.bldgOnly) { // bombers drop their payload straight down
    pushBolt({ team: u.team, kind: 'drop', x: u.x, y: u.y, t: 0.4, dur: 0.4, a: { team: u.team, x: u.x, y: u.y, r: 1.3 + k * 0.7, dmg: amt * 0.8, towerMul: 1, air: false } });
    Hooks.sfx('shoot'); return;
  }
  if (u.proj) { // aimed shots fly where you point; charged shots fly farther
    const maxR = u.range + u.r + 1.5 * k;
    const flight = (u.splash || u.lob) ? clamp(L, 1, maxR) : maxR;
    const n = u.multishot || 1;
    for (let i = 0; i < n; i++) {
      const a = (i - (n - 1) / 2) * 0.16, c = Math.cos(a), sn = Math.sin(a);
      const vx = dx * c - dy * sn, vy = dx * sn + dy * c;
      S.projs.push({ id: nid(), free: true, x: u.x, y: u.y, vx, vy, flight, gone: 0, spd: u.projSpd * 1.25, tx: u.x + vx * flight, ty: u.y + vy * flight,
        dmg: amt, src: u, team: u.team, splash: u.splash ? u.splash * (1 + 0.3 * k) : 0, chain: u.chain, pierce: u.pierce, hit: new Set(),
        lob: u.lob, burnShot: u.burnShot, color: projColor(u), size: (u.splash ? 0.2 : 0.12) * (1 + k * 0.6), tgt: { air: false, alive: true }, air: u.hitsAir });
    }
    Hooks.sfx('shoot'); return;
  }
  // melee: a sweeping arc in front, wider for cleave troops; a full charge lunges forward
  const reach = u.range + u.r + 0.5 + k * 0.8, spread = (u.cleave ? 1.6 : 0.85) + k * 0.25;
  if (k > 0.6 && !u.air) { u.x += dx * 0.7 * k; u.y += dy * 0.7 * k; }
  const face = Math.atan2(dy, dx);
  for (const e of S.ents) {
    if (!e.alive || e.team === u.team || e.under || (e.air && !u.hitsAir)) continue;
    const ex = e.x - u.x, ey = e.y - u.y, d = Math.hypot(ex, ey) - e.r;
    if (d > reach) continue;
    let da = Math.atan2(ey, ex) - face; da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) > spread && d > 0.2) continue;
    applyHit(u, e, amt);
    if (k > 0.5 && e.kind === 'troop') knock(e, ex, ey, 0.4 + 0.9 * (k - 0.5));
  }
  S.fx.push({ id: nid(), arc: true, x: u.x, y: u.y, r: reach, ang: face, spread, color: k >= 0.99 ? '#ffe066' : '#ffffff', t: 0.22, dur: 0.22 });
  if (k > 0.8) S.shake = Math.max(S.shake, 0.1);
  Hooks.sfx('hit');
}

// ---------- Testing sandbox ----------
function sandboxOk(key, x, y) {
  const c = CARDS[key];
  if (x < 0.3 || x > W - 0.3 || y < 0.3 || y > H - 0.3) return false;
  if (c.type === 'spell' || c.air) return true;
  if (y > RT - 0.2 && y < RB + 0.2 && Math.abs(x - nearestBridge(x)) > 0.9) return false;
  return !S.ents.some(e => e.alive && e.kind === 'tower' && dist(e, { x, y }) < e.r);
}
function sandboxSpawn(team, key, x, y, tier) {
  const p = teamPlayers(team)[0]; if (!p || !sandboxOk(key, x, y)) return false;
  const old = p.mods[key];
  if (tier) p.mods[key] = tier; else delete p.mods[key];
  const st = statsFor(p.pid, key);
  if (old) p.mods[key] = old; else delete p.mods[key];
  if (st.type === 'spell') castSpell(p.pid, st, x, y);
  else spawnFrom(p.pid, st, x, y, 1);
  Hooks.sfx('deploy');
  return true;
}
function sandboxClear() {
  S.ents = S.ents.filter(e => e.kind === 'tower'); S.projs = []; S.bolts = []; S.zones = [];
  for (const p of S.players) { p.possessId = 0; p.champ = null; }
}
function sandboxResetTowers() {
  for (const e of S.ents) if (e.kind === 'tower') { e.alive = true; e.hp = e.maxhp; e.active = !e.king; e.frozen = 0; e.stunT = 0; e.burn = null; }
  S.crowns = { blue: 0, red: 0 };
}

// ---------- Combat ----------
function canTarget(u, t) {
  return t.alive && t.team !== u.team && (!t.air || u.hitsAir) && !t.stealth && !t.under && !(u.bldgOnly && t.kind === 'troop');
}
function damage(e, amt) {
  if (!e.alive || amt <= 0 || e.dashing || e.under) return;
  if (e.brittle && e.frozen > 0) amt *= 1.6;
  if (e.shield > 0) {
    const s = Math.min(e.shield, amt); e.shield -= s; amt -= s;
    if (e.shield <= 0) { ring(e.x, e.y, e.r + 0.3, '#dfe6f2', 0.3); Hooks.sfx('break'); }
  }
  e.hp -= amt;
  if (amt > 3) e.flash = 0.1;
  if (e.kind === 'tower' && e.king && !e.active) e.active = true;
  if (e.hp <= 0) kill(e);
}
function applyHit(src, t, amt) {
  if (!t.alive) return;
  if (src && src.execute && t.kind !== 'tower' && t.hp / t.maxhp < 0.3) { amt *= 3; S.texts.push({ x: t.x, y: t.y - 0.8, txt: 'EXECUTE!', col: '#ff5d73', t: 0.8, dur: 0.8 }); }
  damage(t, amt);
  if (!src) return;
  if (src.bloodlust && !t.alive && src.alive) {
    src.hp = Math.min(src.maxhp, src.hp + src.maxhp * 0.25); src.rageT = Math.max(src.rageT, 4);
    ring(src.x, src.y, 1.2, '#ff3b5c', 0.4); S.texts.push({ x: src.x, y: src.y - 1, txt: '+HP', col: '#7dff9a', t: 0.8, dur: 0.8 });
  }
  if (src.slowOnHit) t.slowT = Math.max(t.slowT, src.slowOnHit);
  if (src.stunOnHit) stun(t, src.stunOnHit);
  if (src.burnOnHit) t.burn = { dps: src.burnOnHit.dps, t: src.burnOnHit.t };
  if (src.towerEnergy && t.kind === 'tower' && src.owner >= 0) { const p = P(src.owner); p.energy = Math.min(10, p.energy + src.towerEnergy); }
  if (t.thorns && src.alive && src.kind === 'troop' && src.range < 2) damage(src, amt * t.thorns);
  if (src.replicate && src.alive && src.gen < 2 && Math.random() < src.replicate) {
    const mine = S.ents.reduce((n, e) => n + (e.alive && e.owner === src.owner && e.key === src.key ? 1 : 0), 0);
    if (mine < 24) {
      const st = Object.assign(statsFor(src.owner, src.key, true), { count: 1, hp: src.maxhp, replicate: src.replicate, gen: src.gen + 1, mod: src.mod });
      spawnFrom(src.owner, st, src.x + rand(-0.4, 0.4), src.y + rand(-0.4, 0.4), 0.15);
      S.texts.push({ x: src.x, y: src.y - 0.6, txt: '+1', col: '#ffd34d', t: 0.7, dur: 0.7 });
    }
  }
}
// Thunderstrike: each strike picks the toughest enemy in the area it hasn't hit yet
function stormStrike(s, team) {
  const cands = S.ents.filter(e => e.alive && !e.under && e.team !== team && Math.hypot(e.x - s.x, e.y - s.y) <= s.r + e.r * 0.6);
  const fresh = cands.filter(e => !s.hit.has(e.id)), pool = fresh.length ? fresh : cands;
  const t = pool.sort((a, b) => b.hp - a.hp)[0];
  let tx, ty;
  if (t) {
    s.hit.add(t.id); tx = t.x; ty = t.y;
    damage(t, t.kind === 'tower' ? s.dmg * s.towerMul : s.dmg);
    if (t.alive && s.stun) stun(t, s.stun);
    if (s.chain) {
      let c = null, best = 2.6;
      for (const e of S.ents) if (e.alive && e !== t && !e.under && e.team !== team) { const d = Math.hypot(e.x - t.x, e.y - t.y); if (d < best) { best = d; c = e; } }
      if (c) { damage(c, (c.kind === 'tower' ? s.towerMul : 1) * s.dmg * 0.5); S.fx.push({ id: nid(), line: true, x: tx, y: ty, x2: c.x, y2: c.y, color: '#fff6a0', t: 0.25, dur: 0.25 }); S.fx.push({ id: nid(), fxk: 'zap', small: true, x: c.x, y: c.y, r: 0.4, color: '#fff6a0', t: 0.3, dur: 0.3 }); }
    }
  } else { const a = rand(0, Math.PI * 2), rr = Math.sqrt(Math.random()) * s.r; tx = clamp(s.x + Math.cos(a) * rr, 0, W); ty = clamp(s.y + Math.sin(a) * rr, 0, H); }
  S.fx.push({ id: nid(), fxk: 'zap', x: tx, y: ty, r: 0.7, color: '#fff6a0', t: 0.45, dur: 0.45 });
  S.shake = Math.max(S.shake, 0.14); Hooks.sfx('zap');
}
// Hellfire: a fixed pool of damage shared evenly between every enemy in the area
function hellfire(b) {
  const h = b.hell;
  let left = S.ents.filter(e => e.alive && !e.under && e.team !== b.team && Math.hypot(e.x - b.x, e.y - b.y) <= h.r + e.r * 0.6);
  let pool = h.pool, first = true;
  for (let pass = 0; pass < 5 && left.length && pool > 1; pass++) {
    const share = pool / left.length; pool = 0;
    left.forEach((e, idx) => {
      const mul = e.kind === 'tower' ? h.towerMul : 1, before = e.hp;
      damage(e, share * mul);
      if (h.overflow && !e.alive) pool += Math.max(0, share - before / mul);
      if (first) S.fx.push({ id: nid(), fxk: 'fire', x: e.x, y: e.y, r: Math.max(0.45, e.r + 0.15), color: '#ff7a1f', t: 1.0, dur: 1.0 });
      S.texts.push({ x: e.x + ((idx % 3) - 1) * 0.35, y: e.y - 0.9 - pass * 0.4 - (idx % 2) * 0.45, txt: '-' + Math.round(share * mul), col: first ? '#ff9a3c' : '#ffd34d', t: 0.9, dur: 0.9 });
    });
    first = false; left = left.filter(e => e.alive);
    if (!h.overflow) break;
  }
  ring(b.x, b.y, h.r, '#ff5a1f', 0.5); ring(b.x, b.y, h.r * 0.6, '#ffd34d', 0.35);
  if (h.burn) pushZone({ team: b.team, x: b.x, y: b.y, r: h.r, dps: h.burn.dps, t: h.burn.t, air: false, col: '#ff6a00' });
  S.shake = Math.max(S.shake, 0.2); Hooks.sfx('boom');
}
function stun(e, d) { e.stunT = Math.max(e.stunT, d); e.cd = Math.max(e.cd, e.hs * 0.5); e.charging = false; e.run = 0; e.rampT = 0; }
function knock(e, dx, dy, amt) {
  if (e.kind !== 'troop' || !amt || e.whirl > 0 || e.under) return;
  if (e.heavy) amt *= 0.25;
  const L = Math.hypot(dx, dy) || 1, k = 9;   // distance travelled = v0 / k
  e.kbVx = (e.kbVx || 0) + dx / L * amt * k; e.kbVy = (e.kbVy || 0) + dy / L * amt * k;
  e.kbT = 0.38; e.kbH = Math.min(1, 0.35 + amt * 0.25);
  e.charging = false; e.run = 0; e.cd = Math.max(e.cd, e.hs * 0.3);
}
function aoe(o) {
  const hits = [];
  for (const e of S.ents) {
    if (!e.alive || e.under || (o.team !== null && e.team === o.team)) continue;
    if (e.air && o.air === false) continue;
    if (Math.hypot(e.x - o.x, e.y - o.y) > o.r + e.r * 0.6) continue;
    hits.push(e);
  }
  for (const e of hits) {
    if (o.freeze) { e.frozen = Math.max(e.frozen, o.freeze); if (o.brittle) e.brittle = true; }
    if (o.slow) e.slowT = Math.max(e.slowT, o.slow);
    if (o.stun) stun(e, o.stun);
    const amt = e.kind === 'tower' ? (o.dmg || 0) * (o.towerMul ?? 1) : (o.dmg || 0);
    if (amt > 0) o.src ? applyHit(o.src, e, amt) : damage(e, amt);
    if (e.alive && e.kind === 'troop') {
      if (o.kb) o.kbDir ? knock(e, o.kbDir.x, o.kbDir.y, o.kb) : knock(e, e.x - o.x, e.y - o.y, o.kb);
      if (o.pull && e.whirl <= 0) knock(e, o.x - e.x, o.y - e.y, Math.hypot(o.x - e.x, o.y - e.y) * 0.7 / (e.heavy ? 0.25 : 1));
      if (o.pullK && !e.heavy) { e.x += (o.x - e.x) * o.pullK; e.y += (o.y - e.y) * o.pullK; }
    }
  }
  return hits;
}
function kill(e) {
  if (!e.alive) return;
  e.alive = false; e.hp = 0;
  if (e.kind === 'tower') return towerDown(e);
  ring(e.x, e.y, e.r * 1.6, '#ffffffaa', 0.3);
  if (e.deathDmg) {
    aoe({ team: e.team, x: e.x, y: e.y, r: e.deathDmg.r, dmg: e.deathDmg.dmg, towerMul: 0.5, air: true });
    ring(e.x, e.y, e.deathDmg.r, '#ffb347', 0.45); Hooks.sfx('boom'); S.shake = Math.max(S.shake, 0.15);
  }
  if (e.deathSpawn) spawnFrom(e.owner, Object.assign(statsFor(e.owner, e.deathSpawn.key, true), { count: e.deathSpawn.n }), e.x, e.y, 0.3);
  if (e.deathZone && !e.kamikaze) pushZone({ team: e.team, x: e.x, y: e.y, r: e.deathZone.r, heal: e.deathZone.heal || 0, dps: e.deathZone.dps || 0, t: e.deathZone.t, air: false, col: e.deathZone.heal ? '#7dff9a' : '#ff6a00' });
}
function towerDown(t) {
  const win = other(t.team);
  S.crowns[win] = t.king ? 3 : Math.min(3, S.crowns[win] + 1);
  ring(t.x, t.y, 3.5, '#ffb347', 0.7); ring(t.x, t.y, 2, '#fff', 0.5);
  S.shake = 0.5; Hooks.sfx('tower');
  if (!t.king) kingOf(t.team).active = true;
  if ((t.king || S.overtime) && !S.sandbox) endBattle();
}
function endBattle() {
  if (S.over) return;
  S.over = true;
  const b = S.crowns.blue, r = S.crowns.red;
  let winner = b > r ? 'blue' : r > b ? 'red' : null, note = '';
  if (!winner) {
    const low = t => Math.min(...S.ents.filter(e => e.kind === 'tower' && e.team === t && e.alive).map(e => e.hp / e.maxhp));
    const lb = low('blue'), lr = low('red');
    if (Math.abs(lb - lr) > 0.005) { winner = lb > lr ? 'blue' : 'red'; note = 'Decided on tower health'; }
  }
  S.result = { winner, b, r, note };
  Hooks.end(S.result);
}

// ---------- Effects ----------
function ring(x, y, r, color, dur) { S.fx.push({ id: nid(), x, y, r, color, t: dur, dur }); }
function line(x, y, x2, y2, color, dur, w = 2) { S.fx.push({ id: nid(), line: true, x, y, x2, y2, color, t: dur, dur, w }); }

// ---------- Movement ----------
function moveTo(u, tx, ty, step) {
  let wx = tx, wy = ty;
  if (!u.air) {
    if (inRiver(u)) {
      wx = nearestBridge(u.x); wy = ty > 16 ? RB + 0.6 : RT - 0.6;
      if (sideOf(ty) === sideOf(u.y) && Math.abs(ty - u.y) < 2) { wx = tx; wy = ty; }
    } else if (sideOf(u.y) !== sideOf(ty)) {
      const b0 = Math.abs(u.x - BRIDGES[0]) + Math.abs(tx - BRIDGES[0]), b1 = Math.abs(u.x - BRIDGES[1]) + Math.abs(tx - BRIDGES[1]);
      const bx = b0 < b1 ? BRIDGES[0] : BRIDGES[1];
      if (Math.abs(u.x - bx) > 0.3) { wx = bx; wy = sideOf(u.y) > 0 ? RB + 0.3 : RT - 0.3; }
      else { wx = bx; wy = sideOf(u.y) > 0 ? RT - 0.6 : RB + 0.6; }
    }
  }
  const dx = wx - u.x, dy = wy - u.y, d = Math.hypot(dx, dy);
  if (d <= 0.001) return;
  let [ax, ay] = avoid(u, dx / d, dy / d, d);
  // stuck detection: if we barely moved last tick, commit to going around one side for a moment
  const px = u.x, py = u.y, s = Math.min(step, d);
  if (u.detourT > 0) { u.detourT -= step / Math.max(0.01, u.speed); ax += -dy / d * u.detour * 0.9; ay += dx / d * u.detour * 0.9; }
  const L = Math.hypot(ax, ay) || 1;
  u.x += ax / L * s; u.y += ay / L * s;
  u.lastWant = s;
}
// Look ahead along the path and sidestep anything solid in the way.
function avoid(u, dx, dy, dist) {
  let ax = dx, ay = dy;
  const look = Math.min(dist, 2.6 + u.r);
  for (const o of S.ents) {
    if (!o.alive || o === u || o === u.target || o.under || o.air !== u.air) continue;
    const ox = o.x - u.x, oy = o.y - u.y, along = ox * dx + oy * dy;
    if (along <= 0 || along > look + o.r) continue;
    const perp = ox * dy - oy * dx;               // >0: obstacle is to the right of our path
    const solid = o.kind !== 'troop';
    if (!solid && (o.team !== u.team || o.deploy > 0)) continue;   // enemies are fought, not avoided
    const clear = o.r + u.r + (solid ? 0.2 : 0.05);
    if (Math.abs(perp) >= clear) continue;
    const side = perp > 0 ? 1 : -1;               // steer to the open side
    const k = (clear - Math.abs(perp)) / clear * (solid ? 2.2 : 0.7) * (1 - along / (look + o.r + 0.01) * 0.5);
    ax += -dy * k * side; ay += dx * k * side;
  }
  return [ax, ay];
}
function findTarget(u) {
  const mobile = u.speed > 0;
  let best = null, bd = Infinity;
  if (!mobile) { // towers and buildings: only what's in range
    for (const e of S.ents) {
      if (!e.alive || !canTarget(u, e)) continue;
      const d = edge(u, e);
      if (d <= u.range && d < bd) { bd = d; best = e; }
    }
    return best;
  }
  if (!u.bldgOnly) {
    const sight = Math.max(u.sight, u.range + 1);
    for (const e of S.ents) {
      if (!e.alive || !canTarget(u, e)) continue;
      const d = edge(u, e);
      if (d <= sight && d < bd) { bd = d; best = e; }
    }
    if (best) return best;
  }
  for (const e of S.ents) {
    if (!e.alive || e.kind === 'troop' || !canTarget(u, e)) continue;
    let d = dist(u, e);
    if (e.king && princess(e.team, u.x < 9).alive) d += 8; // stay in lane until its tower falls
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
const speedMul = u => (u.slowT > 0 ? 0.65 : 1) * (u.rageT > 0 ? 1.35 : 1) * (twist('hyper') ? 1.6 : 1);

function act(u, dt) {
  if (u.under) { // tunneling
    const t = u.tunnelTo, dx = t.x - u.x, dy = t.y - u.y, d = Math.hypot(dx, dy), s = u.tunnelSpeed * dt;
    if (d <= s) { u.x = t.x; u.y = t.y; surface(u); } else { u.x += dx / d * s; u.y += dy / d * s; }
    return;
  }
  if (u.deploy > 0) { u.deploy -= dt; if (u.deploy <= 0 && u.deploySlam) slam(u, u.x, u.y, u.deploySlam.r, u.deploySlam.dmg); return; }
  if (u.kbT > 0) return;
  if (u.kind === 'tower' && !u.active) return;
  if (u.frozen > 0 || u.stunT > 0) return;
  const mul = speedMul(u);
  if (u.spawn) {
    u.spawn.t -= dt;
    if (u.spawn.t <= 0) {
      u.spawn.t = u.spawn.every;
      const st = Object.assign(statsFor(u.owner, u.spawn.key, true), { count: u.spawn.n });
      const x = u.spawn.extra;
      if (x) { if (x.hpMul) st.hp *= x.hpMul; if (x.replicate) st.replicate = x.replicate; if (x.leap) st.leap = true; st.mod = u.mod; }
      spawnFrom(u.owner, st, u.x, u.y + fwd(u.team) * (u.r + 0.5), 0.3);
      if (u.kind === 'troop') { ring(u.x, u.y, 1.2, '#ffd34d', 0.4); Hooks.sfx('deploy'); }
    }
  }
  if (u.heal) {
    u.heal.t -= dt;
    if (u.heal.t <= 0) {
      u.heal.t = u.heal.every; let any = false;
      for (const e of S.ents) if (e.alive && e.team === u.team && e.kind !== 'tower' && !e.under && dist(e, u) <= u.heal.r + e.r) {
        if (e.hp < e.maxhp) any = true;
        e.hp = Math.min(e.maxhp, e.hp + u.heal.amt);
        if (u.heal.purify) { e.slowT = 0; e.burn = null; e.stunT = 0; }
      }
      if (any) ring(u.x, u.y, u.heal.r, '#7dff9a', 0.6);
    }
  }
  if (u.rageAura) {
    u.auraT -= dt;
    if (u.auraT <= 0) {
      u.auraT = 1;
      for (const e of S.ents) if (e.alive && e.team === u.team && e.kind === 'troop' && dist(e, u) <= u.rageAura.r) e.rageT = Math.max(e.rageT, 1.5);
      ring(u.x, u.y, u.rageAura.r, '#ff5d73', 0.5);
    }
  }
  if (u.bombEvery) {
    u.bombT -= dt;
    if (u.bombT <= 0) {
      u.bombT = u.bombEvery;
      pushBolt({ team: u.team, kind: 'drop', x: u.x, y: u.y, t: 0.45, dur: 0.45, a: { team: u.team, x: u.x, y: u.y, r: 1.3, dmg: 150, towerMul: 1, air: false } });
    }
  }
  if (u.storm) {
    u.stormT -= dt * mul;
    if (u.stormT <= 0) {
      u.stormT = 4; let best = null;
      for (const e of S.ents) if (e.alive && !e.under && e.team !== u.team && dist(u, e) < 8 && (!best || e.hp > best.hp)) best = e;
      if (best) pushBolt({ team: u.team, kind: 'zap', x: best.x, y: best.y, t: 0.25, dur: 0.25,
        a: { team: u.team, x: best.x, y: best.y, r: 0.9, dmg: 260, towerMul: 0.5, air: true, stun: 0.3 } });
    }
  }
  if (u.leapCd > 0) u.leapCd -= dt;
  if (u.leapPrep > 0) {
    u.leapPrep -= dt; u.windup = 1 - u.leapPrep / 0.3;
    if (u.leapPrep <= 0) { u.leapPrep = 0; startLeap(u, u.leapTgt); }
    return;
  }
  if (u.possess) return possessedAct(u, dt, mul);
  if (u.whirl > 0) { // champion Whirlwind
    u.whirl -= dt; u.whirlT -= dt;
    if (u.whirlT <= 0) {
      u.whirlT = 0.33;
      aoe({ team: u.team, x: u.x, y: u.y, r: 1.8, dmg: u.dmg * 0.55, src: u, air: true, pullK: u.galeStep ? 0.25 : 0 });
      ring(u.x, u.y, 1.8, '#bfe6ff', 0.25); Hooks.sfx('hit');
    }
    const t = u.target && u.target.alive && canTarget(u, u.target) ? u.target : findTarget(u);
    u.target = t;
    if (t && edge(u, t) > 0.2) moveTo(u, t.x, t.y, u.speed * mul * (u.galeStep ? 1.5 : 1) * dt);
    return;
  }
  if (u.dashing) return dashStep(u, dt);
  if (u.dashCd > 0) u.dashCd -= dt;
  if (!(u.dmg > 0)) return;

  const mobile = u.speed > 0;
  u.windup = 0;
  let t = u.target;
  const valid = t && t.alive && canTarget(u, t);
  let retarget = !valid;
  if (valid && edge(u, t) > u.range) { u.rt -= dt; retarget = !mobile || u.rt <= 0; }
  if (retarget) {
    const nt = findTarget(u); u.rt = 0.35;
    if (nt !== t) { u.target = nt; u.rampT = 0; if (nt) u.cd = Math.max(u.cd, u.hs * 0.4); }
    t = u.target;
  }
  if (!t) return;
  const gap = edge(u, t);
  if (gap <= u.range) {
    u.run = 0;
    if (u.ramp) u.rampT += dt * mul;
    u.cd -= dt * mul * (u.kind === 'tower' && twist('turret') ? 3 : 1);
    if (u.cd <= 0) attack(u, t);
    u.windup = clamp(1 - u.cd / Math.min(0.4, u.hs * 0.6), 0, 1);  // for animation only
  } else if (mobile) {
    u.cd = Math.min(u.cd, u.hs * 0.4); u.rampT = 0;
    if (u.leapSlam && u.leapCd <= 0 && gap >= u.leapSlam.min && gap <= u.leapSlam.max && !inRiver(u) && sideOf(u.y) === sideOf(t.y) && !t.air) {
      u.leapPrep = 0.3; u.leapTgt = t; u.windup = 0;
      return;
    }
    if (u.dash && u.dashCd <= 0 && gap >= u.dash.min && gap <= u.dash.max && !u.air && !inRiver(u) && sideOf(u.y) === sideOf(t.y)) {
      u.dashing = { fx: u.x, fy: u.y, t: 0, tgt: t }; u.stealth = false; Hooks.sfx('dash');
      return;
    }
    const step = u.speed * mul * dt * (u.charging ? 2 : 1);
    if (u.charge) { u.run += step; if (u.run > 2.5) u.charging = true; }
    moveTo(u, t.x, t.y, step);
  }
}
function rampMul(u) { const k = u.rampFast ? 0.5 : 1; return u.rampT >= 4 * k ? 5 : u.rampT >= 2 * k ? 2.5 : 1; }
function attack(u, t) {
  u.cd = u.hs; u.atk = 0.18; u.stealth = false;
  let amt = u.dmg * (u.rageT > 0 ? u.rageDmg : 1);
  if (u.charging) { amt *= 2; u.charging = false; ring(t.x, t.y, 1.2, '#ffd34d', 0.35); }
  if (u.kamikaze) return explode(u, t, amt);
  if (u.beam) {
    const m = u.ramp ? rampMul(u) : 1;
    applyHit(u, t, amt * m);
    line(u.x, u.y, t.x, t.y, m >= 5 ? '#ffffff' : m >= 2.5 ? '#ff5a1f' : '#ffb347', 0.14, 2 + m * 0.6);
    return;
  }
  if (u.pierce) pierceShot(u, t, amt);
  else if (u.proj) {
    const targets = [t];
    if (u.multishot > 1) {
      const more = S.ents.filter(e => e !== t && e.alive && canTarget(u, e) && edge(u, e) <= u.range).sort((a, b) => dist(u, a) - dist(u, b));
      targets.push(...more.slice(0, u.multishot - 1));
    }
    for (const tg of targets) S.projs.push({ id: nid(), x: u.x, y: u.y, tgt: tg, tx: tg.x, ty: tg.y, spd: u.projSpd, dmg: amt, src: u, team: u.team,
      splash: u.splash, chain: u.chain, lob: u.lob, burnShot: u.burnShot, color: projColor(u), size: u.lob ? 0.3 : u.splash ? 0.2 : 0.12 });
    Hooks.sfx('shoot');
  } else {
    if (u.cleave && u.cleaveSelf) { aoe({ team: u.team, x: u.x, y: u.y, r: u.cleave + u.r + 0.2, dmg: amt, src: u, air: u.hitsAir }); ring(u.x, u.y, u.cleave + u.r + 0.2, '#ffffffaa', 0.25); }   // spins: hits all around itself
    else if (u.cleave) { aoe({ team: u.team, x: t.x, y: t.y, r: u.cleave, dmg: amt, src: u, air: u.hitsAir }); ring(t.x, t.y, u.cleave, '#ffffffaa', 0.2); }
    else { applyHit(u, t, amt); ring(t.x + (u.x - t.x) * 0.4, t.y + (u.y - t.y) * 0.4, 0.4, '#fff', 0.15); }
    Hooks.sfx('hit');
  }
}
function projColor(u) {
  if (u.kind === 'tower') return u.team === 'blue' ? '#cfe0ff' : '#ffd0d0';
  return { mage: '#9ef', drake: '#ff9a3c', turret: '#f3e3b0', burrow: '#c9a27a', mender: '#9dff7a', hexwarden: '#d7a6ff', catapult: '#8d8a84' }[u.key] || '#fff3a0';
}
function explode(u, t, amt) {
  line(u.x, u.y, t.x, t.y, '#ffb347', 0.2, 3);
  aoe({ team: u.team, x: t.x, y: t.y, r: u.splash, dmg: amt, src: u, air: true });
  ring(t.x, t.y, u.splash, '#ff9a3c', 0.4);
  if (u.deathZone) pushZone({ team: u.team, x: t.x, y: t.y, r: u.deathZone.r, dps: u.deathZone.dps, t: u.deathZone.t, air: false, col: '#ff6a00' });
  u.alive = false; Hooks.sfx('boom');
}
function pierceShot(u, t, amt) {
  const dx = t.x - u.x, dy = t.y - u.y, L = Math.hypot(dx, dy) || 1, nx = dx / L, ny = dy / L, len = u.range + u.r + 1.5;
  for (const e of S.ents) {
    if (!e.alive || !canTarget(u, e)) continue;
    const px = e.x - u.x, py = e.y - u.y, along = px * nx + py * ny;
    if (along < 0 || along > len + e.r) continue;
    if (Math.abs(px * ny - py * nx) <= e.r + 0.3) applyHit(u, e, amt);
  }
  line(u.x, u.y, u.x + nx * len, u.y + ny * len, '#fff6c0', 0.18, 3);
  Hooks.sfx('shoot');
}
function dashStep(u, dt) {
  const d = u.dashing, tg = d.tgt;
  d.t += dt / (d.dur || 0.3);
  if (d.leap) {
    const k = Math.min(1, d.t), e = k * k * (3 - 2 * k);             // ease in/out across the arc
    const dx = d.tx - d.fx, dy = d.ty - d.fy;
    u.x = d.fx + dx * e; u.y = d.fy + dy * e;
    if (d.t >= 1) {
      u.dashing = null; u.leapCd = 2.5; u.cd = u.hs * 0.6; u.atk = 0.18;
      slam(u, u.x, u.y, u.leapSlam.r, u.leapSlam.useDmg ? u.dmg : u.leapSlam.dmg);
    }
    return;
  }
  const dx = tg.x - d.fx, dy = tg.y - d.fy, L = Math.hypot(dx, dy) || 1, stop = Math.max(0, L - (u.r + tg.r));
  const k = Math.min(1, d.t);
  u.x = d.fx + dx / L * stop * k; u.y = d.fy + dy / L * stop * k;
  if (d.t >= 1 && u.boom) { u.dashing = null; return explode(u, tg.alive ? tg : { x: u.x, y: u.y }, u.dmg); }
  if (d.t >= 1) {
    u.dashing = null; u.dashCd = 3; u.cd = u.hs; u.atk = 0.2;
    if (tg.alive) { applyHit(u, tg, u.dmg * u.dashMul * (u.rageT > 0 ? u.rageDmg : 1)); ring(tg.x, tg.y, 0.9, '#c9b6ff', 0.3); Hooks.sfx('hit'); }
  }
}
function chainZap(p) {
  const hit = new Set([p.tgt]); let cx = p.tx, cy = p.ty;
  for (let n = 0; n < p.chain; n++) {
    let best = null, bd = 3.5;
    for (const e of S.ents) if (e.alive && !e.under && e.team !== p.team && !hit.has(e) && (!e.air || p.src.hitsAir)) {
      const d = Math.hypot(e.x - cx, e.y - cy); if (d < bd) { bd = d; best = e; }
    }
    if (!best) break;
    hit.add(best); line(cx, cy, best.x, best.y, '#bff', 0.25, 2);
    applyHit(p.src, best, p.dmg * 0.7); cx = best.x; cy = best.y;
  }
}

// ---------- Status effects ----------
function tickStatus(e, dt) {
  e.flash = Math.max(0, e.flash - dt); e.atk = Math.max(0, e.atk - dt);
  if (e.kbT > 0) { // knockback slide
    e.kbT -= dt; e.x += e.kbVx * dt; e.y += e.kbVy * dt;
    const d = Math.exp(-9 * dt); e.kbVx *= d; e.kbVy *= d;
    if (e.kbT <= 0) { e.kbVx = e.kbVy = 0; }
  }
  if (e.frozen > 0) e.frozen -= dt;
  if (e.stunT > 0) e.stunT -= dt;
  if (e.slowT > 0) e.slowT -= dt;
  if (e.rageT > 0) e.rageT -= dt;
  if (e.burn) { e.burn.t -= dt; damage(e, e.burn.dps * dt * (e.kind === 'tower' ? 0.35 : 1)); if (e.burn && e.burn.t <= 0) e.burn = null; }
  if (e.alive && e.lifeMax && e.deploy <= 0) { e.hp -= e.maxhp / e.lifeMax * dt; if (e.hp <= 0) kill(e); }
}

// ---------- Collisions ----------
function trackStuck(dt) {
  for (const u of S.ents) {
    if (!u.alive || u.kind !== 'troop') continue;
    if (u.lastWant > 0.0005) {
      const moved = Math.hypot(u.x - (u.sx ?? u.x), u.y - (u.sy ?? u.y));
      u.stuck = moved < u.lastWant * 0.3 ? (u.stuck || 0) + dt : Math.max(0, (u.stuck || 0) - dt * 2);
      if (u.stuck > 0.45 && !(u.detourT > 0)) { u.detour = Math.random() < 0.5 ? -1 : 1; u.detourT = 1.4; u.stuck = 0; }
    }
    u.lastWant = 0; u.sx = u.x; u.sy = u.y;
  }
}
function separate() {
  // three relaxation passes fully resolve overlaps so troops never clip into each other
  for (let pass = 0; pass < 3; pass++) separatePass(pass === 2);
}
function separatePass(final) {
  const L = S.ents;
  for (let i = 0; i < L.length; i++) {
    const a = L[i]; if (!a.alive || a.under) continue;
    for (let j = i + 1; j < L.length; j++) {
      const b = L[j]; if (!b.alive || b.under || a.air !== b.air) continue;
      const aFix = a.kind !== 'troop' || a.dashing, bFix = b.kind !== 'troop' || b.dashing;
      if (aFix && bFix) continue;
      let dx = b.x - a.x, dy = b.y - a.y; const min = a.r + b.r, d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      if (d2 < 1e-6) { dx = rand(-0.01, 0.01); dy = rand(-0.01, 0.01); }
      const d = Math.hypot(dx, dy), ov = min - d, nx = dx / d, ny = dy / d;
      if (aFix) { b.x += nx * ov; b.y += ny * ov; }
      else if (bFix) { a.x -= nx * ov; a.y -= ny * ov; }
      else {
        // heavier troops shove lighter ones; tiny tangential nudge stops head-on stalemates
        const tot = a.mass + b.mass, sa = b.mass / tot, sb = a.mass / tot, tx = -ny * 0.06 * ov, ty = nx * 0.06 * ov;
        a.x -= nx * ov * sa + tx; a.y -= ny * ov * sa + ty; b.x += nx * ov * sb + tx; b.y += ny * ov * sb + ty;
      }
    }
    if (a.kind !== 'troop' || !final) continue;
    if (!a.air && a.y > RT && a.y < RB) { // ground troops stay on bridges
      const bx = nearestBridge(a.x), lim = 0.95;
      if (Math.abs(a.x - bx) > lim) {
        if (a.y < RT + 0.35) a.y = RT; else if (a.y > RB - 0.35) a.y = RB;
        else a.x = bx + Math.sign(a.x - bx) * lim;
      }
    }
    a.x = clamp(a.x, 0.3, W - 0.3); a.y = clamp(a.y, 0.3, H - 0.3);
  }
}

// ---------- Main update ----------
function update(dt) {
  if (!S || S.paused) return;
  if (S.over) { tickFx(dt); return; }
  if (S.sandbox) { for (const p of S.players) p.energy = 10; }
  else S.time -= dt;
  if (S.time <= 0) {
    if (!S.overtime && S.crowns.blue === S.crowns.red) { S.overtime = true; S.time = 60; Hooks.toast('OVERTIME! Next crown wins'); }
    else { S.time = 0; endBattle(); return; }
  }
  if (S.marks.length && !S.overtime && S.time <= S.marks[0].at) { S.draftRounds.push(S.marks.shift()); nextDraftRound(); return; }
  const late = S.overtime || S.time <= 60;
  const regen = (1 / 2.8) * (S.overtime ? 3 : late ? 2 : 1) * (twist('storm') ? 3 : 1);
  for (const p of S.players) { p.energy = Math.min(10, p.energy + regen * dt); p.abilityCd = Math.max(0, p.abilityCd - dt); }

  if (S.mode === 'chaos' && !S.sandbox) tickTwists(dt);
  aiThinkAll(dt);

  for (const e of S.ents) if (e.alive) { tickStatus(e, dt); if (e.alive) act(e, dt); }
  separate();
  trackStuck(dt);

  for (const p of S.projs) {
    if (p.free) { flyFree(p, dt); continue; }
    if (p.tgt.alive) { p.tx = p.tgt.x; p.ty = p.tgt.y; }
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), s = p.spd * dt;
    if (d <= s + 0.15) {
      p.done = true;
      if (p.splash) { aoe({ team: p.team, x: p.tx, y: p.ty, r: p.splash, dmg: p.dmg, src: p.src, air: !!p.src.hitsAir }); ring(p.tx, p.ty, p.splash, p.color, 0.3); }
      else if (p.tgt.alive) applyHit(p.src, p.tgt, p.dmg);
      if (p.chain) chainZap(p);
      if (p.burnShot) pushZone({ team: p.team, x: p.tx, y: p.ty, r: p.burnShot.r, dps: p.burnShot.dps, t: p.burnShot.t, air: false, col: '#ff6a00' });
      if (p.lob) { S.shake = Math.max(S.shake, 0.1); Hooks.sfx('boom'); }
    } else { p.x += dx / d * s; p.y += dy / d * s; }
  }
  S.projs = S.projs.filter(p => !p.done);

  for (const b of S.bolts) {
    b.t -= dt;
    if (b.t > 0) continue;
    b.done = true;
    if (b.a) aoe(b.a);
    if (b.zone) pushZone(Object.assign({ team: b.team, x: b.x, y: b.y }, b.zone));
    if (b.rally) applyRally(b);
    if (b.zap) stormStrike(b.zap, b.team);
    if (b.hell) hellfire(b);
    if (b.slamFx) { S.fx.push({ id: nid(), slam: true, x: b.x, y: b.y, r: b.slamFx, color: '#efe2c4', t: 0.6, dur: 0.6, small: true }); S.shake = Math.max(S.shake, 0.22); Hooks.sfx('boom'); }
    if (b.pot) {
      if (b.pot.stun) aoe({ team: b.team, x: b.x, y: b.y, r: 1.8, dmg: 120, towerMul: 0.5, air: false, stun: 1 });
      spawnFrom(b.pid, Object.assign(statsFor(b.pid, 'imps', false), { count: b.pot.n }), b.x, b.y, 0.25);
      if (b.pot.hive) spawnFrom(b.pid, statsFor(b.pid, 'pothive', true), clamp(b.x, 0.8, W - 0.8), clamp(b.y, 0.8, H - 0.8), 0.1);
      ring(b.x, b.y, b.pot.r, '#c97a4a', 0.4); S.shake = Math.max(S.shake, 0.1); Hooks.sfx('boom');
    }
    if (b.summon) {
      const st = statsFor(b.pid, b.summon.key, true); st.hp *= b.summon.hp;
      spawnFrom(b.pid, st, b.x, b.y, 0.4);
    }
    if (b.kind === 'fall' || b.kind === 'meteor') { ring(b.x, b.y, b.a.r, '#ff9a3c', 0.5); ring(b.x, b.y, b.a.r * 0.6, '#ffe066', 0.35); S.shake = Math.max(S.shake, 0.18); Hooks.sfx('boom'); }
    else if (b.kind === 'pulse') ring(b.x, b.y, b.a.r, b.col, 0.5);
    else if (b.kind === 'rain') { ring(b.x, b.y, b.a.r, '#9be27a', 0.3); Hooks.sfx('hit'); }
    else if (b.kind === 'zap') { ring(b.x, b.y, 1, '#fff6a0', 0.3); Hooks.sfx('zap'); }
    else if (b.kind === 'drop') { ring(b.x, b.y, 1.3, '#ffb347', 0.35); Hooks.sfx('boom'); }
  }
  S.bolts = S.bolts.filter(b => !b.done);

  for (const z of S.zones) {
    z.t -= dt;
    if (z.vx || z.vy) { // moving cyclone
      z.x += z.vx * dt; z.y += z.vy * dt;
      for (const e of S.ents) {
        if (!e.alive || e.under || e.team === z.team || e.air || z.hit.has(e) || Math.hypot(e.x - z.x, e.y - z.y) > z.r + e.r) continue;
        z.hit.add(e);
        damage(e, e.kind === 'tower' ? z.hitDmg * z.towerMul : z.hitDmg);
        if (e.alive) knock(e, 0, Math.sign(z.vy), z.kb);
      }
    } else if (z.heal) {
      for (const e of S.ents) if (e.alive && e.team === z.team && e.kind !== 'tower' && Math.hypot(e.x - z.x, e.y - z.y) <= z.r + e.r * 0.5) e.hp = Math.min(e.maxhp, e.hp + z.heal * dt);
    } else {
      for (const e of S.ents) {
        if (!e.alive || e.under || e.team === z.team || (e.air && z.air === false) || Math.hypot(e.x - z.x, e.y - z.y) > z.r + e.r * 0.5) continue;
        damage(e, z.dps * dt * (e.kind === 'tower' ? 0.35 : 1));
        if (z.slow) e.slowT = Math.max(e.slowT, 0.3);
      }
    }
  }
  S.zones = S.zones.filter(z => z.t > 0);
  S.ents = S.ents.filter(e => e.alive || e.kind === 'tower');
  for (const p of S.players) if (p.possessId && !S.ents.some(e => e.id === p.possessId)) p.possessId = 0;
  tickFx(dt);
}
// Aimed shots travel in a straight line, hit the first enemy they touch, and burst where they land.
function flyFree(p, dt) {
  const step = p.spd * dt;
  p.x += p.vx * step; p.y += p.vy * step; p.gone += step;
  const burst = (x, y) => {
    if (p.splash) { aoe({ team: p.team, x, y, r: p.splash, dmg: p.dmg, src: p.src, air: !!p.air }); ring(x, y, p.splash, p.color, 0.3); }
    if (p.burnShot) pushZone({ team: p.team, x, y, r: p.burnShot.r, dps: p.burnShot.dps, t: p.burnShot.t, air: false, col: '#ff6a00' });
    if (p.lob) { S.shake = Math.max(S.shake, 0.1); Hooks.sfx('boom'); }
  };
  if (!p.lob) {
    for (const e of S.ents) {
      if (!e.alive || e.team === p.team || e.under || p.hit.has(e) || (e.air && !p.air)) continue;
      if (Math.hypot(e.x - p.x, e.y - p.y) > e.r + 0.25) continue;
      if (p.splash) { burst(p.x, p.y); p.done = true; return; }
      applyHit(p.src, e, p.dmg); p.hit.add(e);
      if (p.chain) { p.tgt = e; p.tx = e.x; p.ty = e.y; chainZap(p); }
      if (!p.pierce) { p.done = true; return; }
    }
  }
  if (p.gone >= p.flight || p.x < -1 || p.x > W + 1 || p.y < -1 || p.y > H + 1) { burst(p.x, p.y); p.done = true; }
}
function applyRally(b) {
  const R = b.rally;
  for (const e of S.ents) if (e.alive && e.team === b.team && e.kind === 'troop' && Math.hypot(e.x - b.x, e.y - b.y) <= R.r + e.r) {
    e.rageT = Math.max(e.rageT, R.dur); e.rageDmg = Math.max(e.rageDmg, R.dmg);
  }
  if (R.spawn) spawnFrom(b.pid, Object.assign(statsFor(b.pid, 'imps', true), { count: R.spawn }), b.x, b.y, 0.5);
  ring(b.x, b.y, R.r, '#ff5d73', 0.6); Hooks.sfx('rally');
}
function tickFx(dt) {
  for (const f of S.fx) f.t -= dt;
  S.fx = S.fx.filter(f => f.t > 0);
  for (const t of S.texts) { t.t -= dt; t.y -= dt * 0.8; }
  S.texts = S.texts.filter(t => t.t > 0);
  S.shake = Math.max(0, S.shake - dt);
}
function tickTwists(dt) {
  S.twistT -= dt;
  if (S.twist) {
    if (S.twistT <= 0) { S.twist = null; S.twistT = TWIST_GAP; return; }
    if (twist('meteor')) {
      S.metT -= dt;
      if (S.metT <= 0) {
        S.metT = rand(0.35, 0.65); const x = rand(1, 17), y = rand(2, 30);
        pushBolt({ team: null, kind: 'meteor', x, y, sx: x + 3, sy: y - 7, t: 1.2, dur: 1.2, a: { team: null, x, y, r: 1.6, dmg: 200, towerMul: 0.4, air: true, kb: 0.5 } });
      }
    }
    if (twist('rain')) {
      S.rainT -= dt;
      if (S.rainT <= 0) {
        S.rainT = 1.8;
        const troops = Object.keys(CARDS).filter(k => CARDS[k].type === 'troop' && !CARDS[k].champion && !CARDS[k].anywhere);
        for (const team of ['blue', 'red']) {
          const p = pick(teamPlayers(team));
          spawnFrom(p.pid, statsFor(p.pid, pick(troops), true), rand(2, 16), team === 'blue' ? rand(19, 27) : rand(5, 13), 0.8);
        }
      }
    }
  } else if (S.twistT <= 0) {
    const ev = pick(TWISTS.filter(c => c !== S.lastTwist));
    S.twist = S.lastTwist = ev; S.twistT = TWIST_DUR; S.metT = 0.3; S.rainT = 0.3; S.shake = 0.25;
    Hooks.twist(ev);
  }
}
