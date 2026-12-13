'use strict';
// Runs the online battles. server.py starts this and talks to it over stdin/stdout.
// Every room gets its own copy of the game code (the same files the browser uses).
const vm = require('vm'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const code = ['data', 'engine', 'ai', 'net'].map(f => fs.readFileSync(path.join(__dirname, 'js', f + '.js'), 'utf8')).join('\n')
  + '\n;({ NET, Hooks, newBattle, update, snapshot, SNAP_DT, state: () => S })';
const script = new vm.Script(code, { filename: 'game.js' });
const rooms = new Map();

// One frame to server.py: a header line, then the message, already compressed for the browser.
function emit(room, to, msg) {
  const body = Buffer.from(JSON.stringify({ t: 'msg', from: 0, ts: Date.now(), msg }));
  const z = zlib.deflateRawSync(body, { level: 1, finishFlush: zlib.constants.Z_SYNC_FLUSH }).subarray(0, -4);
  process.stdout.write(Buffer.concat([Buffer.from(JSON.stringify({ r: room, to, n: z.length, s: msg.a === 'snap' ? 1 : 0 }) + '\n'), z]));
}

function start(m) {
  const g = script.runInNewContext({ console, performance, structuredClone, setInterval() {} });
  g.NET.role = 'host'; g.NET.id = 0; g.NET.roster = m.players;
  g.NET.raw = o => { if (o.t === 'relay') emit(m.room, o.to, o.msg); };
  g.Hooks.draft = d => g.NET.sendDraft(d);
  g.Hooks.dealt = () => g.NET.toAll({ a: 'decks', d: g.state().players.map(p => p.deck) });
  g.Hooks.toast = s => g.NET.toAll({ a: 'toast', s });
  g.acc = 0; g.overT = 0;
  rooms.set(m.room, g);
  g.newBattle(g.NET.hostStart(m));
}

const handlers = {
  start,
  stop: m => rooms.delete(m.room),
  left: (m, g) => g.NET.playerLeft(m.id),
  back: (m, g) => g.NET.playerBack(m.id),
  msg: (m, g) => {
    if (m.msg && m.msg.a === 'play' && !(Number.isInteger(m.msg.idx) && Number.isFinite(m.msg.x) && Number.isFinite(m.msg.y))) return;
    g.NET.fromClient(m.from, m.msg);
  },
};
require('readline').createInterface({ input: process.stdin }).on('line', line => {
  try {
    const m = JSON.parse(line), g = rooms.get(m.room);
    if (g || m.c === 'start' || m.c === 'stop') handlers[m.c](m, g);
  } catch (e) { console.error('battle message:', e); }
}).on('close', () => process.exit());

let last = performance.now();
setInterval(() => {
  const now = performance.now(), passed = Math.min(0.5, (now - last) / 1000); last = now;
  for (const [id, g] of rooms) {
    try {
      for (let dt = passed; dt > 0.0001; dt -= 0.05) g.update(Math.min(0.05, dt));
      const s = g.state();
      if (s.over) g.overT += passed;
      g.acc += passed;
      if (g.acc < (s.paused || g.overT > 3 ? 0.25 : g.SNAP_DT - 0.005)) continue;
      g.acc = 0;
      emit(id, 'all', { a: 'snap', s: g.snapshot() });
    } catch (e) { if (!g.failed) console.error('battle error:', e); g.failed = true; }
  }
}, 33);
