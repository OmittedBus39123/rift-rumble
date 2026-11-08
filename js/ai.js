'use strict';
// ============================================================
//  Rift Rumble — computer players (any team, any seat)
//  The AI reasons in a "local" frame where its own side is the top
//  half (small y). For the blue team every y is mirrored.
// ============================================================
const has = (c, role) => (c.roles || []).includes(role);
const unitValue = e => { const c = CARDS[e.key]; return c ? c.cost / (c.count || 1) : 1; };

function aiThinkAll(dt) { for (const p of S.players) if (p.ai) aiThink(p, dt); }

function aiThink(p, dt) {
  const D = DIFF[S.difficulty] || DIFF.normal;
  p.aiT -= dt; if (p.aiT > 0) return;
  p.aiT = D.think * rand(0.7, 1.3);
  const my = p.team, foe = other(my);
  const ly = y => my === 'red' ? y : H - y;           // world <-> local (self-inverse)
  const lyOf = e => ly(e.y);
  const put = (o, x, localY) => {
    x = clamp(x, 0.8, W - 0.8);
    if (o.c.type !== 'spell' && !o.c.anywhere) localY = clamp(localY, 0.8, RT - 0.6);
    let y = ly(localY);
    if (!canDeploy(my, x, y, o.k)) {
      for (const [ox, oy] of [[1.5, 0], [-1.5, 0], [0, -1.5], [0, 1.2], [2.5, -1]])
        if (canDeploy(my, x + ox, ly(localY + oy), o.k)) { x += ox; y = ly(localY + oy); break; }
    }
    return play(p.pid, o.i, x, y);
  };

  // ---- Champion ability
  const c = p.champ;
  if (c && c.alive && c.deploy <= 0 && p.abilityCd <= 0 && p.energy >= CARDS[c.key].ability.cost) {
    const near = r => S.ents.filter(e => e.alive && e.team === foe && e.kind !== 'tower' && !e.under && dist(e, c) < r);
    if (c.key === 'skyblade' && (near(2.2).length >= 2 || near(1.6).some(e => e.hp > 900))) return useAbility(p.pid);
    if (c.key === 'hexwarden') {
      const allies = S.ents.filter(e => e.alive && e.team === my && e.kind === 'troop' && dist(e, c) < 4).length;
      if (allies >= 2 && near(5).length >= 1) return useAbility(p.pid);
    }
  }

  const opts = p.hand.map((k, i) => ({ k, i, c: CARDS[k], cost: costOf(k) })).filter(o => o.cost <= p.energy && canPlay(p.pid, o.k));
  if (!opts.length) return;

  // ---- 1. Finish a low tower with a spell
  for (const o of opts) if (o.c.type === 'spell' && o.c.dmg) {
    for (const t of S.ents) if (t.kind === 'tower' && t.team === foe && t.alive && t.hp <= o.c.dmg * o.c.towerMul * 0.95) return put(o, t.x, lyOf(t));
  }

  // ---- 2. Defend
  const threats = S.ents.filter(e => e.alive && e.team === foe && e.kind === 'troop' && !e.under && lyOf(e) < 21 && !e.stealth);
  if (threats.length && Math.random() < D.react) {
    const lead = threats.reduce((a, b) => lyOf(a) < lyOf(b) ? a : b);
    const group = threats.filter(e => dist(e, lead) < 4);
    const prof = {
      air: group.some(e => e.air), airOnly: group.every(e => e.air),
      swarm: group.filter(e => e.maxhp < 450).length,
      tank: Math.max(...group.map(e => e.hp + e.shield)),
      hp: group.reduce((s, e) => s + e.hp + e.shield, 0),
      value: group.reduce((s, e) => s + unitValue(e), 0),
      bldgOnly: lead.bldgOnly && !lead.air,
    };
    const defenders = S.ents.filter(e => e.alive && e.team === my && e.kind !== 'tower' && e.dmg > 0 && dist(e, lead) < 7);
    const power = defenders.reduce((s, e) => s + (prof.airOnly && !e.hitsAir ? 0 : e.dmg / e.hs), 0);
    if (power * 7 < prof.hp || lyOf(lead) < 8) {
      const o = chooseDefense(opts, prof, lyOf(lead));
      if (o) {
        const [x, l] = defensePos(o, lead, lyOf(lead));
        return put(o, x, l);
      }
    }
  }

  // ---- 3. Big spell on a valuable cluster
  const big = opts.find(o => has(o.c, 'bigspell'));
  if (big) {
    for (const e of S.ents) if (e.alive && e.team === foe && e.kind === 'troop' && e.deploy <= 0 && !e.under) {
      const near = S.ents.filter(f => f.alive && f.team === foe && f.kind !== 'tower' && dist(f, e) < 2.3);
      const v = near.reduce((s, f) => s + unitValue(f), 0) + (S.ents.some(t => t.kind === 'tower' && t.team === foe && t.alive && dist(t, e) < 3) ? 1.5 : 0);
      if (v >= 5.5) return put(big, e.x, lyOf(e) - e.speed * 0.6);
    }
  }

  // ---- 4. Support a push already under way
  const push = S.ents.filter(e => e.alive && e.team === my && e.kind === 'troop' && lyOf(e) > 10 && e.hp > 400 && !e.under);
  if (push.length && p.energy >= 4) {
    const lead = push.reduce((a, b) => lyOf(a) > lyOf(b) ? a : b), L = lyOf(lead);
    const sup = opts.filter(o => o.c.type === 'troop' && !o.c.bldg && !o.c.anywhere && (has(o.c, 'ranged') || has(o.c, 'splash') || has(o.c, 'dps') || has(o.c, 'support')));
    if (sup.length && Math.random() < 0.6) {
      const o = pick(sup);
      return L < RT ? put(o, lead.x, L - 2.5) : put(o, nearestBridge(lead.x), 13.5);
    }
    const rally = opts.find(o => o.k === 'rally');
    if (rally && push.length >= 2 && L > 19) return put(rally, lead.x, L);
  }

  // ---- 5. Start a push
  if (p.energy >= D.pushAt || ((twist('cheap') || twist('storm')) && p.energy >= 3)) {
    const lt = princess(foe, true), rt = princess(foe, false);
    let lx;
    if (!lt.alive && rt.alive) lx = 3.5; else if (!rt.alive && lt.alive) lx = 14.5;
    else lx = lt.hp < rt.hp - 150 ? 3.5 : rt.hp < lt.hp - 150 ? 14.5 : pick(BRIDGES);
    const tgtTower = lx < 9 ? lt : rt, tl = lyOf(tgtTower.alive ? tgtTower : kingOf(foe));
    const dig = opts.find(o => o.c.anywhere);
    if (dig) return put(dig, (tgtTower.alive ? tgtTower : kingOf(foe)).x + rand(-0.8, 0.8), tl + 1.8);
    const muster = opts.find(o => has(o.c, 'summonspell'));
    if (muster && p.energy >= 7) return put(muster, (tgtTower.alive ? tgtTower : kingOf(foe)).x, tl - 0.5);
    const siege = opts.find(o => has(o.c, 'siege'));
    if (siege) return put(siege, lx < 9 ? 4.5 : 13.5, 13.2);
    const win = opts.find(o => has(o.c, 'win') || has(o.c, 'tank'));
    if (win) return put(win, lx + rand(-0.6, 0.6), win.k === 'golem' ? 3.5 : 13.8);
    const champ = opts.find(o => o.c.champion);
    if (champ) return put(champ, lx, 12.5);
    const bldg = opts.find(o => o.c.type === 'building' && has(o.c, 'spawner'));
    if (bldg) return put(bldg, lx < 9 ? 6 : 12, 11.5);
    const troops = opts.filter(o => o.c.type === 'troop' && !o.c.anywhere).sort((a, b) => b.c.hp * (b.c.count || 1) - a.c.hp * (a.c.count || 1));
    if (troops.length && p.energy >= 9.6) {
      const o = troops[0];
      return put(o, lx + rand(-0.8, 0.8), has(o.c, 'ranged') ? 6.5 : 12.5);
    }
  }
}

function chooseDefense(opts, prof, leadL) {
  let best = null, bs = 0;
  for (const o of opts) {
    const c = o.c; let s = 2;
    if (c.type === 'spell') {
      if (has(c, 'bigspell')) s = prof.value >= 5 ? 5 : -9;
      else if (has(c, 'smallspell')) s = (prof.swarm >= 3 && !(o.k === 'gale' && prof.airOnly)) ? 6 : -9;
      else if (has(c, 'freeze')) s = prof.value >= 7 ? 4 : -9;
      else if (has(c, 'pullspell')) s = prof.bldgOnly && leadL < 13 ? 5 : -9;
      else s = -9;
    } else {
      if (c.bldg || c.anywhere || has(c, 'siege')) s -= 12;  // win conditions don't defend
      if (prof.air && !c.hitsAir && c.type !== 'building') s -= prof.airOnly ? 12 : 3;
      if (prof.airOnly && c.type === 'building' && !c.hitsAir) s -= 12;
      if (has(c, 'splash') && prof.swarm >= 2) s += 4;
      if (has(c, 'swarm') && prof.swarm >= 3) s -= 3;
      if ((has(c, 'dps') || has(c, 'swarm')) && prof.tank > 1800) s += 4;
      if (c.type === 'building' && prof.tank > 1800) s += 3;
      if (has(c, 'tanky') || c.champion) s += 1.5;
      if (has(c, 'cycle')) s += prof.hp < 600 ? 2 : -1;
      if (has(c, 'support')) s -= 1;
    }
    s -= o.cost * 0.45;
    s += rand(0, 1.2);
    if (s > bs) { bs = s; best = o; }
  }
  return best;
}

// returns [x, localY]
function defensePos(o, lead, L) {
  const c = o.c;
  if (c.type === 'spell') return [lead.x, L - lead.speed * 0.7];
  if (c.type === 'building') return [clamp(9 + (lead.x - 9) * 0.25, 6, 12), 10];
  if (has(c, 'ranged') || (has(c, 'splash') && c.proj)) return [clamp(lead.x + (9 - lead.x) * 0.25, 1, 17), clamp(L - 5, 2.5, RT - 0.8)];
  if (L > RB) return [nearestBridge(lead.x), 13.5];  // meet it at the bridge
  return [lead.x + rand(-0.5, 0.5), clamp(L - 1.6, 1.5, RT - 0.8)];
}
