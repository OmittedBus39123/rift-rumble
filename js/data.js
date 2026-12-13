'use strict';
// ============================================================
//  Rift Rumble — game data: arena, cards, modifiers, decks
// ============================================================
const W = 18, H = 32, RT = 15, RB = 17, BRIDGES = [3.5, 14.5];

// Stat notes: hp/dmg per unit, hs = seconds between hits, range/size/speed in tiles.
// type: troop | building | spell. bldg = only targets buildings. hitsAir = can hit flyers.
const CARDS = {
  squire: { name:'Squire', icon:'🛡️', cost:3, type:'troop', roles:['melee','tanky'],
    hp:1450, dmg:170, hs:1.2, range:0.6, speed:1.0, size:0.45,
    desc:'Sturdy sword fighter. A reliable all-rounder for defense and counter-pushes.' },
  slingers: { name:'Slingers', icon:'🏹', cost:3, type:'troop', roles:['ranged','antiair'], count:2,
    hp:330, dmg:105, hs:1.0, range:5, speed:1.0, size:0.35, proj:true, hitsAir:true,
    desc:'A pair of ranged fighters that hit air and ground.' },
  golem: { name:'Stone Golem', icon:'🗿', cost:5, type:'troop', roles:['tank','win'],
    hp:3900, dmg:240, hs:1.5, range:0.8, speed:0.75, size:0.75, bldg:true, heavy:true, deathDmg:{ r:2, dmg:270 },
    desc:'Huge, slow tank that only attacks buildings. Bursts apart when destroyed, damaging everything nearby.' },
  swarm: { name:'Swarmlings', icon:'🐝', cost:3, type:'troop', roles:['swarm','antiair','dps'], count:4,
    hp:120, dmg:90, hs:1.0, range:0.5, speed:1.5, size:0.28, air:true, hitsAir:true,
    desc:'Four fast flyers that shred tanks. Any splash wipes them.' },
  mage: { name:'Sparkmage', icon:'🧙', cost:4, type:'troop', roles:['splash','antiair','ranged'],
    hp:640, dmg:220, hs:1.4, range:5, speed:1.0, size:0.42, proj:true, splash:1.3, hitsAir:true,
    desc:'Ranged splash caster. Melts groups on the ground and in the air.' },
  ram: { name:'Ram Rider', icon:'🐏', cost:4, type:'troop', roles:['win'],
    hp:1500, dmg:290, hs:1.5, range:0.6, speed:1.5, size:0.5, bldg:true,
    desc:'Fast rider that goes straight for buildings.' },
  brute: { name:'Bramble Brute', icon:'🌳', cost:4, type:'troop', roles:['splash','tanky','melee'],
    hp:1900, dmg:210, hs:1.5, range:0.6, speed:1.0, size:0.55, cleave:1.1, cleaveSelf:true,
    desc:'Spins its branch arms, hitting every ground enemy all around it.' },
  wisp: { name:'Ember Wisp', icon:'🔥', cost:1, type:'troop', roles:['splash','cycle','antiair'],
    hp:190, dmg:230, hs:1.0, range:2, speed:2.0, size:0.25, air:true, hitsAir:true, kamikaze:true, splash:1.4,
    desc:'Zips at the nearest enemy and bursts in a small blast.' },
  imps: { name:'Pebble Imps', icon:'👺', cost:1, type:'troop', roles:['swarm','cycle','dps'], count:3,
    hp:90, dmg:90, hs:1.0, range:0.5, speed:1.5, size:0.25,
    desc:'Three tiny melee imps. Cheap distraction and cycle.' },
  drake: { name:'Ember Drake', icon:'🐉', cost:4, type:'troop', roles:['splash','antiair','air'],
    hp:1150, dmg:160, hs:1.5, range:3.5, speed:1.5, size:0.5, air:true, hitsAir:true, proj:true, splash:1.2,
    desc:'Flying splash attacker, tough enough to tank a tower for a while.' },
  longbow: { name:'Longbow Sentinel', icon:'🎯', cost:4, type:'troop', roles:['ranged','antiair','dps'],
    hp:740, dmg:220, hs:1.1, range:6.5, speed:1.0, size:0.42, proj:true, hitsAir:true,
    desc:'Long-range single-target shooter. Hits air and ground.' },
  bastion: { name:'Bastion Guard', icon:'⚔️', cost:3, type:'troop', roles:['melee','tanky'],
    hp:850, shield:650, dmg:150, hs:1.1, range:1.2, speed:1.0, size:0.48, cleave:0.9,
    desc:'Spear fighter whose sweeping strikes hit everything around its target. Its shield soaks damage before its health.' },
  shade: { name:'Shade', icon:'🥷', cost:3, type:'troop', roles:['dps','melee'],
    hp:900, dmg:220, hs:1.1, range:0.6, speed:1.5, size:0.42, dash:{ min:2.5, max:6 }, dashMul:1.6,
    desc:'Dashes onto enemies 2.5–6 tiles away for a big hit. Untouchable mid-dash.' },
  turret: { name:'Arrow Turret', icon:'🗼', cost:3, type:'building', roles:['building','antiair','defense'],
    hp:1150, dmg:95, hs:0.8, range:7, size:0.9, hitsAir:true, proj:true, life:30,
    desc:'Defensive building. Lures building-hunters and shoots air and ground. Lasts 30s.' },
  burrow: { name:'Imp Burrow', icon:'🕳️', cost:4, type:'building', roles:['building','spawner'],
    hp:900, dmg:0, size:0.9, life:35, spawn:{ key:'imps', n:2, every:6, first:1 }, deathSpawn:{ key:'imps', n:1 },
    desc:'Spawns 2 Pebble Imps every 6 seconds. Lasts 35s.' },
  firebolt: { name:'Firebolt', icon:'☄️', cost:4, type:'spell', roles:['bigspell'],
    radius:2.5, dmg:690, towerMul:0.3, kb:0.8, desc:'Heavy fire blast. Knocks back light troops.' },
  thunder: { name:'Thunderstrike', icon:'⚡', cost:4, type:'spell', roles:['bigspell'],
    radius:3.2, dmg:420, towerMul:0.3, strikes:3, stun:0.5,
    desc:'Three lightning strikes hit the toughest enemies in the area one after another, stunning each briefly. Never hits the same target twice if there are others.' },
  hellfire: { name:'Hellfire', icon:'🌋', cost:4, type:'spell', roles:['bigspell'],
    radius:2.8, pool:1600, towerMul:0.35,
    desc:'1600 fire damage split evenly between every enemy in the area. One target takes it all; a crowd shares it.' },
  frost: { name:'Frost Pulse', icon:'❄️', cost:3, type:'spell', roles:['freeze'],
    radius:3, dmg:110, towerMul:0.3, freeze:2.5, desc:'Freezes every enemy in the area for 2.5s, towers included.' },
  gale: { name:'Gale', icon:'🌬️', cost:2, type:'spell', roles:['smallspell'],
    radius:2.6, dmg:250, towerMul:0.3, kb:1.8, desc:'A gust that blasts ground troops backwards.' },
  volley: { name:'Thorn Volley', icon:'🌵', cost:3, type:'spell', roles:['smallspell'],
    radius:3.2, dmg:125, towerMul:0.3, waves:3, desc:'Three waves of thorns. Clears swarms, even flying ones.' },
  rally: { name:'Rally Horn', icon:'📯', cost:2, type:'spell', roles:['buff'],
    radius:4, rallyDur:6, rallyDmg:1, desc:'Allies in the area move and attack 35% faster for 6s.' },
  mender: { name:'Grove Mender', icon:'🌿', cost:4, type:'troop', roles:['support','ranged'],
    hp:800, dmg:70, hs:1.2, range:4.5, speed:1.0, size:0.42, proj:true, hitsAir:true, heal:{ r:3.2, amt:90, every:1 },
    desc:'Heals nearby allies for 90 every second and lobs seeds at enemies.' },
  crucible: { name:'Crucible', icon:'🫕', cost:4, type:'troop', roles:['dps','antiair'],
    hp:1000, dmg:45, hs:0.4, range:5, speed:1.0, size:0.48, hitsAir:true, beam:true, ramp:true,
    desc:'A heat beam that gets hotter the longer it holds one target: 2.5× after 2s, 5× after 4s.' },
  tunneler: { name:'Tunneler', icon:'⛏️', cost:4, type:'troop', roles:['win','anywhere'],
    hp:1100, dmg:180, hs:1.1, range:0.6, speed:1.2, size:0.45, anywhere:true, tunnelSpeed:3,
    desc:'Digs out from your King tower and pops up anywhere on the map. Untargetable underground.' },
  catapult: { name:'Catapult', icon:'🏗️', cost:6, type:'building', roles:['siege','building'],
    hp:1200, dmg:240, hs:2.6, range:11, size:0.9, bldg:true, proj:true, lob:true, life:40, splash:2.0,
    desc:'Siege engine that lobs boulders from 11 tiles away, splashing everything where they land. Place it near the river.' },
  kite: { name:'Kite Bomber', icon:'🪁', cost:5, type:'troop', roles:['win','air'],
    hp:1500, dmg:280, hs:2.0, range:0.5, speed:1.0, size:0.55, air:true, bldg:true, deathDmg:{ r:2, dmg:450 },
    desc:'Flying bomber that only attacks buildings. Drops its payload when shot down.' },
  undertow: { name:'Undertow', icon:'🌊', cost:2, type:'spell', roles:['pullspell'],
    radius:2.2, dmg:60, towerMul:0.3, pull:3, desc:'Drags ground enemies 3 tiles back toward your side.' },
  muster: { name:'Muster', icon:'🚩', cost:4, type:'spell', roles:['summonspell'],
    radius:2.5, summon:{ key:'militia', n:5, gap:0.45 }, desc:'Calls 5 Militia anywhere on the map, one after another.' },
  troll: { name:'Cleaver Troll', icon:'🪓', cost:7, type:'troop', roles:['tank','dps','melee'],
    hp:3000, dmg:620, hs:1.8, range:0.8, speed:0.75, size:0.65, heavy:true, leapSlam:{ min:3, max:4.5, r:0.9, dmg:620, useDmg:true },
    desc:'A slow, hulking troll whose huge cleaver deals massive damage to one target. Leaps cleaver-first onto enemies 3–4.5 tiles away.' },
  abastion: { name:'Armored Bastion', icon:'🦾', cost:7, type:'troop', roles:['tank','splash','melee'],
    hp:3300, dmg:230, hs:1.7, range:0.8, speed:1.0, size:0.7, cleave:1.3, heavy:true,
    leapSlam:{ min:3.5, max:5, r:2.0, dmg:360 }, deploySlam:{ r:2.2, dmg:300 },
    desc:'A towering armored brawler. Slams the ground when deployed and leaps onto enemies 3.5–5 tiles away for a crushing area hit.' },
  impot: { name:'Imp Pot', icon:'🏺', cost:3, type:'spell', roles:['summonspell','win'],
    radius:1.3, potN:3, desc:'Launches a clay pot anywhere on the map. It shatters and drops 3 Pebble Imps on the spot.' },
  tinker: { name:'Tinker', icon:'🔧', cost:5, type:'troop', roles:['spawner','ranged','support','antiair'],
    hp:760, dmg:85, hs:1.1, range:5, speed:1.0, size:0.42, proj:true, hitsAir:true, splash:1.0,
    spawn:{ key:'critter', n:3, every:6, first:1 },
    desc:'An inventor who throws splashing sparks and builds a batch of 3 Clockwork Critters every 6 seconds.' },
  skyblade: { name:'Skyblade', icon:'🗡️', cost:4, type:'troop', roles:['champion','melee','dps'], champion:true,
    hp:1600, dmg:200, hs:1.0, range:0.7, speed:1.5, size:0.48, whirlDur:2.5,
    ability:{ name:'Whirlwind', icon:'🌀', cost:1, cd:12, desc:'Spins for 2.5s, hitting everything around her and ignoring knockback.' },
    desc:'Champion duelist with the Whirlwind ability. Only one champion per deck.' },
  hexwarden: { name:'Hexwarden', icon:'🔮', cost:5, type:'troop', roles:['champion','ranged','splash','antiair'], champion:true,
    hp:1400, dmg:150, hs:1.3, range:5, speed:1.0, size:0.48, proj:true, splash:1.0, hitsAir:true, aegis:400,
    ability:{ name:'Aegis', icon:'🛡️', cost:2, cd:15, desc:'Gives every nearby ally, and herself, a 400-point shield.' },
    desc:'Champion spellcaster with the Aegis ability. Only one champion per deck.' },
};

// Units that only appear through other cards or modifiers
const EXTRA = {
  golemite: { name:'Golemite', icon:'🪨', type:'troop', hp:900, dmg:110, hs:1.2, range:0.6, speed:0.9, size:0.45, bldg:true, deathDmg:{ r:1.5, dmg:90 } },
  sapling:  { name:'Sapling', icon:'🌱', type:'troop', hp:650, dmg:90, hs:1.3, range:0.6, speed:1.2, size:0.4, cleave:0.8, cleaveSelf:true },
  pothive:  { name:'Bottomless Pot', icon:'🏺', type:'building', hp:450, dmg:0, size:0.55, life:4, spawn:{ key:'imps', n:1, every:1, first:0.6 } },
  critter:  { name:'Clockwork Critter', icon:'⚙️', type:'troop', hp:110, dmg:70, hs:1.0, range:0.5, speed:1.5, size:0.28 },
  militia:  { name:'Militia', icon:'🪖', type:'troop', hp:340, dmg:95, hs:1.1, range:0.6, speed:1.2, size:0.38 },
  banner:   { name:'War Banner', icon:'🚩', type:'building', hp:500, dmg:0, size:0.6, life:8, rageAura:{ r:3.5 } },
};

// ============================================================
//  Modifiers: Common = stat boost, Rare = new mechanic, Epic = transformation
// ============================================================
const RARITY = {
  common: { label:'COMMON', col:'#5fc8ff', rank:1 },
  rare:   { label:'RARE',   col:'#ffa53d', rank:2 },
  epic:   { label:'EPIC',   col:'#c86bff', rank:3 },
};
const RARITIES = ['common', 'rare', 'epic'];
const m = (name, desc, fx) => ({ name, desc, fx });

const MODS = {
  squire: {
    common: m('Thick Armor', '+35% hitpoints', s => { s.hp *= 1.35; }),
    rare:   m('Cleave', 'Swings hit every ground enemy around the target', s => { s.cleave = 1.0; }),
    epic:   m('Shield Wall', 'Deploys a squad of 3 Squires (55% health each)', s => { s.count = 3; s.hp *= 0.55; s.size *= 0.9; }),
  },
  slingers: {
    common: m('Quick Draw', 'Shoots 50% faster', s => { s.hs *= 0.66; }),
    rare:   m('Ricochet', 'Stones splash nearby enemies', s => { s.splash = 1.0; }),
    epic:   m('Stone Storm', '3 Slingers with splash shots and +1 range', s => { s.count = 3; s.splash = 1.0; s.range += 1; }),
  },
  golem: {
    common: m('Bedrock', '+25% hitpoints', s => { s.hp *= 1.25; }),
    rare:   m('Shatter', 'Bursts on death and splits into 2 Golemites', s => { s.deathDmg = { r:2.5, dmg:300 }; s.deathSpawn = { key:'golemite', n:2 }; }),
    epic:   m('Titan', 'Giant-sized: +70% health and every stomp hits an area', s => { s.size *= 1.35; s.hp *= 1.7; s.dmg *= 1.2; s.speed *= 0.85; s.cleave = 1.6; }),
  },
  swarm: {
    common: m('Big Brood', '+2 Swarmlings', s => { s.count += 2; }),
    rare:   m('Venom', 'Stings slow enemies for 1.2s', s => { s.slowOnHit = 1.2; }),
    epic:   m('Living Hive', 'Becomes a hive that spawns a Swarmling every second for 12s',
      s => { Object.assign(s, { type:'building', icon:'🍯', hp:800, dmg:0, life:12, size:0.7, count:1, air:false, spawn:{ key:'swarm', n:1, every:1.0, first:0.4 } }); }),
  },
  mage: {
    common: m('Overcharge', '+25% damage', s => { s.dmg *= 1.25; }),
    rare:   m('Chain Spark', 'Each blast arcs to 2 more enemies', s => { s.chain = 2; }),
    epic:   m('Storm Caller', 'Every 4s also calls lightning on the toughest enemy nearby', s => { s.storm = true; }),
  },
  ram: {
    common: m('Iron Horns', '+30% damage', s => { s.dmg *= 1.3; }),
    rare:   m('Charge', 'Speeds up after a short run, first hit deals double', s => { s.charge = true; }),
    epic:   m('Stampede', 'Deploys 3 Ram Riders (50% health each)', s => { s.count = 3; s.hp *= 0.5; s.size *= 0.85; }),
  },
  brute: {
    common: m('Thicket', '+30% hitpoints', s => { s.hp *= 1.3; }),
    rare:   m('Thorn Hide', 'Melee attackers take 35% of their damage back', s => { s.thorns = 0.35; }),
    epic:   m('Splitroot', 'When it falls, 2 Saplings sprout and keep fighting', s => { s.deathSpawn = { key:'sapling', n:2 }; }),
  },
  wisp: {
    common: m('Bigger Bang', '+40% damage', s => { s.dmg *= 1.4; }),
    rare:   m('Twin Flame', 'Deploys 2 Wisps', s => { s.count = 2; }),
    epic:   m('Inferno', 'The blast leaves burning ground for 3s', s => { s.deathZone = { r:1.6, dps:90, t:3 }; }),
  },
  imps: {
    common: m('Gang Up', '+2 Imps', s => { s.count += 2; }),
    rare:   m('Pickpockets', 'Each hit on a tower steals 0.15 energy for you', s => { s.towerEnergy = 0.15; }),
    epic:   m('Powder Imps', 'Each Imp explodes when it dies', s => { s.deathDmg = { r:1.1, dmg:110 }; }),
  },
  drake: {
    common: m('Thick Scales', '+25% hitpoints', s => { s.hp *= 1.25; }),
    rare:   m('Wildfire', 'Hits set targets on fire for 3s', s => { s.burnOnHit = { dps:45, t:3 }; }),
    epic:   m('Elder Drake', 'Much larger: +80% health, +40% damage, wider blasts',
      s => { s.size *= 1.4; s.hp *= 1.8; s.dmg *= 1.4; s.splash = 1.8; s.speed *= 0.8; }),
  },
  longbow: {
    common: m('Eagle Eye', '+1.5 range', s => { s.range += 1.5; }),
    rare:   m('Piercing Arrow', 'Arrows pass through every enemy in a line', s => { s.pierce = true; }),
    epic:   m('Triple Shot', 'Fires at 3 targets at once', s => { s.multishot = 3; }),
  },
  bastion: {
    common: m('Tower Shield', '+60% shield', s => { s.shield *= 1.6; }),
    rare:   m('Shield Bash', 'Hits stun the target for 0.6s', s => { s.stunOnHit = 0.6; }),
    epic:   m('Phalanx', 'Deploys 3 Guards (50% health and shield)', s => { s.count = 3; s.hp *= 0.5; s.shield *= 0.5; s.size *= 0.9; }),
  },
  shade: {
    common: m('Sharpened', '+25% damage', s => { s.dmg *= 1.25; }),
    rare:   m('Shadowstep', 'Dash hits deal triple damage', s => { s.dashMul = 3; }),
    epic:   m('Wraith', 'Invisible and untargetable until its first attack', s => { s.stealth = true; }),
  },
  turret: {
    common: m('Reinforced', '+40% health and lasts 10s longer', s => { s.hp *= 1.4; s.life += 10; }),
    rare:   m('Twin Bolts', 'Fires at 2 targets at once', s => { s.multishot = 2; }),
    epic:   m('Ballista', 'Huge range, piercing bolts, 2.5× damage, slower shots',
      s => { s.range = 9.5; s.dmg *= 2.5; s.hs *= 1.8; s.pierce = true; }),
  },
  burrow: {
    common: m('Deep Tunnels', 'Lasts 15s longer', s => { s.life += 15; }),
    rare:   m('Fast Breeding', 'Spawns every 4s instead of 6s', s => { s.spawn.every = 4; }),
    epic:   m('Imp Fortress', 'Also fires at enemies, air and ground', s => { s.dmg = 80; s.hs = 1.0; s.range = 5.5; s.hitsAir = true; s.proj = true; }),
  },
  firebolt: {
    common: m('Hotter Fire', '+25% damage', s => { s.dmg *= 1.25; }),
    rare:   m('Scorched Earth', 'Leaves burning ground for 4s', s => { s.burnZone = { dps:70, t:4 }; }),
    epic:   m('Meteor Barrage', 'Fires 3 bolts in a cluster', s => { s.cluster = true; }),
  },
  frost: {
    common: m('Deep Freeze', 'Freeze lasts 1.5s longer', s => { s.freeze += 1.5; }),
    rare:   m('Wide Pulse', '+1.5 radius', s => { s.radius += 1.5; }),
    epic:   m('Frostbite', 'Frozen enemies take +60% damage', s => { s.brittle = true; }),
  },
  gale: {
    common: m('Stronger Winds', '+20% damage and much stronger knockback', s => { s.dmg *= 1.2; s.kb *= 1.6; }),
    rare:   m('Twister', 'Pulls enemies together and stuns them for 1s', s => { s.pull = true; }),
    epic:   m('Cyclone', 'A rolling cyclone that sweeps 9 tiles forward', s => { s.cyclone = true; }),
  },
  thunder: {
    common: m('Overcharge', '+15% damage per strike', s => { s.dmg *= 1.15; }),
    rare:   m('Chain Lightning', 'Each strike arcs to a nearby enemy for 50% damage', s => { s.chain = true; }),
    epic:   m('Thunderstorm', '5 strikes and a 25% wider area', s => { s.strikes = 5; s.radius *= 1.25; }),
  },
  hellfire: {
    common: m('Kindling', '+15% total damage', s => { s.pool *= 1.15; }),
    rare:   m('Scorched Earth', 'Leaves the ground burning for 4s', s => { s.burnZone = { dps: 90, t: 4 }; }),
    epic:   m('Overflow', 'Damage left over after a kill passes on to the survivors', s => { s.overflow = true; }),
  },
  volley: {
    common: m('More Thorns', '+1 wave', s => { s.waves += 1; }),
    rare:   m('Barbed', 'Each wave slows enemies for 3s', s => { s.slow = 3; }),
    epic:   m('Thorn Garden', 'Leaves a thorn patch that hurts and slows for 6s', s => { s.thornZone = { dps:55, t:6 }; }),
  },
  rally: {
    common: m('Long Rally', 'Lasts 3s longer', s => { s.rallyDur += 3; }),
    rare:   m('Battle Hymn', 'Also gives +40% damage', s => { s.rallyDmg = 1.4; }),
    epic:   m('Reinforcements', 'Also drops 3 Pebble Imps', s => { s.rallySpawn = 3; }),
  },
  mender: {
    common: m('Lush Growth', 'Heals 30% more', s => { s.heal.amt *= 1.3; }),
    rare:   m('Purify', 'Healing also clears slows, burns and stuns', s => { s.heal.purify = true; }),
    epic:   m('Grove Spirit', 'When it falls, leaves a healing grove for 6s', s => { s.deathZone = { r:3, heal:110, t:6 }; }),
  },
  crucible: {
    common: m('Firebrick', '+25% hitpoints', s => { s.hp *= 1.25; }),
    rare:   m('Overheat', 'Heats up twice as fast', s => { s.rampFast = true; }),
    epic:   m('Meltdown', 'Explodes for 450 damage when destroyed', s => { s.deathDmg = { r:2.5, dmg:450 }; }),
  },
  tunneler: {
    common: m('Quick Dig', 'Digs 60% faster and +20% hitpoints', s => { s.tunnelSpeed *= 1.6; s.hp *= 1.2; }),
    rare:   m('Ambush', 'Stuns nearby enemies for 1.5s when it surfaces', s => { s.ambush = 1.5; }),
    epic:   m('Tunnel Crew', 'Surfaces with 3 Pebble Imps', s => { s.crew = 3; }),
  },
  catapult: {
    common: m('Long Arm', '+1.5 range', s => { s.range += 1.5; }),
    rare:   m('Firebombs', 'Boulders leave burning ground for 3s', s => { s.burnShot = { r:1.5, dps:60, t:3 }; }),
    epic:   m('Trebuchet', 'Also hits ground troops, with 1.8-tile splash', s => { s.bldg = false; s.splash = 1.8; }),
  },
  kite: {
    common: m('Reinforced Frame', '+25% hitpoints', s => { s.hp *= 1.25; }),
    rare:   m('Heavy Payload', 'Its death bomb is twice as strong', s => { s.deathDmg.dmg *= 2; }),
    epic:   m('Bomb Bay', 'Drops a bomb every 2.5s while flying', s => { s.bombEvery = 2.5; }),
  },
  undertow: {
    common: m('Strong Current', 'Pulls 4.5 tiles', s => { s.pull = 4.5; }),
    rare:   m('Waterspout', 'Also pulls flying enemies', s => { s.hitAirToo = true; }),
    epic:   m('Riptide', 'Deals 250 damage and stuns for 1.5s', s => { s.dmg = 250; s.stun = 1.5; }),
  },
  muster: {
    common: m('Levy', '+2 Militia', s => { s.summon.n += 2; }),
    rare:   m('Veterans', 'Militia have +50% health', s => { s.summonHp = 1.5; }),
    epic:   m('War Banner', 'Also plants a banner that keeps nearby allies raged for 8s', s => { s.banner = true; }),
  },
  troll: {
    common: m('Whetstone', '+20% damage', s => { s.dmg *= 1.2; }),
    rare:   m('Bloodlust', 'Each kill heals 25% health and gives a 4s speed boost', s => { s.bloodlust = true; }),
    epic:   m('Executioner', 'Triple damage against anything below 30% health', s => { s.execute = true; }),
  },
  abastion: {
    common: m('Reinforced Plating', '+25% hitpoints', s => { s.hp *= 1.25; }),
    rare:   m('Aftershock', 'Every slam sends a second, wider quake half a second later', s => { s.aftershock = true; }),
    epic:   m('Meteor Drop', 'Leaps up to 7 tiles, slams 50% wider and stuns for 0.8s', s => { s.leapSlam.max = 7; s.leapSlam.r *= 1.5; s.deploySlam.r *= 1.5; s.slamStun = 0.8; }),
  },
  impot: {
    common: m('Bigger Pot', 'Drops 4 Imps', s => { s.potN = 4; }),
    rare:   m('Smoke Pot', 'The landing deals 120 damage and stuns nearby enemies for 1s', s => { s.potStun = true; }),
    epic:   m('Bottomless Pot', 'The broken pot stays and spits out an Imp every second for 4s', s => { s.potHive = true; }),
  },
  tinker: {
    common: m('Bigger Batches', '4 Critters per batch, each with +50% health', s => { s.spawn.n = 4; s.spawn.extra = { hpMul: 1.5 }; }),
    rare:   m('Replicators', 'Critters may build a copy of themselves when they land a hit', s => { s.spawn.extra = { replicate: 0.35 }; }),
    epic:   m('Spring Bombs', 'Critters launch themselves at enemies up to 4 tiles away and explode', s => { s.spawn.extra = { leap: true }; }),
  },
  skyblade: {
    common: m('Honed Edge', '+25% damage', s => { s.dmg *= 1.25; }),
    rare:   m('Long Spin', 'Whirlwind lasts 4s', s => { s.whirlDur = 4; }),
    epic:   m('Gale Step', 'Whirlwind pulls enemies in and she moves 50% faster while spinning', s => { s.galeStep = true; }),
  },
  hexwarden: {
    common: m('Runed Robes', '+30% hitpoints', s => { s.hp *= 1.3; }),
    rare:   m('Greater Aegis', 'Shields are 700 instead of 400', s => { s.aegis = 700; }),
    epic:   m('Hex Nova', 'Aegis also stuns enemies within 4 tiles for 1.2s', s => { s.nova = 1.2; }),
  },
};
// Draft rarity odds [common, rare, epic]; later drafts roll higher
const DRAFT_WEIGHTS = [[0.6, 0.3, 0.1], [0.3, 0.45, 0.25], [0, 0.55, 0.45]];

// ============================================================
//  Arena twists (Chaos Mode)
// ============================================================
const TWISTS = [
  { id:'storm',  icon:'⚡', name:'ENERGY STORM',   desc:'Energy flows 3× faster!' },
  { id:'giant',  icon:'🍄', name:'GIANT GROWTH',   desc:'New troops come out huge and tough' },
  { id:'meteor', icon:'☄️', name:'METEOR SHOWER',  desc:'Rocks fall. Nobody is safe.' },
  { id:'hyper',  icon:'💨', name:'HYPER SPEED',    desc:'Everything moves and swings faster' },
  { id:'rain',   icon:'🎁', name:'TROOP RAIN',     desc:'Free troops drop in for both sides' },
  { id:'mirror', icon:'🪞', name:'MIRROR MADNESS', desc:'Every troop gets a mirrored twin' },
  { id:'cheap',  icon:'🏷️', name:'CLEARANCE SALE', desc:'Every card costs 1 energy' },
  { id:'tiny',   icon:'🐜', name:'TINY TROUBLE',   desc:'Troops come out tiny… but twice as many' },
  { id:'turret', icon:'🏰', name:'TOWER TANTRUM',  desc:'Towers fire 3× faster' },
];
const TWIST_DUR = 10, TWIST_GAP = 20;

// ============================================================
//  Preset decks and AI difficulty
// ============================================================
const PRESETS = [
  { name:'Golem Beatdown', cards:['golem','mage','swarm','squire','slingers','firebolt','gale','wisp'] },
  { name:'Ram Cycle',      cards:['ram','shade','imps','slingers','drake','frost','volley','turret'] },
  { name:'Fortress',       cards:['burrow','turret','longbow','bastion','brute','firebolt','gale','swarm'] },
  { name:'Sky Storm',      cards:['drake','swarm','wisp','mage','golem','rally','volley','longbow'] },
  { name:'Siege Line',     cards:['catapult','turret','longbow','bastion','undertow','firebolt','imps','hexwarden'] },
  { name:'Dig & Bomb',     cards:['tunneler','kite','skyblade','mender','swarm','volley','wisp','frost'] },
  { name:'Wind-Up Workshop', cards:['tinker','golem','impot','volley','gale','squire','turret','skyblade'] },
  { name:'Heat Wave',      cards:['crucible','muster','squire','slingers','gale','firebolt','imps','skyblade'] },
];
const isChampion = k => !!(CARDS[k] && CARDS[k].champion);
const validDeck = d => Array.isArray(d) && d.length === 8 && new Set(d).size === 8 && d.every(k => CARDS[k]) && d.filter(isChampion).length <= 1;
const aiDeck = () => pick(PRESETS).cards.slice();
const DIFF = {
  easy:   { think:1.6, pushAt:9.8, react:0.55, label:'Easy' },
  normal: { think:0.9, pushAt:8.8, react:0.85, label:'Normal' },
  hard:   { think:0.45, pushAt:7.5, react:1.0, label:'Hard' },
};
