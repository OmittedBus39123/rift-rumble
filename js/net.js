'use strict';
// ============================================================
//  Rift Rumble — online play
//  The server runs the battle (battle.js) and streams snapshots ~15
//  times a second; every player, the room leader too, is a 'client'.
//  Without Node on the server, the host's browser runs it instead.
// ============================================================
const SNAP_DT = 1 / 15;
const SHOW_DELAY = 120;   // ms: everyone shows each moment this long after it happened on the server
const NET = {
  role: 'local',          // 'local' | 'host' | 'client'
  ws: null, id: null, code: null, hostId: null, ip: null, port: null,
  roster: [], pidOf: {},  // clientId -> pid
  cloud: false, buf: [], clk: null, rtt: Infinity,   // clk: server clock minus ours
  leads: () => NET.cloud && NET.id === NET.hostId,
  snapAcc: 0, snapAt: 0, inBattle: false,
  on: {},                 // UI callbacks: roster, error, start, draft, end, hostleft, closed

  connect() {
    return new Promise((res, rej) => {
      if (NET.ws && NET.ws.readyState === 1) return res();
      if (location.protocol === 'file:') return rej(new Error('Open the game through server.py to play online.'));
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      NET.ws = ws; NET.heardAt = performance.now();
      ws.onopen = () => { res(); NET.clk = null; NET.rtt = Infinity; for (let i = 0; i < 5; i++) setTimeout(NET.ping, i * 150); clearInterval(NET.ka); NET.ka = setInterval(NET.ping, 20000); };   // keep-alive: tunnels drop quiet connections
      ws.onerror = () => rej(new Error("Couldn't reach the game server. Check your internet, then try again."));
      ws.onclose = () => { if (NET.ws !== ws) return; clearInterval(NET.ka); const was = NET.role; NET.ws = null; if (was === 'client' && NET.inBattle && NET.token) return NET.rejoin(); if (was !== 'local') NET.on.closed && NET.on.closed(); NET.role = 'local'; };
      ws.onmessage = ev => { if (NET.ws !== ws) return; NET.heardAt = performance.now(); try { NET.handle(JSON.parse(ev.data)); } catch (e) { console.error(e); } };
    });
  },
  ping() { NET.raw({ t: 'ping', c: performance.now() }); },
  raw(o) { if (NET.ws && NET.ws.readyState === 1) NET.ws.send(JSON.stringify(o)); },
  toHost(msg) { NET.raw({ t: 'relay', to: 'host', msg }); },
  toAll(msg) { NET.raw({ t: 'relay', to: 'all', msg }); },
  toClient(id, msg) { NET.raw({ t: 'relay', to: id, msg }); },
  leave() { NET.raw({ t: 'leave' }); const ws = NET.ws; NET.ws = null; clearInterval(NET.ka); NET.buf = []; NET.token = null; NET.retrying = false; if (ws) ws.close(); NET.on.status && NET.on.status(''); NET.role = 'local'; NET.inBattle = false; NET.code = null; NET.roster = []; },

  async create(name, deck) { await NET.connect(); NET.raw({ t: 'create', name, deck }); },
  async join(code, name, deck) { await NET.connect(); NET.raw({ t: 'join', code, name, deck }); },

  // A friend's connection dropped mid-battle: keep trying to take the same seat back.
  async rejoin() {
    if (NET.retrying) return;
    NET.retrying = true;
    const token = NET.token, code = NET.code, until = performance.now() + 45000;
    while (NET.retrying && performance.now() < until) {
      NET.on.status && NET.on.status('Reconnecting…');
      try {
        await Promise.race([NET.connect(), new Promise((_, rej) => setTimeout(rej, 6000))]);
        if (!NET.retrying) return;
        NET.raw({ t: 'join', code, token }); NET.on.status && NET.on.status('');
        NET.retrying = false; return;
      } catch (e) { const ws = NET.ws; NET.ws = null; if (ws) ws.close(); }
      await new Promise(r => setTimeout(r, 1500));
    }
    if (!NET.retrying) return;
    NET.retrying = false; NET.on.closed && NET.on.closed(); NET.leave();
  },
  // Runs every second in a friend's game: spots a dead connection or a stalled host.
  watch() {
    if (NET.role !== 'client' || !NET.inBattle || NET.retrying || !NET.ws) return;
    const now = performance.now(), quiet = now - NET.heardAt;
    if (quiet > 2000 || NET.cloud) NET.ping();   // the server always answers this
    if (quiet > 8000) { const ws = NET.ws; NET.ws = null; clearInterval(NET.ka); ws.close(); return NET.rejoin(); }
    const host = NET.roster.find(p => p.host);
    if (S && S.mirror && !S.over) NET.on.status && NET.on.status(now / 1000 - NET.snapAt > 3 ? `Waiting for ${NET.cloud ? 'the server' : host ? host.name : 'the host'}…` : '');
  },

  handle(m) {
    switch (m.t) {
      case 'pong': {
        const now = performance.now(), rtt = now - m.c;
        NET.rtt += 0.5;   // slowly forget old measurements
        if (rtt <= NET.rtt) { NET.rtt = rtt; NET.clk = m.s + rtt / 2 - now; }
        break;
      }
      case 'leader': NET.hostId = m.id; if (!NET.inBattle) NET.role = NET.leads() ? 'host' : 'client'; NET.on.leader && NET.on.leader(); break;
      case 'created': NET.token = m.token; NET.cloud = !!m.cloud; NET.role = 'host'; NET.id = m.id; NET.code = m.code; NET.hostId = m.id; NET.ip = m.ip; NET.port = m.port; break;
      case 'joined': NET.cloud = !!m.cloud; NET.role = 'client'; NET.id = m.id; NET.code = m.code; NET.hostId = m.hostId; NET.token = m.token; if (NET.inBattle && !m.started) { NET.inBattle = false; NET.on.lobby && NET.on.lobby(); } break;
      case 'roster': NET.roster = m.players; NET.on.roster && NET.on.roster(); break;
      case 'error': NET.on.error && NET.on.error(m.msg); break;
      case 'hostleft': NET.role = 'local'; NET.inBattle = false; NET.on.hostleft && NET.on.hostleft(); break;
      case 'left': if (NET.role === 'host') NET.playerLeft(m.id); break;
      case 'back': if (NET.role === 'host') NET.playerBack(m.id); break;
      case 'msg': if (NET.cloud) return NET.fromServer(m); NET.role === 'host' ? NET.fromClient(m.from, m.msg) : NET.fromHost(m.msg); break;
    }
  },

  // ---------------- Host side ----------------
  hostStart({ mode, format, difficulty }) {
    const humans = NET.roster.slice(0, format === '2v2' ? 4 : 2);
    const teams = format === '2v2' ? ['blue', 'red', 'blue', 'red'] : ['blue', 'red'];
    NET.pidOf = {};
    const seats = teams.map((team, i) => {
      const h = humans[i];
      if (h) { NET.pidOf[h.id] = i; return { team, deck: validDeck(h.deck) ? h.deck : aiDeck(), ai: false, name: h.name }; }
      return { team, deck: aiDeck(), ai: true, name: 'Bot ' + (i + 1) };
    });
    NET.raw({ t: 'start' });
    NET.inBattle = true;
    NET.startMsg = { a: 'start', mode, difficulty, pidOf: NET.pidOf, seats: seats.map(s => ({ team: s.team, name: s.name, ai: s.ai, deck: mode === 'triple' ? [] : s.deck })) };
    NET.toAll(NET.startMsg);
    return { mode, seats, difficulty, me: NET.pidOf[NET.id] };
  },
  fromClient(cid, msg) {
    const pid = NET.pidOf[cid];
    if (!S || pid === undefined || !msg) return;
    if (msg.a === 'play') play(pid, msg.idx, msg.x, msg.y);
    else if (msg.a === 'ability') useAbility(pid);
    else if (msg.a === 'pick') chooseDraft(pid, msg.i);
    else if (msg.a === 'possess') possess(pid, msg.id);
    else if (msg.a === 'unpossess') unpossess(pid);
    else if (msg.a === 'steer') steer(pid, +msg.mx || 0, +msg.my || 0, !!msg.hold, +msg.ax, +msg.ay);
  },
  playerLeft(cid) {
    const pid = NET.pidOf[cid];
    if (S && pid !== undefined && S.players[pid]) {
      S.players[pid].ai = true; autoDraft(pid);
      Hooks.toast(`${S.players[pid].name} left. A bot took over.`);
    }
  },
  playerBack(cid) {
    const pid = NET.pidOf[cid];
    if (!S || pid === undefined || !S.players[pid]) return;
    S.players[pid].ai = false;
    NET.startMsg.seats.forEach((s, i) => { s.deck = S.players[i].deck; });
    NET.toClient(cid, NET.startMsg);
    if (S.draft && S.draft.pending[pid]) NET.toClient(cid, { a: 'draft', label: S.draft.label, offers: S.draft.pending[pid] });
    Hooks.toast(`${S.players[pid].name} is back!`);
  },
  sendDraft(draft) {
    for (const [cid, pid] of Object.entries(NET.pidOf)) {
      if (+cid === NET.id) continue;
      const offers = draft.pending[pid];
      if (offers) NET.toClient(+cid, { a: 'draft', label: draft.label, offers });
    }
  },
  hostTick(dt) {
    if (NET.role !== 'host' || !NET.inBattle || !S) return;
    NET.snapAcc += dt;
    if (NET.snapAcc < SNAP_DT) return;
    NET.snapAcc = 0;
    NET.toAll({ a: 'snap', s: snapshot() });
  },

  // ---------------- Client side ----------------
  // Messages wait until the shared show time, so every screen shows the same moment.
  fromServer(m) {
    if (m.msg.a === 'start' || m.msg.a === 'lobby' || NET.clk === null) return NET.fromHost(m.msg);
    NET.buf.push({ at: m.ts - NET.clk + SHOW_DELAY, msg: m.msg });
    if (NET.buf.length > 60) NET.buf.splice(NET.buf.findIndex(b => b.msg.a === 'snap'), 1);   // screen was off: old moments don't matter
  },
  fromHost(msg) {
    if (msg.a === 'start') { NET.inBattle = true; NET.buf = []; if (NET.cloud) NET.role = 'client'; NET.on.start && NET.on.start(msg); }
    else if (msg.a === 'snap') applySnapshot(msg.s);
    else if (msg.a === 'draft') NET.on.draft && NET.on.draft(msg);
    else if (msg.a === 'decks') { if (S && S.mirror) { msg.d.forEach((d, i) => { S.players[i].deck = d; }); S.rewarm = true; } }
    else if (msg.a === 'lobby') { NET.inBattle = false; NET.buf = []; if (NET.leads()) NET.role = 'host'; NET.on.lobby && NET.on.lobby(); }
    else if (msg.a === 'toast') NET.on.toast && NET.on.toast(msg.s);
  },
  clientFrame(dt) {
    if (NET.role !== 'client' || !S || !S.mirror) return;
    const now = performance.now();
    while (NET.buf.length && NET.buf[0].at <= now) {
      const b = NET.buf.shift();
      NET.fromHost(b.msg);
      if (b.msg.a === 'snap' && now - b.at < 50) NET.snapAt = b.at / 1000;   // glide from the exact show time, not from this frame
    }
    const k = clamp((performance.now() / 1000 - NET.snapAt) / SNAP_DT, 0, 1);
    for (const e of S.ents) if (e._x1 !== undefined) { e.x = e._x0 + (e._x1 - e._x0) * k; e.y = e._y0 + (e._y1 - e._y0) * k; }
    for (const p of S.projs) if (p._x1 !== undefined) { p.x = p._x0 + (p._x1 - p._x0) * k; p.y = p._y0 + (p._y1 - p._y0) * k; }
    for (const f of S.fx) f.t -= dt;
    for (const t of S.texts) { t.t -= dt; t.y -= dt * 0.8; }
    for (const b of S.bolts) b.t = Math.max(0.001, b.t - dt);
    S.fx = S.fx.filter(f => f.t > 0); S.texts = S.texts.filter(t => t.t > 0);
    S.shake = Math.max(0, S.shake - dt);
  },
};

setInterval(() => NET.watch(), 1000);

// ---------------- Snapshots ----------------
const r2 = v => Math.round(v * 100) / 100;
function snapshot() {
  return {
    tm: r2(S.time), ot: S.overtime ? 1 : 0, cr: S.crowns, pa: S.paused ? 1 : 0, ov: S.over ? 1 : 0, res: S.result,
    tw: S.twist ? S.twist.id : null, twT: r2(S.twistT), lt: S.lastTwist ? 1 : 0, sh: r2(S.shake),
    pl: S.players.map(p => ({ e: r2(p.energy), h: p.hand, q: p.queue[0], m: p.mods, cd: r2(p.abilityCd), ch: p.champ && p.champ.alive ? p.champ.id : 0, ai: p.ai ? 1 : 0, pz: p.possessId || 0 })),
    en: S.ents.map(e => ({
      id: e.id, k: e.kind, tm: e.team, o: e.owner, key: e.key, ic: e.icon, m: e.mod, kg: e.king ? 1 : 0, ac: e.active ? 1 : 0,
      x: r2(e.x), y: r2(e.y), r: e.r, hp: Math.round(e.hp), mh: Math.round(e.maxhp), sh: Math.round(e.shield), ms: Math.round(e.maxShield),
      air: e.air ? 1 : 0, dp: r2(Math.max(0, e.deploy)), fz: e.frozen > 0 ? 1 : 0, st: e.stunT > 0 ? 1 : 0, sl: e.slowT > 0 ? 1 : 0,
      rg: e.rageT > 0 ? 1 : 0, bn: e.burn ? 1 : 0, at: r2(e.atk), sth: e.stealth ? 1 : 0, chg: e.charging ? 1 : 0,
      ds: e.dashing ? [r2(e.dashing.fx), r2(e.dashing.fy), r2(e.dashing.t), e.dashing.leap ? 1 : 0] : 0, tg: e.target && e.target.alive ? e.target.id : 0,
      rn: e.range, sp: e.speed, pj: e.proj ? 1 : 0, al: e.alive ? 1 : 0, un: e.under ? 1 : 0, wh: e.whirl > 0 ? 1 : 0, cp: e.champion ? 1 : 0, fl: e.flash > 0.04 ? 1 : 0, kb: e.kbT > 0 ? r2(e.kbT) : 0, kh: e.kbH || 0, ps: e.possess ? [r2(e.possess.ax ?? e.x), r2(e.possess.ay ?? e.y), r2(e.possess.charge || 0), e.possess.hold ? 1 : 0] : 0, wu: r2(e.windup || 0),
    })),
    pj: S.projs.map(p => ({ id: p.id, x: r2(p.x), y: r2(p.y), tx: r2(p.tx), ty: r2(p.ty), z: p.size, c: p.color, sk: p.src.kind, sg: p.src.king ? 1 : 0, sy: p.src.key, sa: p.src.air ? 1 : 0, ta: p.tgt.air ? 1 : 0, sp: p.splash ? 1 : 0, lb: p.lob ? 1 : 0 })),
    bo: S.bolts.map(b => ({ id: b.id, kd: b.kind, x: r2(b.x), y: r2(b.y), sx: b.sx, sy: b.sy, t: r2(b.t), d: b.dur, tm: b.team, ar: b.a ? b.a.r : 0, fz: b.a && b.a.freeze ? 1 : 0, r: b.r, c: b.col, rr: b.rally ? b.rally.r : 0 })),
    zo: S.zones.map(z => ({ id: z.id, x: r2(z.x), y: r2(z.y), r: z.r, t: r2(z.t), c: z.col, sl: z.slow ? 1 : 0, vx: z.vx || 0, vy: z.vy || 0, ic: z.icon })),
    fx: S.fx.map(f => ({ id: f.id, ln: f.line ? 1 : 0, x: r2(f.x), y: r2(f.y), x2: f.x2 !== undefined ? r2(f.x2) : 0, y2: f.y2 !== undefined ? r2(f.y2) : 0, r: f.r, c: f.color, t: r2(f.t), d: f.dur, w: f.w, ac: f.arc ? 1 : 0, sl: f.slam ? 1 : 0, sm: f.small ? 1 : 0, an: f.ang !== undefined ? r2(f.ang) : 0, sp: f.spread !== undefined ? r2(f.spread) : 0, k: f.fxk || 0 })),
    tx: S.texts.map(t => ({ x: r2(t.x), y: r2(t.y), s: t.txt, c: t.col, t: r2(t.t) })),
  };
}
function makeMirror(msg, me) {
  NET.snapAt = performance.now() / 1000;
  S = { mirror: true, mode: msg.mode, difficulty: msg.difficulty, me, time: 180, overtime: false, over: false, result: null, paused: true,
    ents: [], projs: [], bolts: [], zones: [], fx: [], texts: [], crowns: { blue: 0, red: 0 }, twist: null, lastTwist: null, twistT: 25, shake: 0,
    players: msg.seats.map((s, i) => ({ pid: i, team: s.team, name: s.name, ai: s.ai, energy: 5, hand: [], queue: [], mods: {}, abilityCd: 0, champ: null, deck: s.deck || [] })),
    _byId: new Map(), _pj: new Map(), _bo: new Map(), _zo: new Map(), _fx: new Map() };
}
function syncList(map, arr, list, make, upd) {
  const seen = new Set();
  for (const d of arr) {
    let o = map.get(d.id);
    if (!o) { o = make(d); map.set(d.id, o); }
    upd(o, d); seen.add(d.id);
  }
  for (const [id] of map) if (!seen.has(id)) map.delete(id);
  return [...map.values()];
}
function applySnapshot(s) {
  if (!S || !S.mirror) return;
  const now = performance.now() / 1000;
  const prevTwist = S.twist && S.twist.id;
  S.time = s.tm; S.overtime = !!s.ot; S.crowns = s.cr; S.paused = !!s.pa; S.shake = Math.max(S.shake, s.sh);
  S.twist = s.tw ? TWISTS.find(t => t.id === s.tw) : null; S.twistT = s.twT; S.lastTwist = s.lt ? true : null;
  if (s.tw && s.tw !== prevTwist) Hooks.twist(S.twist);
  s.pl.forEach((d, i) => { const p = S.players[i]; Object.assign(p, { energy: d.e, hand: d.h, queue: [d.q], mods: d.m, abilityCd: d.cd, ai: !!d.ai, possessId: d.pz || 0 }); p._ch = d.ch; });
  const byId = S._byId, seen = new Set();
  for (const d of s.en) {
    let e = byId.get(d.id);
    if (!e) {
      e = { id: d.id }; byId.set(d.id, e); e.x = d.x; e.y = d.y;
      if (d.k === 'troop' && d.tm === S.players[S.me].team) Hooks.sfx('deploy');
    }
    const wasAlive = e.alive;
    Object.assign(e, { kind: d.k, team: d.tm, owner: d.o, key: d.key, icon: d.ic, mod: d.m, king: !!d.kg, active: !!d.ac, r: d.r,
      hp: d.hp, maxhp: d.mh, shield: d.sh, maxShield: d.ms, air: !!d.air, deploy: d.dp, frozen: d.fz, stunT: d.st, slowT: d.sl, rageT: d.rg,
      burn: d.bn ? {} : null, atk: d.at, stealth: !!d.sth, charging: !!d.chg, dashing: d.ds ? { fx: d.ds[0], fy: d.ds[1], t: d.ds[2] || 0, leap: !!d.ds[3] } : null,
      _tg: d.tg, range: d.rn, speed: d.sp, proj: !!d.pj, alive: !!d.al, under: !!d.un, whirl: d.wh, champion: !!d.cp, flash: d.fl ? 0.1 : 0, kbT: d.kb, kbH: d.kh, possess: d.ps ? { ax: d.ps[0], ay: d.ps[1], charge: d.ps[2], hold: !!d.ps[3] } : null, windup: d.wu || 0 });
    if (e.kind === 'tower' && wasAlive && !e.alive) Hooks.sfx('tower');
    e._x0 = e.x; e._y0 = e.y; e._x1 = d.x; e._y1 = d.y;
    if (Math.hypot(d.x - e.x, d.y - e.y) > 3) { e._x0 = d.x; e._y0 = d.y; }
    seen.add(d.id);
  }
  for (const [id] of byId) if (!seen.has(id)) byId.delete(id);
  S.ents = [...byId.values()];
  for (const e of S.ents) e.target = e._tg ? byId.get(e._tg) || null : null;
  for (const p of S.players) p.champ = p._ch ? byId.get(p._ch) || null : null;
  S.projs = syncList(S._pj, s.pj, S.projs, d => ({ id: d.id, x: d.x, y: d.y }), (p, d) => {
    Object.assign(p, { tx: d.tx, ty: d.ty, size: d.z, color: d.c, splash: d.sp, lob: !!d.lb, src: { kind: d.sk, king: !!d.sg, key: d.sy, air: !!d.sa }, tgt: { air: !!d.ta, alive: true } });
    p._x0 = p.x; p._y0 = p.y; p._x1 = d.x; p._y1 = d.y;
  });
  const prevBolts = new Set(S._bo.keys());
  S.bolts = syncList(S._bo, s.bo, S.bolts, d => ({ id: d.id }), (b, d) => {
    Object.assign(b, { kind: d.kd, x: d.x, y: d.y, sx: d.sx, sy: d.sy, t: d.t, dur: d.d, team: d.tm, a: { r: d.ar, freeze: !!d.fz }, r: d.r, col: d.c, rally: d.rr ? { r: d.rr } : null });
  });
  for (const id of prevBolts) if (!S._bo.has(id)) Hooks.sfx('boom');
  S.zones = syncList(S._zo, s.zo, S.zones, d => ({ id: d.id }), (z, d) => Object.assign(z, { x: d.x, y: d.y, r: d.r, t: d.t, col: d.c, slow: !!d.sl, vx: d.vx, vy: d.vy, icon: d.ic }));
  S.fx = syncList(S._fx, s.fx, S.fx, d => ({ id: d.id }), (f, d) => Object.assign(f, { line: !!d.ln, arc: !!d.ac, slam: !!d.sl, small: !!d.sm, ang: d.an, spread: d.sp, x: d.x, y: d.y, x2: d.x2, y2: d.y2, r: d.r, color: d.c, t: d.t, dur: d.d, w: d.w, fxk: d.k || null }));
  S.texts = s.tx.map(t => ({ x: t.x, y: t.y, txt: t.s, col: t.c, t: t.t }));
  NET.snapAt = now;
  if (s.ov && !S.over) { S.over = true; S.result = s.res; Hooks.end(s.res); }
}
