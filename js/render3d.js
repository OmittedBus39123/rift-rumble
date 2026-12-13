'use strict';
// ============================================================
//  Rift Rumble — 3D renderer (three.js r128), cartoon style
//  Engine works in tiles: x 0..18, y 0..32. World = (x-9, height, y-16).
// ============================================================
const cv = document.getElementById('c');
const ov = document.getElementById('ov'), octx = ov.getContext('2d');
const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
// A very thin ink line, only on characters and towers
const outline = THREE.OutlineEffect ? new THREE.OutlineEffect(renderer, { defaultThickness: 0.0016, defaultColor: [0.12, 0.08, 0.14], defaultAlpha: 0.85 }) : null;

const scene = new THREE.Scene();
const SKY = new THREE.Color(0x9fd6f2), SKY_CHAOS = new THREE.Color(0xb9a2e6);
scene.background = SKY.clone();
scene.fog = new THREE.Fog(0x9fd6f2, 60, 130);
const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 300);
const CAM_EL = 56 * Math.PI / 180;
const camTarget = new THREE.Vector3(0, 0, 1);
const camHome = new THREE.Vector3();
let VW = 1, VH = 1, PR = 1;

const TEAMC = { blue: 0x3d7bff, red: 0xe5484d };
const TEAMLITE = { blue: 0x9fc4ff, red: 0xffb0b2 };
const TEAMBAR = { blue: '#6ea0ff', red: '#ff6b6e' };
const SKIN = 0xf6c9a4;
const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const wx = x => x - W / 2, wz = y => y - H / 2;
const myTeam = () => (S && S.players && S.players[S.me]) ? S.players[S.me].team : 'blue';
const meP = () => S.players[S.me];
const PI = Math.PI;

// ---------- Lights ----------
scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x6a8a4a, 0.55));
const sun = new THREE.DirectionalLight(0xfff1d6, 0.75);
sun.position.set(-10, 28, 12);
sun.castShadow = true;
{ const sm = matchMedia('(pointer: coarse)').matches ? 1024 : 2048; sun.shadow.mapSize.set(sm, sm); }   // lighter shadows on phones
Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 21, bottom: -21, near: 5, far: 80 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ---------- Materials & geometry helpers ----------
// Toon shading: three soft bands of light give the painted, cartoon look.
const GRAD = (() => { const d = new Uint8Array([90, 90, 90, 170, 170, 170, 255, 255, 255]); const t = new THREE.DataTexture(d, 3, 1, THREE.RGBFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; })();
const NO_OL = { visible: false };
function M(color, o = {}) {
  const { metalness, roughness, flatShading, outline: ol, ...rest } = o;
  const m = new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: GRAD }, rest));
  if (ol === false) m.userData.outlineParameters = NO_OL;
  return m;
}
const flat = m => { m.userData.outlineParameters = NO_OL; return m; };
const GEO = {}, CACHED = new Set();
const geo = (k, f) => GEO[k] || (GEO[k] = f(), CACHED.add(GEO[k]), GEO[k]);
const box = (w, h, d) => geo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const rbox = (w, h, d) => geo(`rb${w},${h},${d}`, () => { const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3); const p = g.attributes.position, v = new THREE.Vector3(); const hw = w / 2, hh = h / 2, hd = d / 2, r = Math.min(w, h, d) * 0.3; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const c = new THREE.Vector3(clamp(v.x, -hw + r, hw - r), clamp(v.y, -hh + r, hh - r), clamp(v.z, -hd + r, hd - r)); const dlt = v.clone().sub(c); if (dlt.length() > 0) dlt.setLength(r); p.setXYZ(i, c.x + dlt.x, c.y + dlt.y, c.z + dlt.z); } g.computeVertexNormals(); return g; });
const cyl = (rt, rb, h, s = 16) => geo(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const sph = (r, ws = 18, hs = 14) => geo(`s${r},${ws}`, () => new THREE.SphereGeometry(r, ws, hs));
const dome = (r, frac = 0.5) => geo(`d${r},${frac}`, () => new THREE.SphereGeometry(r, 18, 10, 0, PI * 2, 0, PI * frac));
const cone = (r, h, s = 16) => geo(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));
const tor = (r, t, arc = PI * 2) => geo(`t${r},${t},${arc}`, () => new THREE.TorusGeometry(r, t, 8, 20, arc));
const caps = (r, len) => geo(`cp${r},${len}`, () => { const g = new THREE.CylinderGeometry(r, r, len, 12, 1, true); const a = new THREE.SphereGeometry(r, 12, 8, 0, PI * 2, 0, PI / 2); a.translate(0, len / 2, 0); const b = new THREE.SphereGeometry(r, 12, 8, 0, PI * 2, PI / 2, PI / 2); b.translate(0, -len / 2, 0); return mergeGeos([g, a, b]); });
function mergeGeos(list) {
  const pos = [], nor = [], idx = []; let off = 0;
  for (const g0 of list) {
    const g = g0.index ? g0 : g0; const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off); else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); out.setIndex(idx);
  return out;
}
function mesh(g, m, x = 0, y = 0, z = 0, parent, shadow = true) {
  const o = new THREE.Mesh(g, m); o.position.set(x, y, z);
  o.castShadow = shadow; o.receiveShadow = true;
  if (parent) parent.add(o);
  return o;
}
// ---------- Draw-call merging ----------
// Parts that always move together and share a look are baked into one mesh, so the GPU
// draws a character in ~15 calls instead of ~60. Animated pivots are left untouched.
const _mv = new THREE.Vector3(), _mn = new THREE.Vector3(), _m3 = new THREE.Matrix3();
function mergeBaked(list) {
  const uv = list.every(([g]) => g.attributes.uv), vc = list.some(l => l[2]);
  const pos = [], nor = [], uvs = [], cols = [], idx = []; let off = 0;
  for (const [g, m, col] of list) {
    const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv;
    _m3.getNormalMatrix(m); const flip = m.determinant() < 0;
    for (let i = 0; i < p.count; i++) {
      _mv.fromBufferAttribute(p, i).applyMatrix4(m); pos.push(_mv.x, _mv.y, _mv.z);
      if (n) { _mn.fromBufferAttribute(n, i).applyMatrix3(_m3).normalize(); nor.push(_mn.x, _mn.y, _mn.z); } else nor.push(0, 1, 0);
      if (uv) uvs.push(t.getX(i), t.getY(i));
      if (vc) cols.push(col.r, col.g, col.b);
    }
    const tri = (a, b, c) => flip ? idx.push(a + off, c + off, b + off) : idx.push(a + off, b + off, c + off);
    if (g.index) for (let i = 0; i < g.index.count; i += 3) tri(g.index.getX(i), g.index.getX(i + 1), g.index.getX(i + 2));
    else for (let i = 0; i < p.count; i += 3) tri(i, i + 1, i + 2);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  if (uv) out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (vc) out.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  out.setIndex(idx); out.computeBoundingSphere();
  return out;
}
const matKey = m => [m.type, m.color ? m.color.getHex() : '', m.emissive ? m.emissive.getHex() : '', m.emissiveIntensity, m.transparent, m.opacity, m.side, m.blending, m.depthWrite, m.depthTest,
  m.map ? m.map.uuid : '', m.userData.outlineParameters === NO_OL ? 'no' : 'ol', m.vertexColors].join('|');
const mergeable = (o, keep) => o.isMesh && !o.isSkinnedMesh && !keep.has(o) && o.children.length === 0 && o.visible && !Array.isArray(o.material) && o.geometry && o.geometry.attributes.position && !o.morphTargetInfluences;
// merge sibling meshes under every node of a model (local space, so pivots still animate).
// Plain painted parts of ANY colour on the same joint become one mesh with baked vertex colours.
const plainMat = m => m.type === 'MeshToonMaterial' && !m.map && !m.transparent && m.opacity === 1 && !m.vertexColors &&
  (!m.emissive || m.emissive.getHex() === 0) && m.blending === THREE.NormalBlending && m.side === THREE.FrontSide;
function vcMat(outlined, mats) {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: GRAD });
  if (!outlined) m.userData.outlineParameters = NO_OL;
  mats.push(m); return m;
}
// merged shapes are cached per model, so placing a unit doesn't redo the work
const MERGE_CACHE = new Map();
function mergeTree(root, keep, mats, ck) {
  const nodes = []; root.traverse(o => nodes.push(o));
  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    const groups = new Map();
    for (const c of node.children) {
      if (!mergeable(c, keep)) continue;
      const m = c.material, ol = m.userData.outlineParameters !== NO_OL;
      const k = (plainMat(m) ? 'PLAIN|' + ol : matKey(m)) + '|' + c.castShadow + '|' + c.renderOrder;
      (groups.get(k) || groups.set(k, []).get(k)).push(c);
    }
    for (const [k, list] of groups) {
      const plain = k.startsWith('PLAIN|');
      if (list.length < 2) continue;
      const cid = ck ? ck + '|' + ni + '|' + list.length + '|' + k : null;
      let g = cid && MERGE_CACHE.get(cid);
      if (!g) {
        for (const c of list) c.updateMatrix();
        g = mergeBaked(list.map(c => [c.geometry, c.matrix, plain ? c.material.color : null]));
        if (cid) { MERGE_CACHE.set(cid, g); CACHED.add(g); }
      }
      const mat = plain ? vcMat(k.startsWith('PLAIN|true'), mats) : list[0].material;
      const m = new THREE.Mesh(g, mat); m.castShadow = list[0].castShadow; m.receiveShadow = true; m.renderOrder = list[0].renderOrder;
      for (const c of list) { node.remove(c); if (!CACHED.has(c.geometry)) c.geometry.dispose(); }
      node.add(m);
    }
  }
}
function rigKeep(R, keep = new Set()) {
  const grab = (v, d) => {
    if (!v || d > 2) return;
    if (v.isObject3D) { keep.add(v); return; }
    if (Array.isArray(v)) { v.forEach(x => grab(x, d + 1)); return; }
    if (typeof v === 'object' && v.group && v.mats) for (const k in v) if (k !== 'group' && k !== 'mats') grab(v[k], d + 1);   // a nested rig (riders)
  };
  for (const k in R) if (k !== 'group' && k !== 'mats') grab(R[k], 0);
  return keep;
}
function mergeRig(R, ck) { mergeTree(R.group, rigKeep(R), R.mats, ck); }
// bake everything static in the arena into one mesh per material (world space)
function mergeStaticScene(root, keep) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  root.traverse(o => {
    if (!mergeable(o, keep)) return;
    for (let p = o.parent; p && p !== root; p = p.parent) if (keep.has(p)) return;
    const k = o.material.uuid + '|' + o.castShadow + '|' + o.renderOrder;
    (groups.get(k) || groups.set(k, []).get(k)).push(o);
  });
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const g = mergeBaked(list.map(c => [c.geometry, c.matrixWorld]));
    const m = new THREE.Mesh(g, list[0].material); m.castShadow = list[0].castShadow; m.receiveShadow = true; m.renderOrder = list[0].renderOrder;
    for (const c of list) { c.parent.remove(c); if (!CACHED.has(c.geometry)) c.geometry.dispose(); }
    root.add(m);
  }
  // drop groups left empty
  const empty = []; root.traverse(o => { if (o !== root && o.type === 'Group' && o.children.length === 0) empty.push(o); });
  for (const o of empty) o.parent && o.parent.remove(o);
}
function canvasTex(w, h, paint) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
const hexStr = s => new THREE.Color(String(s).slice(0, 7));
let seed = 7; const srand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---------- Particle textures ----------
const GLOW = canvasTex(64, 64, g => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const STAR = canvasTex(64, 64, g => { g.translate(32, 32); g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 12 : 30, a = i / 10 * PI * 2 - PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fillStyle = '#fff'; g.fill(); });
const PUFF = canvasTex(64, 64, g => { for (const [x, y, r] of [[32, 36, 18], [20, 32, 13], [44, 32, 13], [28, 22, 12], [40, 23, 11]]) { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, PI * 2); g.fill(); } });

// ---------- Arena ----------
const arena = {};
function buildArena() {
  const TP = 32;
  const grassTex = (y0, rows) => canvasTex(W * TP, rows * TP, g => {
    for (let r = 0; r < rows; r++) for (let x = 0; x < W; x++) { g.fillStyle = (x + y0 + r) % 2 ? '#7ccb5a' : '#71c050'; g.fillRect(x * TP, r * TP, TP, TP); }
    for (let i = 0; i < rows * W * 6; i++) { // little grass tufts
      const x = Math.random() * W * TP, y = Math.random() * rows * TP;
      g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,200,0.12)' : 'rgba(0,60,0,0.12)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - 2, y - 5); g.moveTo(x, y); g.lineTo(x + 2, y - 5); g.stroke();
    }
    g.fillStyle = 'rgba(232,206,150,0.85)';
    for (const bx of BRIDGES) { const a = Math.max(y0, 3.5), b = Math.min(y0 + rows, 28.5); if (b > a) { g.beginPath(); g.roundRect ? g.roundRect((bx - 0.6) * TP, (a - y0) * TP, 1.2 * TP, (b - a) * TP, 10) : g.rect((bx - 0.6) * TP, (a - y0) * TP, 1.2 * TP, (b - a) * TP); g.fill(); } }
    g.fillStyle = 'rgba(185,176,156,0.9)';
    const plaza = (cx, cy, s) => { if (cy + s > y0 && cy - s < y0 + rows) { g.beginPath(); g.arc(cx * TP, (cy - y0) * TP, s * TP, 0, PI * 2); g.fill(); } };
    for (const [cx, cy] of [[3.5, 5.8], [14.5, 5.8], [3.5, 26.2], [14.5, 26.2]]) plaza(cx, cy, 1.8);
    plaza(9, 2.6, 2.4); plaza(9, 29.4, 2.4);
    g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 8; g.strokeRect(0, 0, W * TP, rows * TP);
  });
  const dirt = M(0x8a6240, { outline: false }), stone = M(0xb4b0a6, { outline: false }), cap = M(0xd0ccc0, { outline: false });
  for (const [y0, rows] of [[0, 15], [17, 15]]) {
    const zc = wz(y0 + rows / 2);
    const top = mesh(new THREE.PlaneGeometry(W, rows), flat(new THREE.MeshToonMaterial({ map: grassTex(y0, rows), gradientMap: GRAD })), 0, 0, zc, scene, false);
    top.rotation.x = -PI / 2;
    mesh(new THREE.BoxGeometry(W, 1.4, rows), dirt, 0, -0.71, zc, scene, false);
    for (const s of [-1, 1]) { mesh(new THREE.BoxGeometry(0.4, 0.55, rows), stone, s * (W / 2 + 0.2), 0.1, zc, scene); mesh(new THREE.BoxGeometry(0.55, 0.14, rows), cap, s * (W / 2 + 0.2), 0.43, zc, scene); }
  }
  for (const s of [-1, 1]) { mesh(new THREE.BoxGeometry(W + 0.8, 0.55, 0.4), stone, 0, 0.1, s * (H / 2 + 0.2), scene); mesh(new THREE.BoxGeometry(W + 0.95, 0.14, 0.55), cap, 0, 0.43, s * (H / 2 + 0.2), scene); }

  const waterTex = canvasTex(128, 64, g => {
    const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, '#3a9be6'); gr.addColorStop(0.5, '#4fb0f2'); gr.addColorStop(1, '#3a9be6');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 64);
    g.strokeStyle = 'rgba(230,248,255,0.7)'; g.lineWidth = 2.5; g.lineCap = 'round';
    for (let i = 0; i < 14; i++) { const x = Math.random() * 128, y = 6 + Math.random() * 52; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 8, y - 4, x + 16, y); g.stroke(); }
  });
  waterTex.wrapS = waterTex.wrapT = THREE.RepeatWrapping; waterTex.repeat.set(16, 1);
  const water = mesh(new THREE.PlaneGeometry(70, 2.2), flat(new THREE.MeshToonMaterial({ map: waterTex, gradientMap: GRAD })), 0, -0.3, 0, scene, false);
  water.rotation.x = -PI / 2;
  mesh(new THREE.BoxGeometry(70, 0.3, 2.2), M(0x1d5f8a, { outline: false }), 0, -0.75, 0, scene, false);
  arena.waterTex = waterTex;

  const plankA = M(0xb98049, { outline: false }), plankB = M(0xa87039, { outline: false }), beam = M(0x7a5230, { outline: false });
  for (const bx of BRIDGES) {
    const X = wx(bx);
    for (let i = 0; i < 8; i++) mesh(rbox(2.2, 0.14, 0.38), i % 2 ? plankA : plankB, X, 0.04, -1.45 + i * 0.415, scene);
    for (const s of [-1, 1]) {
      mesh(box(0.2, 0.25, 3.4), beam, X + s * 0.95, -0.12, 0, scene);
      for (let k = 0; k < 4; k++) { mesh(cyl(0.08, 0.09, 0.55, 8), beam, X + s * 1.1, 0.3, -1.5 + k, scene); mesh(sph(0.1, 10, 8), beam, X + s * 1.1, 0.6, -1.5 + k, scene); }
      mesh(rbox(0.12, 0.1, 3.3), plankA, X + s * 1.1, 0.55, 0, scene);
    }
  }

  const ground = mesh(new THREE.PlaneGeometry(220, 220), flat(M(0x66aa47)), 0, -0.32, 0, scene, false);
  ground.rotation.x = -PI / 2;
  const trunk = M(0x7a5232), leaves = [M(0x4fa03d), M(0x5fb447), M(0x3f8a34)], rockM = M(0x9a968e), flowerM = [M(0xffd34d), M(0xff8fb1), M(0xffffff), M(0x9fc4ff)], mush = M(0xe5484d), mushStem = M(0xf3ead6);
  seed = 11;
  for (let i = 0; i < 150; i++) {
    const x = (srand() - 0.5) * 70, z = (srand() - 0.5) * 90;
    if (Math.abs(x) < 10.6 && Math.abs(z) < 17.5) continue;
    if (Math.abs(z) < 1.6) continue;
    const r = srand();
    if (r < 0.5) {
      const t = new THREE.Group(); t.position.set(x, -0.32, z); t.scale.setScalar(0.8 + srand() * 0.8);
      mesh(cyl(0.16, 0.24, 1.4, 10), trunk, 0, 0.7, 0, t);
      mesh(sph(0.9), leaves[i % 3], 0, 1.9, 0, t); mesh(sph(0.62), leaves[(i + 1) % 3], 0.45, 2.45, 0.1, t); mesh(sph(0.55), leaves[(i + 2) % 3], -0.4, 2.35, -0.15, t);
      scene.add(t);
    } else if (r < 0.75) {
      const b = new THREE.Group(); b.position.set(x, -0.25, z);
      for (let j = 0; j < 3; j++) mesh(sph(0.35 + srand() * 0.2), leaves[(i + j) % 3], (srand() - 0.5) * 0.7, 0.1, (srand() - 0.5) * 0.5, b);
      scene.add(b);
    } else if (r < 0.87) {
      const k = mesh(sph(0.5, 12, 8), rockM, x, -0.15, z, scene); k.scale.set(1.2, 0.7, 1); k.rotation.y = srand() * 3;
    } else if (r < 0.94) {
      for (let j = 0; j < 6; j++) mesh(sph(0.09, 8, 6), flowerM[j % 4], x + (srand() - 0.5), -0.24, z + (srand() - 0.5), scene, false);
    } else {
      const m = new THREE.Group(); m.position.set(x, -0.32, z);
      mesh(cyl(0.08, 0.1, 0.3, 8), mushStem, 0, 0.15, 0, m); mesh(dome(0.22, 0.5), mush, 0, 0.3, 0, m);
      for (let j = 0; j < 3; j++) mesh(sph(0.04, 6, 4), mushStem, Math.cos(j * 2) * 0.12, 0.43, Math.sin(j * 2) * 0.12, m, false);
      scene.add(m);
    }
  }
  const dc = document.createElement('canvas'); dc.width = W; dc.height = H;
  const dtex = new THREE.CanvasTexture(dc); dtex.magFilter = THREE.NearestFilter; dtex.minFilter = THREE.NearestFilter;
  const dz = mesh(new THREE.PlaneGeometry(W, H), flat(new THREE.MeshBasicMaterial({ map: dtex, transparent: true, depthWrite: false })), 0, 0.04, 0, scene, false);
  dz.rotation.x = -PI / 2; dz.visible = false; dz.renderOrder = 1;
  Object.assign(arena, { dc, dtex, dz, dsig: '' });
  mergeStaticScene(scene, new Set([dz, water]));
}
buildArena();

// ============================================================
//  Cartoon characters
//  Every model faces +z. arms[0]/hands[0] = weapon side, arms[1]/hands[1] = off hand.
// ============================================================
function rig() { return { group: new THREE.Group(), mats: [], legs: [], arms: [], hands: [], elbows: [], knees: [], wings: [], tails: [], eyes: [], baseR: 0.45, height: 1.4, airH: 0, aim: null }; }
function mk(R, color, o) { const m = M(color, o); R.mats.push(m); return m; }
function piv(parent, x, y, z) { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; }

// Big friendly eyes: white, pupil, shine. style: 'round' | 'angry' | 'sleepy' | 'glow'
function face(R, head, r, o = {}) {
  const white = mk(R, 0xffffff), pupil = mk(R, o.pupil ?? 0x1e1528), shine = mk(R, 0xffffff, { outline: false }), dark = mk(R, o.brow ?? 0x3a2a24);
  const ex = o.eyeX ?? 0.36, ey = o.eyeY ?? 0.1, es = o.eyeSize ?? 0.26;
  for (const s of [-1, 1]) {
    const eg = piv(head, s * r * ex, r * ey, r * 0.8);
    if (o.style === 'glow') {
      mesh(sph(r * es * 0.75, 12, 10), mk(R, o.glow, { emissive: o.glow, emissiveIntensity: 1.8, outline: false }), 0, 0, r * 0.08, eg, false);
    } else {
      mesh(sph(r * es), white, 0, 0, 0, eg, false).scale.set(1, 1.2, 0.55);
      mesh(sph(r * es * 0.55), pupil, -s * r * 0.03, -r * 0.03, r * es * 0.42, eg, false);
      mesh(sph(r * es * 0.2, 8, 6), shine, -s * r * 0.01 + r * 0.05, r * 0.06, r * es * 0.62, eg, false);
      if (o.style === 'sleepy') mesh(dome(r * es * 1.05, 0.45), mk(R, o.lid ?? SKIN), 0, 0, 0, eg, false).rotation.x = -0.35;
    }
    R.eyes.push(eg);
    if (o.style !== 'glow' || o.browOnGlow) {
      const b = mesh(caps(r * 0.045, r * 0.28), dark, s * r * ex, r * (ey + 0.36), r * 0.86, head, false);
      b.rotation.z = PI / 2 + (o.style === 'angry' ? -s * 0.45 : s * 0.12);
    }
  }
  if (o.mouth === 'smile' || o.mouth === undefined) { const m2 = mesh(tor(r * 0.17, r * 0.035, PI), dark, 0, -r * 0.3, r * 0.9, head, false); m2.rotation.z = PI; }
  else if (o.mouth === 'grin') {
    const m2 = mesh(dome(r * 0.24, 0.5), mk(R, 0x5a1e24), 0, -r * 0.28, r * 0.82, head, false); m2.rotation.x = PI + 0.4; m2.scale.set(1.2, 0.7, 0.6);
    for (let i = -1; i <= 1; i += 2) mesh(box(r * 0.1, r * 0.1, r * 0.05), white, i * r * 0.09, -r * 0.29, r * 0.97, head, false);
  } else if (o.mouth === 'o') mesh(tor(r * 0.08, r * 0.035), dark, 0, -r * 0.32, r * 0.92, head, false);
  else if (o.mouth === 'frown') mesh(tor(r * 0.15, r * 0.035, PI), dark, 0, -r * 0.42, r * 0.88, head, false);
  else if (o.mouth === 'flat') mesh(caps(r * 0.03, r * 0.22), dark, 0, -r * 0.32, r * 0.92, head, false).rotation.z = PI / 2;
}

// Chibi humanoid: big round head, pear-shaped body, mitten hands, round boots.
function toonie(R, team, o = {}) {
  const g = R.group, tc = TEAMC[team];
  const skin = mk(R, o.skin ?? SKIN), shirt = mk(R, o.shirt ?? tc), pants = mk(R, o.pants ?? 0x4b4466), boot = mk(R, o.boot ?? 0x5a3a24);
  const glove = o.glove ? mk(R, o.glove) : skin;
  // proportions: bw/bh = body width/height, leg/arm = limb length, th = limb thickness
  const B = Object.assign({ bw: 1, bh: 1, leg: 1, arm: 1, th: 1 }, o.build || {});
  const hip = 0.36 * B.leg, lift = hip - 0.36, bodyY = 0.62 + lift + (B.bh - 1) * 0.12;
  if (!o.robe) {
    for (const s of [-1, 1]) {
      const p = piv(g, s * 0.12 * Math.max(0.85, B.bw), hip, 0), L = 0.14 * B.leg;
      mesh(caps(0.075 * B.th, 0.035 * B.leg), pants, 0, -L * 0.45, 0, p);
      const kn = piv(p, 0, -L, 0);
      mesh(sph(0.072 * B.th, 10, 8), pants, 0, 0, 0, kn, false);
      mesh(caps(0.068 * B.th, 0.04 * B.leg), pants, 0, -L * 0.42, 0, kn);
      mesh(sph(0.105 * Math.max(0.9, B.th)), boot, 0, -(hip - L), 0.05, kn).scale.set(1, 0.7, 1.35);
      R.legs.push(p); R.knees.push(kn);
    }
  } else {
    mesh(cyl(0.2 * B.bw, 0.42 * B.bw, 0.7 * B.bh, 20), shirt, 0, 0.36, 0, g);
    mesh(tor(0.4 * B.bw, 0.045), mk(R, o.trim ?? tc), 0, 0.03, 0, g).rotation.x = PI / 2;
  }
  R.hip = hip;
  const body = piv(g, 0, bodyY, 0); R.body = body;
  mesh(sph(0.27), shirt, 0, 0, 0, body).scale.set(B.bw, (o.tall ? 1.15 : 1.02) * B.bh, 0.86 * Math.min(1.15, B.bw));
  if (!o.robe && !o.noBelt) {
    mesh(tor(0.245, 0.04), mk(R, 0x5a3a24), 0, -0.1, 0, body).rotation.x = PI / 2; body.children[body.children.length - 1].scale.set(B.bw, Math.min(1.15, B.bw), 1);
    mesh(rbox(0.09, 0.08, 0.04), mk(R, 0xf2c14e), 0, -0.1, 0.235 * Math.min(1.15, B.bw), body, false);
  }
  const hr = o.headR ?? 0.28;
  const top = bodyY + 0.27 * B.bh;
  const head = piv(g, 0, top + hr * 0.62, 0); R.head = head; R.hr = hr;
  mesh(sph(hr), skin, 0, 0, 0, head);
  if (!o.noEars) for (const s of [-1, 1]) mesh(sph(hr * 0.22, 10, 8), skin, s * hr * 0.95, -hr * 0.02, 0, head, false).scale.set(0.55, 1, 0.7);
  if (!o.noNose) mesh(sph(hr * 0.13, 10, 8), mk(R, o.nose ?? 0xf0a98a), 0, -hr * 0.08, hr * 0.98, head, false);
  face(R, head, hr, o.face || {});
  const sleeve = o.sleeve ? mk(R, o.sleeve) : shirt;
  for (const s of [-1, 1]) {
    const p = piv(g, s * 0.29 * B.bw, bodyY + 0.18 * B.bh, 0); p.rotation.z = s * 0.18;
    const U = 0.145 * B.arm;
    mesh(caps(0.06 * B.th, 0.05 * B.arm), sleeve, 0, -U * 0.45, 0, p);
    const el = piv(p, 0, -U, 0);
    mesh(sph(0.057 * B.th, 10, 8), sleeve, 0, 0, 0, el, false);
    mesh(caps(0.055 * B.th, 0.06 * B.arm), sleeve, 0, -U * 0.42, 0, el);
    mesh(sph(0.075 * Math.max(0.9, B.th)), glove, 0, -U, 0, el);
    const h = piv(el, 0, -U - 0.01, 0);
    R.arms.push(p); R.hands.push(h); R.elbows.push(el);
  }
  R.height = top + hr * 1.62;
  return { skin, shirt, pants, hr, head, body };
}
const hatOn = (R, geoM, mat, y, parent) => mesh(geoM, mat, 0, y, 0, parent || R.head);

const MODELS = {
  squire(team) {
    const R = rig(); const t = toonie(R, team, { pants: 0x5a5f6e, build: { bw: 1.08, th: 1.1 }, face: { style: 'round', mouth: 'smile' }, sleeve: 0xb9c0cc });
    const steel = mk(R, 0xdfe4ec), gold = mk(R, 0xf2c14e), tc = mk(R, TEAMC[team]);
    hatOn(R, dome(t.hr * 1.1, 0.48), steel, t.hr * 0.05);
    mesh(rbox(t.hr * 2.25, 0.07, 0.08), steel, 0, t.hr * 0.12, t.hr * 0.98, t.head, false).scale.set(1, 1, 0.6);
    mesh(caps(0.05, 0.12), tc, 0, t.hr * 1.2, -0.03, t.head).rotation.x = -0.3;
    mesh(sph(0.07, 10, 8), tc, 0, t.hr * 1.3, -0.1, t.head);
    for (const s of [-1, 1]) mesh(sph(0.12), steel, s * 0.24, 0.13, 0, t.body).scale.set(1, 0.7, 1);
    const sw = piv(R.hands[0], 0, 0, 0); sw.rotation.x = -0.6;
    mesh(rbox(0.07, 0.03, 0.62), steel, 0, 0, 0.36, sw); mesh(rbox(0.26, 0.05, 0.06), gold, 0, 0, 0.04, sw); mesh(sph(0.045), gold, 0, 0, -0.08, sw);
    const sh = piv(R.hands[1], 0.06, 0.05, 0.08); sh.rotation.set(PI / 2, 0, 0);
    mesh(cyl(0.25, 0.25, 0.07, 24), tc, 0, 0, 0, sh); mesh(tor(0.25, 0.03), gold, 0, 0, 0, sh).rotation.x = PI / 2; mesh(sph(0.07), gold, 0, 0.05, 0, sh);
    return R;
  },
  slingers(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x6fa743, build: { bw: 0.86, bh: 0.88, leg: 0.85, th: 0.9 }, pants: 0x6b4a2b, face: { style: 'round', mouth: 'grin' }, headR: 0.27 }); R.baseR = 0.36;
    const hood = mk(R, 0x5a8f36);
    hatOn(R, dome(t.hr * 1.12, 0.6), hood, 0).rotation.x = -0.35;
    mesh(cone(0.09, 0.28, 10), hood, 0, t.hr * 0.6, -t.hr * 0.95, t.head).rotation.x = -2.2;
    mesh(tor(0.17, 0.06), mk(R, TEAMC[team]), 0, 0.27, 0, t.body).rotation.x = PI / 2;
    for (let i = 0; i < 3; i++) mesh(sph(0.025, 6, 4), mk(R, 0xd9845a), (i - 1) * 0.06, -t.hr * 0.12, t.hr * 0.93, t.head, false);
    mesh(cyl(0.012, 0.012, 0.32, 4), mk(R, 0x8a6a45), 0, -0.16, 0.03, R.hands[0]); mesh(sph(0.07, 10, 8), mk(R, 0x9a968e), 0, -0.33, 0.03, R.hands[0]);
    mesh(rbox(0.16, 0.12, 0.08), mk(R, 0x8a6a45), 0.0, -0.05, -0.2, t.body);
    return R;
  },
  mage(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x5a3fae, build: { bw: 0.92, bh: 1.12, arm: 0.95, th: 0.85 }, robe: true, trim: TEAMC[team], face: { style: 'sleepy', mouth: 'flat', brow: 0xeeeeee, lid: SKIN } }); R.baseR = 0.42;
    const hat = mk(R, 0x46309a), white = mk(R, 0xf3f0ea);
    mesh(cyl(0.46, 0.46, 0.05, 24), hat, 0, t.hr * 0.55, 0, t.head);
    const h1 = piv(t.head, 0, t.hr * 0.55, 0); mesh(cyl(0.16, 0.26, 0.35, 16), hat, 0, 0.18, 0, h1);
    const h2 = piv(h1, 0, 0.35, 0); h2.rotation.z = 0.5; mesh(cone(0.16, 0.38, 16), hat, 0, 0.17, 0, h2); mesh(sph(0.06), mk(R, 0xffd34d), 0, 0.37, 0, h2);
    mesh(tor(0.25, 0.04), mk(R, TEAMC[team]), 0, t.hr * 0.65, 0, t.head).rotation.x = PI / 2;
    const beard = mesh(cone(0.2, 0.5, 14), white, 0, -t.hr * 0.75, t.hr * 0.55, t.head); beard.rotation.x = PI + 0.25;
    mesh(sph(0.08), white, -0.08, -t.hr * 0.25, t.hr * 0.88, t.head).scale.set(1.4, 0.6, 0.6); mesh(sph(0.08), white, 0.08, -t.hr * 0.25, t.hr * 0.88, t.head).scale.set(1.4, 0.6, 0.6);
    mesh(cyl(0.03, 0.035, 1.25, 8), mk(R, 0x7a5232), 0, 0.3, 0.05, R.hands[0]);
    const gem = mesh(new THREE.OctahedronGeometry(0.11), mk(R, 0x9ff6ff, { emissive: 0x41d7ff, emissiveIntensity: 1.4, outline: false }), 0, 0.98, 0.05, R.hands[0], false); R.spin = gem;
    const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0x6fe6ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); gl.scale.setScalar(0.7); gl.position.set(0, 0.98, 0.05); R.hands[0].add(gl);
    return R;
  },
  longbow(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x2f7b46, build: { bw: 0.84, bh: 1.05, leg: 1.35, arm: 1.15, th: 0.82 }, pants: 0x5a4632, face: { style: 'angry', mouth: 'flat' } }); R.baseR = 0.42;
    const tc = mk(R, TEAMC[team]);
    const cap = mesh(cone(0.3, 0.3, 16), mk(R, 0x2a5f36), 0, t.hr * 0.75, -0.04, t.head); cap.rotation.x = -0.45; cap.scale.set(1, 1, 1.4);
    const fea = mesh(caps(0.035, 0.32), tc, 0.12, t.hr * 0.95, -0.1, t.head); fea.rotation.set(-0.6, 0, -0.5);
    const cape = mesh(rbox(0.48, 0.62, 0.05), tc, 0, -0.05, -0.24, t.body); cape.rotation.x = 0.18; R.tails.push(cape);
    mesh(cyl(0.08, 0.07, 0.48, 10), mk(R, 0x7a5232), 0.14, 0.12, -0.24, t.body).rotation.z = 0.35;
    for (let i = 0; i < 3; i++) mesh(cone(0.035, 0.1, 4), mk(R, 0xffffff), 0.22 + i * 0.03, 0.42, -0.24, t.body, false);
    const bow = mesh(tor(0.46, 0.03, PI), mk(R, 0x8a5a32), 0.04, 0, 0.12, R.hands[1]); bow.rotation.set(0, PI / 2, PI / 2);
    mesh(cyl(0.006, 0.006, 0.92, 3), mk(R, 0xffffff, { outline: false }), 0.04, 0, 0.12, R.hands[1], false);
    return R;
  },
  bastion(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0xa7b0bc, build: { bw: 1.3, bh: 1.08, leg: 0.9, th: 1.35 }, pants: 0x4a4f5c, glove: 0x8a929c, face: { style: 'angry', mouth: 'frown' } }); R.baseR = 0.48;
    const steel = mk(R, 0xc9d0da), tc = mk(R, TEAMC[team]), gold = mk(R, 0xf2c14e);
    hatOn(R, dome(t.hr * 1.12, 0.55), steel, t.hr * 0.02);
    for (const s of [-1, 1]) mesh(rbox(0.08, t.hr * 0.9, t.hr * 0.6), steel, s * t.hr * 0.95, -t.hr * 0.2, t.hr * 0.25, t.head, false);
    mesh(caps(0.06, 0.24), tc, 0, t.hr * 1.15, -0.06, t.head).rotation.x = -1.1;
    for (const s of [-1, 1]) mesh(sph(0.16), tc, s * 0.27, 0.14, 0, t.body).scale.set(1, 0.65, 1);
    mesh(rbox(0.3, 0.38, 0.06), tc, 0, -0.08, 0.22, t.body); mesh(sph(0.05), gold, 0, 0.02, 0.26, t.body, false);
    const sp = piv(R.hands[0], 0, 0, 0); sp.rotation.x = PI / 2 - 0.2;
    mesh(cyl(0.028, 0.028, 1.7, 8), mk(R, 0x7a5232), 0, 0.35, 0, sp); mesh(cone(0.07, 0.25, 8), steel, 0, 1.3, 0, sp); mesh(tor(0.05, 0.02), gold, 0, 1.15, 0, sp).rotation.x = PI / 2;
    const sh = piv(R.hands[1], 0.08, 0.1, 0.06);
    mesh(rbox(0.09, 0.72, 0.5), tc, 0, 0, 0, sh); mesh(rbox(0.1, 0.76, 0.08), steel, 0, 0, 0, sh); mesh(rbox(0.1, 0.08, 0.54), steel, 0, 0.1, 0, sh); mesh(sph(0.07), gold, 0.05, 0.1, 0, sh, false);
    return R;
  },
  shade(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x2c2638, build: { bw: 0.78, bh: 0.95, leg: 1.3, arm: 1.12, th: 0.78 }, pants: 0x241f2e, boot: 0x1a1622, skin: 0x3a3446, glove: 0x241f2e, nose: 0x3a3446, noEars: true, face: { style: 'glow', glow: 0xc58cff, mouth: 'none' } }); R.baseR = 0.42;
    const wrap = mk(R, 0x231e2c), tc = mk(R, TEAMC[team]);
    hatOn(R, dome(t.hr * 1.08, 0.55), wrap, t.hr * 0.02);
    mesh(dome(t.hr * 1.06, 0.4), wrap, 0, -t.hr * 0.05, 0, t.head).rotation.x = PI;
    mesh(tor(0.22, 0.05), tc, 0, t.hr * 0.45, 0, t.head).rotation.x = PI / 2 - 0.2;
    for (const s of [-1, 1]) { const tail = mesh(rbox(0.07, 0.04, 0.42), tc, s * 0.06, t.hr * 0.4, -t.hr - 0.15, t.head); tail.rotation.x = 0.4; R.tails.push(tail); }
    mesh(tor(0.25, 0.045), tc, 0, -0.06, 0, t.body).rotation.x = PI / 2;
    const steel = mk(R, 0xe6ecf5);
    for (const h of R.hands) { const d = piv(h, 0, 0, 0); d.rotation.x = -0.4; mesh(cone(0.04, 0.34, 4), steel, 0, 0, 0.2, d).rotation.x = PI / 2; mesh(rbox(0.1, 0.04, 0.04), mk(R, 0x5a3a24), 0, 0, 0.02, d); }
    return R;
  },
  imps(team) {
    const R = rig(); const t = toonie(R, team, { skin: 0xa69a88, build: { bw: 0.72, bh: 0.78, leg: 0.7, arm: 0.95, th: 0.85 }, nose: 0x8f8372, shirt: 0xa69a88, pants: 0xa69a88, boot: 0x8f8372, headR: 0.36, noEars: true, noBelt: true, face: { style: 'angry', mouth: 'grin', eyeSize: 0.3 } }); R.baseR = 0.25;
    for (const s of [-1, 1]) { const ear = mesh(cone(0.11, 0.42, 10), mk(R, 0xa69a88), s * 0.38, 0.02, 0, t.head); ear.rotation.z = -s * 1.25; ear.scale.set(1, 1, 0.45); }
    mesh(rbox(0.36, 0.14, 0.32), mk(R, TEAMC[team]), 0, -0.14, 0, t.body);
    for (let i = 0; i < 3; i++) mesh(cone(0.04, 0.1, 5), mk(R, 0x8f8372), 0, t.hr * (0.8 - i * 0.25), -t.hr * (0.55 + i * 0.15), t.head).rotation.x = -0.8;
    const club = piv(R.hands[0], 0, 0, 0); club.rotation.x = -0.9;
    mesh(cyl(0.05, 0.1, 0.45, 10), mk(R, 0x7a5232), 0, 0, 0.22, club).rotation.x = PI / 2;
    return R;
  },
  tunneler(team) {
    const R = rig(); const t = toonie(R, team, { shirt: TEAMC[team], build: { bw: 1.22, bh: 0.95, leg: 0.78, arm: 1.05, th: 1.2 }, pants: 0x3f5f8a, sleeve: 0xd9c8a0, face: { style: 'round', mouth: 'none' } });
    hatOn(R, dome(t.hr * 1.1, 0.5), mk(R, 0xf2c230), t.hr * 0.08);
    mesh(cyl(t.hr * 1.25, t.hr * 1.25, 0.04, 24), mk(R, 0xf2c230), 0, t.hr * 0.1, 0.03, t.head);
    mesh(cyl(0.06, 0.06, 0.05, 12), mk(R, 0xfff6c0, { emissive: 0xffe066, emissiveIntensity: 1.8, outline: false }), 0, t.hr * 0.55, t.hr * 0.95, t.head, false).rotation.x = PI / 2;
    const stache = mk(R, 0x5a3a24);
    for (const s of [-1, 1]) { const m2 = mesh(caps(0.045, 0.12), stache, s * 0.075, -t.hr * 0.25, t.hr * 0.92, t.head, false); m2.rotation.z = PI / 2 + s * 0.4; }
    for (const s of [-1, 1]) mesh(rbox(0.06, 0.3, 0.04), mk(R, 0x3f5f8a), s * 0.12, 0.02, 0.21, t.body);
    const pk = piv(R.hands[0], 0, 0, 0); pk.rotation.x = -0.5;
    mesh(cyl(0.03, 0.03, 0.8, 8), mk(R, 0x7a5232), 0, 0, 0.3, pk).rotation.x = PI / 2;
    const head2 = mesh(tor(0.28, 0.04, PI * 0.9), mk(R, 0xb7bec8), 0, 0.02, 0.66, pk); head2.rotation.set(0, PI / 2, PI * 0.55);
    return R;
  },
  militia(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0xa8865a, build: { bw: 0.94, leg: 0.95 }, pants: 0x5a4632, face: { style: 'round', mouth: 'o' } }); R.baseR = 0.38;
    hatOn(R, dome(t.hr * 1.08, 0.45), mk(R, TEAMC[team]), t.hr * 0.12);
    mesh(cyl(t.hr * 1.25, t.hr * 1.25, 0.03, 20), mk(R, TEAMC[team]), 0, t.hr * 0.15, 0, t.head);
    const sp = piv(R.hands[0], 0, 0, 0); sp.rotation.x = PI / 2 - 0.25;
    mesh(cyl(0.022, 0.022, 1.1, 6), mk(R, 0x7a5232), 0, 0.3, 0, sp); mesh(cone(0.055, 0.18, 6), mk(R, 0xc9ced6), 0, 0.93, 0, sp);
    return R;
  },
  mender(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x4f9a4a, build: { bw: 1.12, bh: 1.0 }, robe: true, trim: TEAMC[team], face: { style: 'sleepy', mouth: 'smile', lid: SKIN } }); R.baseR = 0.42;
    const leaf = mk(R, 0x6fc24f), leaf2 = mk(R, 0x4f9a3a);
    for (let i = 0; i < 7; i++) { const a = i / 7 * PI * 2; const l = mesh(sph(0.11), i % 2 ? leaf : leaf2, Math.cos(a) * t.hr * 0.75, t.hr * 0.62, Math.sin(a) * t.hr * 0.75, t.head); l.scale.set(1, 0.5, 1.6); l.rotation.y = -a; }
    for (let i = 0; i < 4; i++) { const a = i / 4 * PI + 0.4; mesh(sph(0.055, 10, 8), mk(R, [0xff8fb1, 0xffd34d, 0xffffff, 0xff8fb1][i]), Math.cos(a) * t.hr * 0.85, t.hr * 0.72, Math.sin(a) * t.hr * 0.6, t.head, false); }
    mesh(cyl(0.03, 0.035, 1.15, 8), mk(R, 0x7a5232), 0, 0.28, 0.05, R.hands[0]);
    const fl = piv(R.hands[0], 0, 0.9, 0.05); R.spin = fl;
    for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; mesh(sph(0.06, 10, 8), mk(R, 0xff9ad5), Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08, fl, false); }
    mesh(sph(0.055, 10, 8), mk(R, 0xffe066, { emissive: 0xffd400, emissiveIntensity: 0.8 }), 0, 0.02, 0, fl, false);
    return R;
  },
  skyblade(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x9bb6d8, build: { bw: 1.05, bh: 1.1, leg: 1.25, arm: 1.08 }, pants: 0x3f4f6e, glove: 0x6b7f9e, face: { style: 'angry', mouth: 'smile', pupil: 0x2a5fb0 } }); R.baseR = 0.48;
    const hair = mk(R, 0xf2c14e), gold = mk(R, 0xf6cf55), steel = mk(R, 0xeef4ff), tc = mk(R, TEAMC[team]);
    hatOn(R, dome(t.hr * 1.08, 0.5), hair, t.hr * 0.05);
    const pony = piv(t.head, 0, t.hr * 0.5, -t.hr * 0.85); mesh(sph(0.12), hair, 0, 0, 0, pony); mesh(cone(0.1, 0.42, 12), hair, 0, -0.25, -0.05, pony).rotation.x = PI + 0.3; R.tails.push(pony);
    mesh(tor(t.hr * 0.98, 0.035), gold, 0, t.hr * 0.3, 0, t.head).rotation.x = PI / 2 - 0.15;
    for (const s of [-1, 1]) { const w = mesh(cone(0.06, 0.3, 4), steel, s * t.hr * 0.95, t.hr * 0.45, 0, t.head); w.rotation.z = -s * 1.0; w.scale.set(0.5, 1, 1.6); }
    const cape = mesh(rbox(0.52, 0.75, 0.05), tc, 0, -0.15, -0.25, t.body); cape.rotation.x = 0.2; R.tails.push(cape);
    for (const s of [-1, 1]) mesh(sph(0.12), gold, s * 0.25, 0.14, 0, t.body).scale.set(1, 0.6, 1);
    const sw = piv(R.hands[0], 0, 0, 0); sw.rotation.x = -0.5;
    mesh(rbox(0.08, 0.035, 0.95), mk(R, 0xcfe8ff, { emissive: 0x6fb8ff, emissiveIntensity: 0.6 }), 0, 0, 0.52, sw); mesh(rbox(0.3, 0.06, 0.06), gold, 0, 0, 0.04, sw); mesh(sph(0.05), gold, 0, 0, -0.08, sw);
    return R;
  },
  hexwarden(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x46307e, build: { bw: 0.9, bh: 1.2, th: 0.85 }, robe: true, trim: TEAMC[team], skin: 0xf0dcf5, nose: 0xe2bfe6, face: { style: 'round', mouth: 'smile', pupil: 0x8a3ad8 } }); R.baseR = 0.48;
    const hood = mk(R, 0x35245e), gold = mk(R, 0xf6cf55);
    hatOn(R, dome(t.hr * 1.15, 0.62), hood, 0).rotation.x = -0.25;
    mesh(cone(0.12, 0.35, 12), hood, 0, t.hr * 0.75, -t.hr * 0.75, t.head).rotation.x = -2.0;
    mesh(tor(t.hr * 0.95, 0.03), gold, 0, t.hr * 0.42, 0.04, t.head).rotation.x = PI / 2 - 0.3;
    mesh(new THREE.OctahedronGeometry(0.05), mk(R, 0xff6bd6, { emissive: 0xff4fc8, emissiveIntensity: 1.5, outline: false }), 0, t.hr * 0.48, t.hr * 0.95, t.head, false);
    R.orbs = piv(R.group, 0, 1.0, 0);
    for (let i = 0; i < 3; i++) { const a = i / 3 * PI * 2; mesh(sph(0.075, 12, 10), mk(R, 0xe2c6ff, { emissive: 0xb06bff, emissiveIntensity: 1.6, outline: false }), Math.cos(a) * 0.55, Math.sin(i) * 0.1, Math.sin(a) * 0.55, R.orbs, false); }
    const orb = mesh(new THREE.OctahedronGeometry(0.12), mk(R, 0xe2c6ff, { emissive: 0xb06bff, emissiveIntensity: 2, outline: false }), 0, 0.05, 0.12, R.hands[0], false); R.spin = orb;
    return R;
  },
  golem(team) {
    const R = rig(); R.baseR = 0.75; R.height = 2.0;
    const g = R.group, stone = mk(R, 0xa39e94), stone2 = mk(R, 0x8f8a80), moss = mk(R, 0x6fae45), glow = mk(R, TEAMC[team], { emissive: TEAMC[team], emissiveIntensity: 1.4, outline: false });
    for (const s of [-1, 1]) { const p = piv(g, s * 0.3, 0.5, 0); mesh(caps(0.17, 0.04), stone2, 0, -0.1, 0, p); const kn = piv(p, 0, -0.22, 0); mesh(sph(0.16), stone, 0, 0, 0.02, kn); mesh(sph(0.2), stone, 0, -0.2, 0.06, kn).scale.set(1.1, 0.6, 1.3); R.legs.push(p); R.knees.push(kn); }
    const body = piv(g, 0, 1.05, 0); R.body = body;
    mesh(sph(0.58), stone, 0, 0, 0, body).scale.set(1, 0.85, 0.82);
    mesh(sph(0.3), stone2, -0.2, -0.25, 0.3, body).scale.set(1, 0.6, 0.5);
    for (const [x, y, z, r] of [[-0.35, 0.38, 0, 0.2], [0.3, 0.4, -0.1, 0.16], [0.05, 0.47, -0.2, 0.14]]) mesh(sph(r), moss, x, y, z, body).scale.set(1.3, 0.45, 1.2);
    mesh(new THREE.OctahedronGeometry(0.15), glow, 0, 0.05, 0.47, body, false);
    const head = piv(g, 0, 1.6, 0.18); R.head = head;
    mesh(sph(0.27), stone, 0, 0, 0, head).scale.set(1.1, 0.85, 0.95);
    mesh(rbox(0.5, 0.1, 0.15), stone2, 0, 0.1, 0.18, head, false);
    for (const s of [-1, 1]) { const eg = piv(head, s * 0.1, 0.0, 0.23); mesh(sph(0.05, 10, 8), glow, 0, 0, 0, eg, false); R.eyes.push(eg); }
    mesh(caps(0.025, 0.12), mk(R, 0x3a3630), 0, -0.12, 0.24, head, false).rotation.z = PI / 2;
    for (const s of [-1, 1]) {
      const p = piv(g, s * 0.7, 1.32, 0);
      mesh(sph(0.24), stone2, 0, 0, 0, p); mesh(caps(0.16, 0.12), stone, 0, -0.2, 0, p);
      const el = piv(p, 0, -0.4, 0); mesh(sph(0.17), stone2, 0, 0, 0, el); mesh(caps(0.15, 0.1), stone, 0, -0.16, 0, el); mesh(sph(0.24), stone, 0, -0.35, 0.04, el).scale.set(1, 0.85, 1.1);
      R.arms.push(p); R.elbows.push(el);
    }
    return R;
  },
  ram(team) {
    const R = rig(); R.baseR = 0.5; R.height = 1.9;
    const g = R.group, wool = mk(R, 0xf6f0e2), wool2 = mk(R, 0xe8e0cc), dark = mk(R, 0x5a4636), horn = mk(R, 0xd9be8a);
    const body = piv(g, 0, 0.75, 0); R.body = body;
    for (const [x, y, z, r] of [[0, 0, 0, 0.36], [0, 0.05, 0.25, 0.3], [0, 0.04, -0.28, 0.3], [0.2, 0.08, 0, 0.24], [-0.2, 0.08, 0, 0.24], [0, 0.22, 0, 0.25], [0.15, 0.12, -0.25, 0.2], [-0.15, 0.12, 0.25, 0.2]]) mesh(sph(r), (x + z) > 0 ? wool : wool2, x, y, z, body);
    const head = piv(g, 0, 0.95, 0.6); R.head = head;
    mesh(sph(0.2), dark, 0, 0, 0, head).scale.set(0.9, 1, 1.15);
    mesh(sph(0.16), wool, 0, 0.12, -0.02, head);
    face(R, head, 0.2, { style: 'round', mouth: 'none', eyeX: 0.5, eyeY: 0.15, eyeSize: 0.32 });
    mesh(sph(0.1), mk(R, 0x7a6252), 0, -0.08, 0.2, head).scale.set(1.2, 0.8, 0.8);
    for (const s of [-1, 1]) { const h = mesh(tor(0.1, 0.045, PI * 1.6), horn, s * 0.18, 0.08, -0.02, head); h.rotation.set(0, s * PI / 2, 0); }
    for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const p = piv(g, sx * 0.18, 0.5, sz * 0.32); mesh(caps(0.06, 0.28), dark, 0, -0.2, 0, p); mesh(sph(0.075, 10, 8), mk(R, 0x2a2018), 0, -0.4, 0.02, p); R.legs.push(p); }
    mesh(sph(0.1), wool, 0, 0.85, -0.6, g);
    const rr = rig(); toonie(rr, team, { face: { style: 'angry', mouth: 'grin' } });
    rr.group.scale.setScalar(0.62); rr.group.position.set(0, 0.92, -0.05); g.add(rr.group);
    rr.legs.forEach((l, i) => { l.rotation.z = (i ? 1 : -1) * 1.0; l.rotation.x = -0.6; });
    hatOn(rr, dome(rr.hr * 1.1, 0.48), mk(rr, 0xdfe4ec), rr.hr * 0.05);
    const ln = piv(rr.hands[0], 0, 0, 0); ln.rotation.x = PI / 2 - 0.1;
    mesh(cyl(0.04, 0.02, 1.8, 8), mk(rr, 0x7a5232), 0, 0.6, 0, ln); mesh(cone(0.08, 0.22, 8), mk(rr, TEAMC[team]), 0, 0.2, 0, ln);
    rr.arms[0].rotation.x = -0.8;
    R.mats.push(...rr.mats); R.eyes.push(...rr.eyes); R.rider = rr;
    return R;
  },
  brute(team) {
    const R = rig(); R.baseR = 0.55; R.height = 2.15;
    const g = R.group, bark = mk(R, 0x8a6038), bark2 = mk(R, 0x6e4b2c), leaf = mk(R, 0x5fb447), leaf2 = mk(R, 0x4a9a3a);
    for (const s of [-1, 1]) { const p = piv(g, s * 0.2, 0.45, 0); mesh(cyl(0.13, 0.17, 0.42, 10), bark2, 0, -0.18, 0, p); for (let i = -1; i <= 1; i++) mesh(caps(0.05, 0.12), bark2, i * 0.08, -0.4, 0.12, p).rotation.x = 1.3; R.legs.push(p); }
    const body = piv(g, 0, 1.0, 0); R.body = body;
    mesh(cyl(0.36, 0.44, 1.0, 14), bark, 0, 0, 0, body);
    for (let i = 0; i < 5; i++) { const a = i * 1.25; mesh(caps(0.03, 0.6), bark2, Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4, body, false); }
    const head = piv(g, 0, 1.12, 0); R.head = head;
    face(R, piv(head, 0, 0.1, 0.1), 0.34, { style: 'angry', mouth: 'grin', brow: 0x4a3018, pupil: 0x2a3a10 });
    mesh(tor(0.42, 0.05), mk(R, TEAMC[team]), 0, -0.25, 0, body).rotation.x = PI / 2;
    for (const [x, y, z, r, m] of [[0, 0.75, 0, 0.45, leaf], [-0.35, 0.6, 0.05, 0.3, leaf2], [0.35, 0.62, -0.05, 0.32, leaf2], [0.05, 0.98, -0.1, 0.28, leaf], [0.15, 0.6, 0.3, 0.22, leaf]]) mesh(sph(r), m, x, y, z, body);
    for (let i = 0; i < 3; i++) mesh(sph(0.05, 8, 6), mk(R, 0xff5d73), Math.cos(i * 2) * 0.35, 0.95, Math.sin(i * 2) * 0.3, body, false);
    for (const s of [-1, 1]) { const p = piv(g, s * 0.48, 1.3, 0); mesh(caps(0.09, 0.2), bark, 0, -0.18, 0, p); const el = piv(p, 0, -0.4, 0); mesh(sph(0.1), bark2, 0, 0, 0, el); mesh(caps(0.085, 0.18), bark, 0, -0.16, 0, el); mesh(sph(0.2), leaf, 0, -0.35, 0, el); mesh(caps(0.03, 0.18), bark2, s * 0.1, -0.15, 0.05, el).rotation.z = s * 0.8; R.arms.push(p); R.elbows.push(el); }
    return R;
  },
  swarm(team) {
    const R = rig(); R.baseR = 0.28; R.height = 0.7; R.airH = 1.6;
    const g = R.group, yel = mk(R, 0xffcf33), blk = mk(R, 0x2a2215), wing = mk(R, 0xeaf8ff, { transparent: true, opacity: 0.7, side: THREE.DoubleSide, outline: false });
    const body = piv(g, 0, 0, -0.05); R.body = body;
    mesh(sph(0.27), yel, 0, 0, 0, body).scale.set(0.95, 0.9, 1.15);
    for (const z of [0.02, -0.15]) mesh(tor(0.24 - Math.abs(z) * 0.5, 0.045), blk, 0, 0, z, body);
    mesh(cone(0.05, 0.16, 8), blk, 0, 0, -0.36, body).rotation.x = -PI / 2;
    const head = piv(g, 0, 0.04, 0.28); R.head = head;
    mesh(sph(0.19), yel, 0, 0, 0, head);
    face(R, head, 0.19, { style: 'round', mouth: 'smile', eyeSize: 0.34, eyeY: 0.05 });
    for (const s of [-1, 1]) { const a = mesh(caps(0.014, 0.18), blk, s * 0.07, 0.22, 0.02, head, false); a.rotation.z = -s * 0.4; mesh(sph(0.035, 8, 6), blk, s * 0.11, 0.31, 0.02, head, false); }
    mesh(tor(0.14, 0.035), mk(R, TEAMC[team]), 0, -0.02, -0.12, head);
    for (const s of [-1, 1]) { const p = piv(g, s * 0.08, 0.22, 0.02); mesh(sph(0.2, 12, 8), wing, s * 0.18, 0, 0, p, false).scale.set(1, 0.08, 0.55); p.userData.side = s; R.wings.push(p); }
    return R;
  },
  wisp(team) {
    const R = rig(); R.baseR = 0.25; R.height = 0.7; R.airH = 1.3;
    const g = R.group;
    const core = mesh(sph(0.24), mk(R, 0xffb052, { emissive: 0xff7a1a, emissiveIntensity: 1.2 }), 0, 0, 0, g, false);
    const fl = piv(g, 0, 0.18, -0.02); R.flame = fl;
    mesh(cone(0.2, 0.5, 14), mk(R, 0xffd06a, { emissive: 0xff8a20, emissiveIntensity: 1.5, outline: false }), 0, 0.2, 0, fl, false);
    mesh(cone(0.1, 0.3, 10), mk(R, 0xfff2b0, { emissive: 0xffe066, emissiveIntensity: 2, outline: false }), 0.08, 0.15, 0.08, fl, false);
    const head = piv(g, 0, 0, 0); R.head = head;
    face(R, head, 0.24, { style: 'round', mouth: 'grin', eyeSize: 0.28, pupil: 0x3a1408 });
    const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); gl.scale.setScalar(1.4); g.add(gl);
    mesh(tor(0.27, 0.03), mk(R, TEAMC[team], { emissive: TEAMC[team], emissiveIntensity: 0.8, outline: false }), 0, -0.15, 0, g, false).rotation.x = PI / 2;
    void core;
    return R;
  },
  drake(team) {
    const R = rig(); R.baseR = 0.5; R.height = 1.0; R.airH = 1.6;
    const g = R.group, body = mk(R, 0xe8692f), belly = mk(R, 0xffd18a), wing = mk(R, TEAMC[team], { side: THREE.DoubleSide }), horn = mk(R, 0xfff0c8);
    const bd = piv(g, 0, 0, 0); R.body = bd;
    mesh(sph(0.4), body, 0, 0, 0, bd).scale.set(0.95, 0.88, 1.12);
    mesh(sph(0.3), belly, 0, -0.08, 0.14, bd).scale.set(0.9, 0.85, 0.8);
    const head = piv(g, 0, 0.36, 0.42); R.head = head;
    mesh(sph(0.29), body, 0, 0, 0, head);
    mesh(sph(0.17), belly, 0, -0.08, 0.24, head).scale.set(1.2, 0.75, 1);
    for (const s of [-1, 1]) mesh(sph(0.025, 6, 4), mk(R, 0x8a3a1a), s * 0.06, -0.03, 0.4, head, false);
    face(R, head, 0.29, { style: 'round', mouth: 'smile', eyeSize: 0.3, eyeY: 0.22, pupil: 0x3a1a08 });
    for (const s of [-1, 1]) { const h = mesh(cone(0.06, 0.24, 10), horn, s * 0.14, 0.27, -0.08, head); h.rotation.set(-0.6, 0, -s * 0.3); }
    const tail = piv(g, 0, -0.05, -0.38); R.tails.push(tail);
    mesh(cone(0.14, 0.6, 12), body, 0, 0, -0.3, tail).rotation.x = -PI / 2;
    mesh(new THREE.OctahedronGeometry(0.1), wing, 0, 0, -0.62, tail).scale.set(1.3, 0.4, 1);
    const wg = geo('wingTri2', () => { const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.2, 1.0, 0.25, 0, 0.75, 0.05, -0.45, 0, 0, -0.3, 0.45, 0.02, -0.5], 3)); b.setIndex([0, 1, 2, 0, 2, 4, 0, 4, 3]); b.computeVertexNormals(); return b; });
    for (const s of [-1, 1]) {
      const p = piv(g, s * 0.26, 0.18, 0.05); p.scale.x = s;
      mesh(wg, wing, 0, 0, 0, p); mesh(caps(0.025, 0.95), horn, 0.48, 0.12, 0.08, p, false).rotation.z = PI / 2 - 0.25;
      p.userData.side = s; R.wings.push(p);
    }
    for (const s of [-1, 1]) mesh(sph(0.08, 10, 8), body, s * 0.18, -0.3, 0.12, g).scale.set(1, 1.2, 1);
    return R;
  },
  crucible(team) {
    const R = rig(); R.baseR = 0.48; R.height = 1.55;
    const g = R.group, iron = mk(R, 0x4a4652), iron2 = mk(R, 0x3a3640), fire = mk(R, 0xffc060, { emissive: 0xff7a1a, emissiveIntensity: 1.6, outline: false });
    for (const s of [-1, 1]) { const p = piv(g, s * 0.22, 0.35, 0); mesh(caps(0.09, 0.15), iron2, 0, -0.12, 0, p); mesh(sph(0.12), iron2, 0, -0.27, 0.06, p).scale.set(1, 0.6, 1.3); R.legs.push(p); }
    const body = piv(g, 0, 0.8, 0); R.body = body;
    mesh(sph(0.46), iron, 0, 0, 0, body).scale.set(1, 0.92, 1);
    mesh(tor(0.38, 0.07), iron2, 0, 0.36, 0, body).rotation.x = PI / 2;
    mesh(sph(0.34, 18, 8), fire, 0, 0.34, 0, body).scale.set(1, 0.15, 1);
    mesh(tor(0.46, 0.045), mk(R, TEAMC[team]), 0, -0.15, 0, body).rotation.x = PI / 2;
    const head = piv(body, 0, 0.05, 0.2); R.head = head;
    for (const s of [-1, 1]) { const eg = piv(head, s * 0.15, 0.06, 0.24); mesh(sph(0.075, 12, 10), fire, 0, 0, 0, eg, false).scale.set(1, 0.8, 0.5); R.eyes.push(eg); const b = mesh(rbox(0.16, 0.04, 0.04), iron2, s * 0.15, 0.17, 0.26, head, false); b.rotation.z = -s * 0.4; }
    mesh(rbox(0.22, 0.07, 0.05), fire, 0, -0.12, 0.27, head, false);
    const ch = piv(body, 0.2, 0.45, -0.15); mesh(cyl(0.07, 0.09, 0.32, 10), iron2, 0, 0.15, 0, ch); R.chimney = ch;
    for (const s of [-1, 1]) { const p = piv(g, s * 0.46, 0.85, 0); mesh(caps(0.06, 0.22), iron2, 0, -0.15, 0, p); mesh(sph(0.09), iron2, 0, -0.32, 0, p); R.arms.push(p); }
    const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xff8a2a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); gl.scale.setScalar(0.8); gl.position.set(0, 1.15, 0); g.add(gl);
    return R;
  },
  kite(team) {
    const R = rig(); R.baseR = 0.55; R.height = 1.7; R.airH = 2.1;
    const g = R.group, cloth = mk(R, TEAMC[team], { side: THREE.DoubleSide }), cloth2 = mk(R, 0xffffff, { side: THREE.DoubleSide }), stick = mk(R, 0x7a5232), basket = mk(R, 0xc9a06a);
    const kg = piv(g, 0, 0.6, 0); kg.rotation.x = -0.45;
    const k = mesh(rbox(1.2, 1.2, 0.04), cloth, 0, 0, 0, kg); k.rotation.z = PI / 4;
    const k2 = mesh(rbox(0.6, 0.6, 0.045), cloth2, 0, 0, 0.005, kg); k2.rotation.z = PI / 4;
    face(R, piv(kg, 0, 0.05, -0.02), 0.32, { style: 'round', mouth: 'grin', eyeSize: 0.35 });
    mesh(caps(0.025, 1.6), stick, 0, 0, -0.04, kg, false); mesh(caps(0.025, 1.6), stick, 0, 0, -0.04, kg, false).rotation.z = PI / 2;
    for (const sx of [-1, 1]) mesh(cyl(0.008, 0.008, 0.8, 3), stick, sx * 0.25, 0.0, 0.1, g, false);
    mesh(rbox(0.55, 0.32, 0.45), basket, 0, -0.4, 0.1, g);
    mesh(sph(0.19), mk(R, 0x2a2a30), 0, -0.25, 0.1, g);
    mesh(cyl(0.02, 0.02, 0.12, 6), mk(R, 0xffd34d, { emissive: 0xff8a20, emissiveIntensity: 1.5, outline: false }), 0, -0.05, 0.1, g, false);
    for (const sx of [-0.3, 0.3]) { const p = piv(g, sx, 0.0, -0.45); for (let i = 0; i < 3; i++) mesh(rbox(0.1, 0.03, 0.12), mk(R, i % 2 ? 0xffd34d : 0xff8fb1), 0, -i * 0.05, -i * 0.15, p, false); p.userData.side = sx > 0 ? 1 : -1; R.tails.push(p); }
    return R;
  },
  turret(team) {
    const R = rig(); R.baseR = 0.9; R.height = 2.75;
    const g = R.group, wood = mk(R, 0x8a5a32), plank = mk(R, 0xb07a44), roof = mk(R, TEAMC[team]);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) mesh(cyl(0.08, 0.1, 1.45, 10), wood, sx * 0.55, 0.72, sz * 0.55, g);
    mesh(rbox(1.5, 0.16, 1.5), plank, 0, 1.45, 0, g);
    for (const s of [-1, 1]) { mesh(rbox(1.5, 0.26, 0.08), wood, 0, 1.62, s * 0.72, g); mesh(rbox(0.08, 0.26, 1.5), wood, s * 0.72, 1.62, 0, g); }
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) mesh(cyl(0.04, 0.04, 0.8, 6), wood, sx * 0.62, 1.92, sz * 0.62, g);
    const r = mesh(cone(1.15, 0.75, 4), roof, 0, 2.65, 0, g); r.rotation.y = PI / 4;
    mesh(sph(0.1), mk(R, 0xf2c14e), 0, 3.05, 0, g);
    const aim = piv(g, 0, 1.75, 0); R.aim = aim;
    mesh(rbox(0.16, 0.16, 0.8), wood, 0, 0, 0.1, aim);
    const bow = mesh(tor(0.38, 0.035, PI), mk(R, 0xb7bec8), 0, 0, 0.42, aim); bow.rotation.x = PI / 2;
    R.arms.push(piv(aim, 0, 0, 0));
    return R;
  },
  catapult(team) {
    const R = rig(); R.baseR = 0.9; R.height = 2.0;
    const g = R.group, wood = mk(R, 0x9a6a3a), dark = mk(R, 0x6a4524), tc = mk(R, TEAMC[team]);
    mesh(rbox(1.1, 0.2, 1.5), wood, 0, 0.38, 0, g);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const w = mesh(cyl(0.28, 0.28, 0.12, 16), dark, sx * 0.62, 0.3, sz * 0.5, g); w.rotation.z = PI / 2; mesh(sph(0.07, 8, 6), mk(R, 0xb7bec8), sx * 0.7, 0.3, sz * 0.5, g, false); }
    for (const sx of [-1, 1]) mesh(rbox(0.14, 0.82, 0.14), wood, sx * 0.4, 0.82, 0.1, g);
    mesh(rbox(0.95, 0.12, 0.14), wood, 0, 1.2, 0.1, g);
    const aim = piv(g, 0, 0.48, 0); R.aim = aim;
    const arm = piv(aim, 0, 0.7, 0.1); R.arms.push(arm);
    mesh(rbox(0.13, 0.13, 1.5), wood, 0, 0, -0.3, arm); mesh(cyl(0.22, 0.16, 0.16, 12), dark, 0, 0.1, -1.0, arm);
    mesh(sph(0.16, 12, 8), mk(R, 0x9a968e), 0, 0.22, -1.0, arm);
    mesh(rbox(0.05, 0.32, 0.52), tc, 0.55, 1.42, -0.4, g); mesh(cyl(0.025, 0.025, 1.25, 6), dark, 0.55, 1.0, -0.66, g);
    return R;
  },
  burrow(team) {
    const R = rig(); R.baseR = 0.9; R.height = 1.4;
    const g = R.group, dirt = mk(R, 0x8a6240), dark = mk(R, 0x1d140c), rock = mk(R, 0xa39e94), grass = mk(R, 0x6fae45);
    mesh(sph(0.92), dirt, 0, 0, 0, g).scale.set(1, 0.6, 1);
    for (let i = 0; i < 6; i++) { const a = i * 1.05; mesh(sph(0.14), grass, Math.cos(a) * 0.55, 0.42, Math.sin(a) * 0.55 - 0.1, g).scale.set(1.3, 0.5, 1.3); }
    const hole = mesh(cyl(0.34, 0.38, 0.1, 18), dark, 0, 0.32, 0.62, g); hole.rotation.x = 1.0;
    face(R, piv(g, 0, 0.35, 0.55), 0.3, { style: 'angry', mouth: 'none', eyeY: 0.9 });
    for (let i = 0; i < 6; i++) { const a = i * 1.1; mesh(sph(0.15, 10, 8), rock, Math.cos(a) * 0.88, 0.08, Math.sin(a) * 0.88 - 0.1, g); }
    mesh(cyl(0.025, 0.025, 1.0, 6), mk(R, 0x6b4a2b), 0.5, 0.75, -0.35, g);
    const f = mesh(rbox(0.04, 0.26, 0.38), mk(R, TEAMC[team]), 0.5, 1.12, -0.18, g); R.tails.push(f);
    return R;
  },
  hive(team) {
    const R = rig(); R.baseR = 0.7; R.height = 1.6;
    const g = R.group, honey = mk(R, 0xf0b43a), dark = mk(R, 0xb07a1a);
    for (let i = 0; i < 4; i++) mesh(sph(0.55 - i * 0.1), i % 2 ? honey : dark, 0, 0.3 + i * 0.3, 0, g).scale.set(1, 0.55, 1);
    mesh(cyl(0.13, 0.13, 0.06, 14), mk(R, 0x2a1a08), 0, 0.5, 0.5, g).rotation.x = PI / 2;
    face(R, piv(g, 0, 0.75, 0.3), 0.3, { style: 'round', mouth: 'smile' });
    mesh(rbox(0.04, 0.24, 0.36), mk(R, TEAMC[team]), 0.45, 1.4, 0, g);
    return R;
  },
  banner(team) {
    const R = rig(); R.baseR = 0.6; R.height = 2.5;
    const g = R.group;
    for (let i = 0; i < 5; i++) { const a = i * 1.26; mesh(sph(0.18, 10, 8), mk(R, 0xa39e94), Math.cos(a) * 0.35, 0.1, Math.sin(a) * 0.35, g); }
    mesh(cyl(0.05, 0.06, 2.4, 8), mk(R, 0x7a5232), 0, 1.2, 0, g);
    const f = mesh(rbox(0.05, 0.9, 0.8), mk(R, TEAMC[team], { side: THREE.DoubleSide }), 0, 1.85, 0.42, g); R.tails.push(f);
    mesh(cone(0.09, 0.22, 8), mk(R, 0xf2c14e), 0, 2.5, 0, g);
    return R;
  },
};
Object.assign(MODELS, {
  // inventor with brass goggles, a gear backpack and a giant wrench
  tinker(team) {
    const R = rig(); const t = toonie(R, team, { shirt: 0x8a6440, build: { bw: 1.15, bh: 0.92, leg: 0.82, th: 1.05 }, pants: 0x4a4466, sleeve: 0xd9c8a0, glove: 0x6b4a2b, face: { style: 'round', mouth: 'grin', pupil: 0x2a5f8a } }); R.baseR = 0.42;
    const brass = mk(R, 0xd9a441), glass = mk(R, 0x9fe6ff, { emissive: 0x41b8ff, emissiveIntensity: 0.5, outline: false }), hair = mk(R, 0xe8703a), tc = mk(R, TEAMC[team]);
    for (const [x, y, z, r] of [[0, 0.75, -0.15, 0.13], [-0.15, 0.65, -0.1, 0.11], [0.16, 0.66, -0.12, 0.1], [0.05, 0.8, 0.12, 0.09]]) mesh(sph(r), hair, x * t.hr * 3, y * t.hr * 1.2, z * t.hr * 3, t.head);
    mesh(tor(t.hr * 1.0, 0.03), mk(R, 0x5a3a24), 0, t.hr * 0.42, 0, t.head).rotation.x = PI / 2 - 0.15;
    for (const sx of [-1, 1]) { mesh(tor(0.075, 0.028), brass, sx * t.hr * 0.36, t.hr * 0.5, t.hr * 0.86, t.head, false); mesh(cyl(0.07, 0.07, 0.02, 14), glass, sx * t.hr * 0.36, t.hr * 0.5, t.hr * 0.87, t.head, false).rotation.x = PI / 2; }
    mesh(tor(0.18, 0.05), tc, 0, 0.27, 0, t.body).rotation.x = PI / 2;
    mesh(rbox(0.38, 0.4, 0.2), brass, 0, 0.05, -0.3, t.body);
    const gear = piv(t.body, 0, 0.08, -0.42); gear.rotation.x = PI / 2; R.spin = gear;
    mesh(cyl(0.12, 0.12, 0.05, 16), mk(R, 0xb7bec8), 0, 0, 0, gear);
    for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2; mesh(box(0.05, 0.05, 0.06), mk(R, 0xb7bec8), Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14, gear, false); }
    R.chimney = piv(t.body, 0.12, 0.3, -0.32); mesh(cyl(0.04, 0.05, 0.18, 10), mk(R, 0x5a5560), 0, 0.09, 0, R.chimney);
    const wr = piv(R.hands[0], 0, 0, 0); wr.rotation.x = -0.6;
    mesh(rbox(0.06, 0.05, 0.5), mk(R, 0xb7bec8), 0, 0, 0.25, wr);
    const jaw = mesh(tor(0.09, 0.035, PI * 1.4), mk(R, 0xb7bec8), 0, 0, 0.55, wr); jaw.rotation.set(PI / 2, 0, PI * 0.3);
    return R;
  },
  // wind-up toy beetle with a turning key on its back
  critter(team) {
    const R = rig(); R.baseR = 0.28; R.height = 0.55;
    const g = R.group, brass = mk(R, 0xd9a441), dark = mk(R, 0x4a3a28), tc = mk(R, TEAMC[team]);
    const body = piv(g, 0, 0.26, 0); R.body = body;
    mesh(sph(0.24), brass, 0, 0, -0.02, body).scale.set(1, 0.78, 1.15);
    mesh(dome(0.25, 0.5), tc, 0, 0.02, -0.04, body).scale.set(0.95, 0.75, 1.1);
    for (let i = 0; i < 5; i++) mesh(sph(0.025, 6, 4), mk(R, 0xfff2b0), -0.1 + i * 0.05, 0.17, -0.04, body, false);
    const head = piv(g, 0, 0.27, 0.22); R.head = head;
    mesh(sph(0.15), brass, 0, 0, 0, head);
    face(R, head, 0.15, { style: 'round', mouth: 'grin', eyeSize: 0.36, eyeY: 0.18 });
    for (const sx of [-1, 1]) { const a = mesh(caps(0.012, 0.14), dark, sx * 0.06, 0.16, 0.02, head, false); a.rotation.z = -sx * 0.5; mesh(sph(0.03, 6, 4), mk(R, 0xff5d73), sx * 0.1, 0.23, 0.02, head, false); }
    for (const sx of [-1, 1]) for (const z of [-0.12, 0.02, 0.15]) { const p = piv(g, sx * 0.2, 0.2, z); mesh(caps(0.025, 0.12), dark, sx * 0.05, -0.08, 0, p).rotation.z = sx * 0.6; R.legs.push(p); }
    const key = piv(body, 0, 0.05, -0.3); key.rotation.x = PI / 2; R.spin = key;
    mesh(cyl(0.02, 0.02, 0.12, 6), mk(R, 0xb7bec8), 0, 0.06, 0, key);
    for (const sx of [-1, 1]) mesh(tor(0.05, 0.016), mk(R, 0xb7bec8), sx * 0.055, 0.13, 0, key, false).rotation.y = PI / 2;
    return R;
  },
  // the pot left behind by the Bottomless Pot upgrade
  pothive(team) {
    const R = rig(); R.baseR = 0.55; R.height = 1.0;
    const g = R.group, clay = mk(R, 0xc97a4a), clay2 = mk(R, 0xa85f36);
    mesh(sph(0.5), clay, 0, 0.4, 0, g).scale.set(1, 0.9, 1);
    mesh(cyl(0.3, 0.36, 0.2, 18), clay2, 0, 0.82, 0, g);
    mesh(tor(0.32, 0.05), clay2, 0, 0.92, 0, g).rotation.x = PI / 2;
    mesh(tor(0.48, 0.05), mk(R, TEAMC[team]), 0, 0.42, 0, g).rotation.x = PI / 2;
    for (let i = 0; i < 4; i++) { const a = i * 1.6; mesh(rbox(0.16, 0.05, 0.1), clay2, Math.cos(a) * 0.6, 0.03, Math.sin(a) * 0.6, g).rotation.y = a; }
    mesh(cyl(0.22, 0.22, 0.02, 16), mk(R, 0x1d140c, { outline: false }), 0, 0.93, 0, g, false);
    face(R, piv(g, 0, 0.45, 0.42), 0.3, { style: 'angry', mouth: 'grin' });
    return R;
  },
});
Object.assign(MODELS, {
  // Armored Bastion: rounded steel giant, great helm with glowing visor, huge gauntlets, steam vents
  abastion(team) {
    const R = rig(); R.baseR = 0.7; R.height = 2.1;
    const g = R.group, steel = mk(R, 0xc3cdda), steel2 = mk(R, 0x8f9aab), dark = mk(R, 0x3a3f4a), tc = mk(R, TEAMC[team]), gold = mk(R, 0xf6cf55);
    const glow = mk(R, 0x9fe6ff, { emissive: TEAMC[team], emissiveIntensity: 1.6, outline: false });
    // legs: thick greaves + round sabatons
    for (const s2 of [-1, 1]) {
      const p = piv(g, s2 * 0.28, 0.6, 0);
      mesh(caps(0.16, 0.06), steel2, 0, -0.12, 0, p); mesh(sph(0.17), steel, 0, -0.04, 0.04, p).scale.set(1, 0.7, 1);
      const kn = piv(p, 0, -0.26, 0); mesh(sph(0.15), steel, 0, 0, 0.07, kn).scale.set(1, 0.9, 0.8);
      mesh(caps(0.15, 0.04), steel2, 0, -0.08, 0, kn);
      mesh(sph(0.2), steel, 0, -0.22, 0.07, kn).scale.set(1.05, 0.6, 1.35);
      R.legs.push(p); R.knees.push(kn);
    }
    // torso: big barrel breastplate with team trim, belt, emblem
    const body = piv(g, 0, 1.05, 0); R.body = body;
    mesh(sph(0.5), steel, 0, 0, 0, body).scale.set(1.08, 0.95, 0.9);
    mesh(tor(0.5, 0.06), tc, 0, -0.18, 0, body).rotation.x = PI / 2;
    mesh(tor(0.46, 0.05), dark, 0, -0.32, 0, body).rotation.x = PI / 2;
    mesh(rbox(0.12, 0.1, 0.05), gold, 0, -0.32, 0.45, body, false);
    const emb = piv(body, 0, 0.08, 0.44);
    mesh(cyl(0.16, 0.16, 0.05, 6), tc, 0, 0, 0, emb).rotation.x = PI / 2; mesh(cyl(0.09, 0.09, 0.06, 6), gold, 0, 0, 0.01, emb).rotation.x = PI / 2;
    for (let i = 0; i < 6; i++) { const a = -0.9 + i * 0.36; mesh(sph(0.03, 6, 4), gold, Math.sin(a) * 0.5, 0.22, Math.cos(a) * 0.42, body, false); }
    // cape + steam vents (puff smoke)
    const cape = mesh(rbox(0.7, 0.85, 0.05), tc, 0, -0.2, -0.42, body); cape.rotation.x = 0.15; R.tails.push(cape);
    for (const s2 of [-1, 1]) mesh(cyl(0.06, 0.08, 0.28, 10), dark, s2 * 0.2, 0.35, -0.36, body).rotation.x = -0.5;
    R.chimney = piv(body, 0.2, 0.52, -0.46);
    // helm
    const head = piv(g, 0, 1.68, 0.05); R.head = head;
    mesh(cyl(0.29, 0.31, 0.42, 20), steel, 0, 0, 0, head); mesh(dome(0.29, 0.5), steel, 0, 0.21, 0, head);
    mesh(rbox(0.46, 0.07, 0.08), dark, 0, 0.04, 0.27, head, false);
    for (const s2 of [-1, 1]) { const eg = piv(head, s2 * 0.1, 0.04, 0.3); mesh(sph(0.04, 10, 8), glow, 0, 0, 0, eg, false).scale.set(1.4, 0.6, 0.5); R.eyes.push(eg); }
    mesh(rbox(0.06, 0.3, 0.06), gold, 0, -0.08, 0.3, head, false);
    mesh(tor(0.3, 0.04), tc, 0, -0.17, 0, head).rotation.x = PI / 2;
    const plume = piv(head, 0, 0.45, -0.05); mesh(caps(0.07, 0.3), tc, 0, 0.12, -0.08, plume).rotation.x = -0.9; R.tails.push(plume);
    // shoulders + giant gauntlets
    for (const s2 of [-1, 1]) {
      mesh(dome(0.28, 0.55), tc, s2 * 0.55, 1.4, 0, g).scale.set(1, 0.85, 1);
      for (let i = 0; i < 3; i++) mesh(sph(0.03, 6, 4), gold, s2 * (0.48 + i * 0.07), 1.5 - i * 0.02, 0.2, g, false);
      const p = piv(g, s2 * 0.62, 1.35, 0);
      mesh(caps(0.13, 0.12), steel2, 0, -0.15, 0, p);
      const el = piv(p, 0, -0.33, 0); mesh(sph(0.15), steel, 0, 0, -0.02, el); mesh(cone(0.06, 0.14, 8), steel2, 0, 0.02, -0.16, el).rotation.x = -PI / 2;
      mesh(caps(0.13, 0.1), steel2, 0, -0.12, 0, el);
      mesh(sph(0.25), steel, 0, -0.35, 0.04, el).scale.set(1, 0.95, 1.05);
      for (let i = -1; i <= 1; i++) mesh(sph(0.05, 8, 6), steel2, i * 0.09, -0.37, 0.26, el, false);
      R.arms.push(p); R.elbows.push(el);
    }
    return R;
  },
  // Cleaver Troll: chubby mossy troll with tusks and a notched cleaver
  troll(team) {
    const R = rig(); R.baseR = 0.65; R.height = 2.0;
    const g = R.group, skin = mk(R, 0x7f9a6a), skin2 = mk(R, 0x6b845a), moss = mk(R, 0x5f8a3a), leather = mk(R, 0x7a5232), tc = mk(R, TEAMC[team]), bone = mk(R, 0xf3ead6), steel = mk(R, 0xc9d0da);
    for (const s2 of [-1, 1]) { const p = piv(g, s2 * 0.26, 0.5, 0); mesh(caps(0.15, 0.04), skin2, 0, -0.08, 0, p); const kn = piv(p, 0, -0.2, 0); mesh(sph(0.14), skin2, 0, 0, 0.02, kn); mesh(caps(0.14, 0.03), skin2, 0, -0.05, 0, kn); mesh(sph(0.18), skin2, 0, -0.18, 0.08, kn).scale.set(1.1, 0.55, 1.4); R.legs.push(p); R.knees.push(kn); }
    const body = piv(g, 0, 0.95, 0); R.body = body;
    mesh(sph(0.55), skin, 0, 0, 0, body).scale.set(1.05, 0.95, 0.92);
    mesh(sph(0.4), mk(R, 0x93ad7c), 0, -0.08, 0.2, body).scale.set(1, 0.95, 0.7);
    mesh(rbox(0.7, 0.24, 0.6), tc, 0, -0.4, 0, body);
    const strap = mesh(tor(0.58, 0.04), leather, 0, 0.05, 0, body); strap.rotation.set(PI / 2, 0.6, 0);
    for (const [x, y, z, r] of [[-0.3, 0.42, -0.1, 0.16], [0.25, 0.45, -0.15, 0.13], [0, 0.5, -0.25, 0.12]]) mesh(sph(r), moss, x, y, z, body).scale.set(1.3, 0.5, 1.2);
    const head = piv(g, 0, 1.55, 0.18); R.head = head;
    mesh(sph(0.3), skin, 0, 0, 0, head).scale.set(1.1, 0.95, 1);
    face(R, head, 0.3, { style: 'angry', mouth: 'grin', pupil: 0x8a1a1a, brow: 0x3a4a2a, eyeY: 0.18, eyeSize: 0.26 });
    mesh(sph(0.11), skin2, 0, 0, 0.3, head).scale.set(1.2, 0.9, 0.9);
    for (const s2 of [-1, 1]) { const t2 = mesh(cone(0.045, 0.16, 8), bone, s2 * 0.12, -0.14, 0.24, head, false); t2.rotation.set(-0.3, 0, -s2 * 0.25); }
    for (const s2 of [-1, 1]) { const ear = mesh(cone(0.09, 0.3, 10), skin, s2 * 0.32, 0.04, -0.02, head); ear.rotation.z = -s2 * 1.3; ear.scale.set(1, 1, 0.5); }
    mesh(sph(0.12), moss, 0, 0.27, -0.05, head).scale.set(1.2, 0.6, 1.2);
    for (const s2 of [-1, 1]) {
      const p = piv(g, s2 * 0.62, 1.3, 0);
      mesh(caps(0.13, 0.14), skin, 0, -0.16, 0, p);
      const el = piv(p, 0, -0.36, 0); mesh(sph(0.13), skin2, 0, 0, 0, el);
      mesh(caps(0.13, 0.12), skin, 0, -0.14, 0, el); mesh(sph(0.19), skin2, 0, -0.34, 0.03, el);
      mesh(tor(0.14, 0.035), leather, 0, -0.14, 0, el).rotation.x = PI / 2;
      R.arms.push(p); R.elbows.push(el); R.hands.push(piv(el, 0, -0.36, 0.05));
    }
    // the cleaver: big notched blade on a wrapped handle
    const cl = piv(R.hands[0], 0, 0, 0); cl.rotation.x = -0.4;
    mesh(cyl(0.05, 0.05, 0.55, 10), leather, 0, 0, 0.18, cl).rotation.x = PI / 2;
    mesh(tor(0.05, 0.02), bone, 0, 0, 0.45, cl).rotation.x = PI / 2;
    const blade = piv(cl, 0, 0.12, 0.85);
    mesh(rbox(0.07, 0.62, 0.7), steel, 0, 0, 0, blade);
    mesh(rbox(0.08, 0.1, 0.72), mk(R, 0xeef4ff), 0, 0.28, 0, blade, false);
    mesh(sph(0.07, 10, 8), mk(R, 0x5a5f6e), 0, -0.05, 0.12, blade, false).scale.set(1.4, 1, 1);
    for (let i = 0; i < 3; i++) mesh(box(0.09, 0.08, 0.08), mk(R, 0x8f9aab), 0, 0.31, -0.25 + i * 0.22, blade, false);
    return R;
  },
});
MODELS.golemite = MODELS.golem;
MODELS.sapling = MODELS.brute;
function buildModel(key, team, kind) {
  const f = (kind === 'building' && key === 'swarm') ? MODELS.hive : (MODELS[key] || MODELS.squire);
  const R = f(team);
  mergeRig(R, key + '|' + team + '|' + kind);
  for (const m of R.mats) m.userData.e0 = { c: m.emissive.clone(), i: m.emissiveIntensity };
  return R;
}

// ---------- Particles ----------
const CRACK = canvasTex(256, 256, g => {
  g.translate(128, 128);
  const crater = g.createRadialGradient(0, 0, 0, 0, 0, 42); crater.addColorStop(0, 'rgba(40,28,18,0.85)'); crater.addColorStop(1, 'rgba(40,28,18,0)');
  g.fillStyle = crater; g.beginPath(); g.arc(0, 0, 42, 0, PI * 2); g.fill();
  g.lineCap = 'round';
  for (let i = 0; i < 11; i++) {
    let a = i / 11 * PI * 2 + Math.random() * 0.3, r = 12, x = Math.cos(a) * r, y = Math.sin(a) * r;
    g.strokeStyle = 'rgba(45,32,20,0.9)'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(x, y);
    while (r < 120) { r += 12 + Math.random() * 14; a += (Math.random() - 0.5) * 0.45; x = Math.cos(a) * r; y = Math.sin(a) * r; g.lineTo(x, y); g.lineWidth = Math.max(1.2, 5 - r / 30); }
    g.stroke();
    if (Math.random() < 0.6) { g.lineWidth = 2; g.beginPath(); g.moveTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6); g.lineTo(Math.cos(a + 0.4) * r * 0.85, Math.sin(a + 0.4) * r * 0.85); g.stroke(); }
  }
});
const DECALS = [];
function addCrack(x, y, r) {
  const m = mesh(new THREE.CircleGeometry(r, 32), flat(new THREE.MeshBasicMaterial({ map: CRACK, transparent: true, opacity: 0.9, depthWrite: false })), wx(x), 0.045, wz(y), scene, false);
  m.rotation.set(-PI / 2, 0, Math.random() * PI * 2); m.renderOrder = 1;
  DECALS.push({ m, t: 2.6 });
}
function tickDecals(dt) {
  for (let i = DECALS.length - 1; i >= 0; i--) {
    const d = DECALS[i]; d.t -= dt;
    d.m.material.opacity = Math.min(0.9, d.t / 0.9);
    if (d.t <= 0) { scene.remove(d.m); d.m.geometry.dispose(); d.m.material.dispose(); DECALS.splice(i, 1); }
  }
}
const PARTS = [], FREE = [];
function emit(x, y, h, n, o = {}) {
  for (let i = 0; i < n; i++) {
    if (PARTS.length > 600) return;
    let sp = FREE.pop();
    if (!sp) sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, transparent: true, depthWrite: false }));
    sp.material.map = o.tex || GLOW;
    sp.material.color.set(o.color ?? 0xffffff);
    sp.material.blending = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    sp.material.opacity = o.alpha ?? 1;
    sp.material.rotation = Math.random() * PI * 2;
    const a = Math.random() * PI * 2, s = (o.speed ?? 2) * (0.4 + Math.random() * 0.8);
    sp.position.set(wx(x) + (Math.random() - 0.5) * (o.spread ?? 0.3), h + Math.random() * (o.hj ?? 0.2), wz(y) + (Math.random() - 0.5) * (o.spread ?? 0.3));
    sp.userData = { vx: Math.cos(a) * s, vy: (o.up ?? 2) * (0.5 + Math.random()), vz: Math.sin(a) * s, life: (o.life ?? 0.6) * (0.7 + Math.random() * 0.6), grav: o.grav ?? 4,
      size: o.size ?? 0.35, grow: o.grow ?? 1, a0: o.alpha ?? 1, spin: o.spin ? (Math.random() - 0.5) * o.spin : 0, drag: o.drag ?? 0 };
    sp.userData.max = sp.userData.life;
    sp.scale.setScalar(sp.userData.size);
    scene.add(sp); PARTS.push(sp);
  }
}
function tickParticles(dt) {
  for (let i = PARTS.length - 1; i >= 0; i--) {
    const p = PARTS[i], u = p.userData;
    u.life -= dt;
    if (u.life <= 0) { scene.remove(p); PARTS.splice(i, 1); FREE.push(p); continue; }
    u.vy -= u.grav * dt;
    if (u.drag) { const d = Math.exp(-u.drag * dt); u.vx *= d; u.vz *= d; u.vy *= d; }
    p.position.x += u.vx * dt; p.position.y += u.vy * dt; p.position.z += u.vz * dt;
    if (p.position.y < 0.05) { p.position.y = 0.05; u.vy *= -0.3; u.vx *= 0.7; u.vz *= 0.7; }
    p.material.rotation += u.spin * dt;
    const k = u.life / u.max;
    p.material.opacity = u.a0 * Math.min(1, k * 1.8);
    p.scale.setScalar(u.size * (1 + (1 - k) * u.grow));
  }
}
const FX = {
  dust: (x, y, n = 10, s = 1) => emit(x, y, 0.1, n, { tex: PUFF, color: 0xeadcb8, speed: 2.2 * s, up: 0.8, life: 0.6, grav: 1, size: 0.45 * s, alpha: 0.8, grow: 1.3, drag: 3, spin: 2 }),
  step: (x, y) => emit(x, y, 0.08, 1, { tex: PUFF, color: 0xe8dcbc, speed: 0.4, up: 0.4, life: 0.4, grav: 0, size: 0.22, alpha: 0.6, grow: 1.2 }),
  puff: (x, y, h, s = 1) => emit(x, y, h, 9, { tex: PUFF, color: 0xffffff, speed: 2.2 * s, up: 1.2, life: 0.55, grav: 0.3, size: 0.55 * s, alpha: 0.95, grow: 1.4, drag: 4, spin: 3 }),
  stars: (x, y, h, n = 6, col = 0xffe066) => emit(x, y, h, n, { tex: STAR, color: col, speed: 3, up: 3, life: 0.55, grav: 7, size: 0.28, spin: 10 }),
  fire: (x, y, n, r = 1) => {
    emit(x, y, 0.3, n, { color: 0xff8a2a, add: true, speed: 4 * r, up: 3, life: 0.5, grav: 2, size: 0.6 * r, drag: 2 });
    emit(x, y, 0.4, n / 2 | 0, { tex: PUFF, color: 0x5a5560, speed: 1.6 * r, up: 2, life: 1.1, grav: -0.6, size: 0.7 * r, alpha: 0.65, grow: 2, drag: 2, spin: 1.5 });
    emit(x, y, 0.3, n / 3 | 0, { tex: STAR, color: 0xffd34d, add: true, speed: 5 * r, up: 4, life: 0.4, grav: 8, size: 0.25, spin: 12 });
  },
  sparks: (x, y, h, col = 0xfff2b0, n = 5) => emit(x, y, h, n, { color: col, add: true, speed: 3.2, up: 2.2, life: 0.25, grav: 6, size: 0.18 }),
  ice: (x, y, r) => { emit(x, y, 0.4, 24, { color: 0xbff3ff, add: true, speed: 3 * r / 3, up: 2.5, life: 0.7, grav: 4, size: 0.3, spread: r }); emit(x, y, 0.4, 10, { tex: STAR, color: 0xe6fdff, speed: 2, up: 2.5, life: 0.7, grav: 4, size: 0.3, spread: r, spin: 6 }); },
  leaves: (x, y, r) => emit(x, y, 0.5, 16, { tex: STAR, color: 0x7fd65a, speed: 2, up: 2, life: 0.7, grav: 4, size: 0.2, spread: r, spin: 8 }),
  heal: (x, y, r) => emit(x, y, 0.3, 14, { tex: STAR, color: 0x8dff9a, add: true, speed: 0.6, up: 2.2, life: 0.8, grav: -0.5, size: 0.24, spread: r * 1.4, spin: 3 }),
  confetti: (x, y, n = 40) => { for (const c of [0xff6b6e, 0x6ea0ff, 0xffd34d, 0x8dff9a, 0xff9ad5]) emit(x, y, 1.5, n / 5 | 0, { tex: STAR, color: c, speed: 4, up: 6, life: 1.4, grav: 6, size: 0.22, spin: 14, drag: 0.8 }); },
};

// ---------- Rigid bits: ragdolls and debris ----------
const BODIES = [];
const chunkMats = {};
const chunkMat = c => chunkMats[c] || (chunkMats[c] = M(c));
function debris(x, y, h, n, colors, size = 0.2, power = 1) {
  for (let i = 0; i < n; i++) {
    if (BODIES.length > 90) return;
    const s = size * (0.6 + Math.random() * 0.8);
    const m = mesh(Math.random() < 0.5 ? rbox(s, s * 0.8, s) : sph(s * 0.6, 8, 6), chunkMat(colors[i % colors.length]), wx(x) + (Math.random() - 0.5) * 0.6, h, wz(y) + (Math.random() - 0.5) * 0.6, scene);
    const a = Math.random() * PI * 2, sp = (2 + Math.random() * 3) * power;
    BODIES.push({ obj: m, vel: new THREE.Vector3(Math.cos(a) * sp, (3 + Math.random() * 4) * power, Math.sin(a) * sp), spin: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14), t: 0, life: 1.6 + Math.random() * 0.6, ground: s * 0.35, chunk: true });
  }
}
function ragdoll(v, e) {
  if (BODIES.length > 90) { disposeView(v); return; }
  // fling away from the nearest enemy
  let ax = (Math.random() - 0.5), az = (Math.random() - 0.5), best = 1e9;
  for (const o of S.ents) if (o.alive && o.team !== e.team) { const d = Math.hypot(o.x - e.x, o.y - e.y); if (d < best) { best = d; ax = e.x - o.x; az = e.y - o.y; } }
  const L = Math.hypot(ax, az) || 1, power = e.kind === 'troop' ? 1 / Math.max(0.6, v.scale) : 0.5;
  v.ring.visible = false; if (v.modRing) v.modRing.visible = false;
  v.holder.rotation.order = 'YXZ';
  const limbs = [...v.R.legs, ...v.R.arms, ...v.R.wings, ...v.R.tails].map(o => ({ o, s: (Math.random() - 0.5) * 18 }));
  for (const j of [...v.R.elbows, ...v.R.knees]) if (j) limbs.push({ o: j, s: (Math.random() - 0.5) * 10 });
  if (v.R.head) limbs.push({ o: v.R.head, s: (Math.random() - 0.5) * 8 });
  for (const eg of v.R.eyes) eg.scale.set(1, 0.15, 1); // X_X squint
  BODIES.push({ view: v, vel: new THREE.Vector3(ax / L * 2.2 * power, (3.2 + Math.random() * 1.5) * power, az / L * 2.2 * power),
    spin: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9), limbs, t: 0, life: 1.9, ground: 0.18 * v.scale + 0.05, bounces: 0, ex: e.x, ey: e.y });
}
function tickBodies(dt) {
  for (let i = BODIES.length - 1; i >= 0; i--) {
    const b = BODIES[i]; b.t += dt;
    const obj = b.chunk ? b.obj : b.view.holder, root = b.chunk ? b.obj : b.view.root;
    b.vel.y -= 16 * dt;
    root.position.x += b.vel.x * dt; root.position.z += b.vel.z * dt;
    obj.position.y += b.vel.y * dt;
    obj.rotation.x += b.spin.x * dt; obj.rotation.y += b.spin.y * dt; obj.rotation.z += b.spin.z * dt;
    if (obj.position.y < b.ground && b.vel.y < 0) {
      obj.position.y = b.ground; b.vel.y *= -0.38; b.vel.x *= 0.55; b.vel.z *= 0.55; b.spin.multiplyScalar(0.5);
      if (!b.chunk && b.bounces++ < 2 && Math.abs(b.vel.y) > 0.5) FX.dust(root.position.x + W / 2, root.position.z + H / 2, 4, 0.6);
      if (!b.chunk && b.bounces > 1) { obj.rotation.x += (Math.sign(obj.rotation.x || 1) * 1.45 - obj.rotation.x) * 0.5; obj.rotation.z *= 0.5; } // flop over
    }
    if (b.limbs) for (const l of b.limbs) { l.o.rotation.x += l.s * dt; l.o.rotation.z += l.s * 0.4 * dt; l.s *= Math.exp(-2.5 * dt); }
    const fade = b.life - b.t;
    if (fade < 0.45) {
      const k = Math.max(0.01, fade / 0.45);
      if (b.chunk) obj.scale.setScalar(k); else { obj.scale.setScalar(k * (b.view.baseScale || 1)); }
    }
    if (b.t >= b.life) {
      if (b.chunk) scene.remove(b.obj);
      else { FX.puff(root.position.x + W / 2, root.position.z + H / 2, 0.3, 0.7); FX.stars(root.position.x + W / 2, root.position.z + H / 2, 0.4, 4, 0xffffff); disposeView(b.view); }
      BODIES.splice(i, 1);
    }
  }
}

// ---------- Towers ----------
function buildTower(e) {
  const root = new THREE.Group(), g = new THREE.Group(); root.add(g);
  const stone = M(0xc4c0b6), dark = M(0x9a968c), team = M(TEAMC[e.team]), wood = M(0x8a5a32);
  const gold = M(0xf6cf55), iron = M(0x4a4e58), win = M(0x2a2236, { outline: false });
  const mats = [stone, dark, team, wood, gold, iron];
  const face0 = e.team === 'blue' ? -1 : 1;
  let aim, top, barrelRef = null;
  if (e.king) {
    mesh(rbox(3.3, 0.4, 3.3), dark, 0, 0.18, 0, g);
    mesh(rbox(2.9, 2.0, 2.9), stone, 0, 1.35, 0, g);
    mesh(rbox(3.02, 0.24, 3.02), team, 0, 0.95, 0, g);
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) { mesh(rbox(0.36, 0.34, 0.28), stone, -1.2 + i * 0.6, 2.5, s * 1.32, g); mesh(rbox(0.28, 0.34, 0.36), stone, s * 1.32, 2.5, -1.2 + i * 0.6, g); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      mesh(cyl(0.45, 0.52, 2.9, 16), stone, sx * 1.35, 1.45, sz * 1.35, g);
      mesh(cone(0.62, 1.05, 16), team, sx * 1.35, 3.42, sz * 1.35, g);
      mesh(sph(0.08, 8, 6), gold, sx * 1.35, 4.0, sz * 1.35, g);
      mesh(rbox(0.16, 0.3, 0.05), win, sx * 1.35, 2.0, sz * 1.35 - face0 * 0.48, g, false);
    }
    mesh(rbox(0.95, 1.05, 0.12), wood, 0, 0.85, -face0 * 1.47, g); mesh(dome(0.47, 0.5), wood, 0, 1.37, -face0 * 1.47, g).scale.set(1, 1, 0.25);
    mesh(rbox(1.5, 0.55, 0.06), team, 0, 1.9, -face0 * 1.48, g); mesh(sph(0.1, 10, 8), gold, 0, 1.9, -face0 * 1.53, g, false);
    aim = piv(g, 0, 2.45, 0);
    const barrel = mesh(cyl(0.2, 0.27, 1.2, 16), iron, 0, 0.15, 0.35, aim); barrel.rotation.x = PI / 2 - 0.15; barrelRef = barrel;
    mesh(tor(0.22, 0.05), gold, 0, 0.22, 0.92, aim).rotation.x = 0.15;
    mesh(rbox(0.75, 0.32, 0.85), wood, 0, -0.05, 0, aim);
    const crown = piv(g, 0, 3.05, -0.1);
    mesh(cyl(0.4, 0.34, 0.26, 16), gold, 0, 0, 0, crown);
    for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; mesh(cone(0.08, 0.28, 8), gold, Math.cos(a) * 0.35, 0.25, Math.sin(a) * 0.35, crown); mesh(sph(0.04, 6, 4), gold, Math.cos(a) * 0.35, 0.4, Math.sin(a) * 0.35, crown, false); }
    mesh(sph(0.08, 10, 8), M(0xe5484d, { emissive: 0x7a0000 }), 0, 0.05, 0.37, crown, false);
    top = 3.7;
  } else {
    mesh(cyl(1.22, 1.35, 0.38, 20), dark, 0, 0.18, 0, g);
    mesh(cyl(1.0, 1.15, 1.9, 20), stone, 0, 1.3, 0, g);
    mesh(cyl(1.18, 1.18, 0.22, 20), team, 0, 0.9, 0, g);
    mesh(cyl(1.25, 1.05, 0.28, 20), dark, 0, 2.3, 0, g);
    for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2 + PI / 8; mesh(rbox(0.34, 0.34, 0.26), stone, Math.cos(a) * 1.07, 2.6, Math.sin(a) * 1.07, g).rotation.y = -a; }
    mesh(rbox(0.75, 0.9, 0.06), team, 0, 1.45, -face0 * 1.08, g);
    mesh(rbox(0.18, 0.32, 0.05), win, 0.55, 1.6, -face0 * 0.98, g, false); mesh(rbox(0.18, 0.32, 0.05), win, -0.55, 1.6, -face0 * 0.98, g, false);
    mesh(cyl(0.035, 0.035, 1.3, 6), wood, 0.75, 3.0, 0.4, g);
    const flag = mesh(rbox(0.05, 0.38, 0.58), team, 0.75, 3.45, 0.68, g); root.userData.flag = flag;
    aim = piv(g, 0, 2.45, 0);
    const archer = rig(); toonie(archer, e.team, { shirt: 0x2f7b46, face: { style: 'angry', mouth: 'flat' } });
    archer.group.scale.setScalar(0.95); aim.add(archer.group);
    const cap = mesh(cone(0.3, 0.3, 16), M(0x2a5f36), 0, archer.hr * 0.75, -0.04, archer.head); cap.rotation.x = -0.45; cap.scale.set(1, 1, 1.4);
    const bow = mesh(tor(0.38, 0.03, PI), wood, 0.05, 0, 0.12, archer.hands[1]); bow.rotation.set(0, PI / 2, PI / 2);
    archer.arms[1].rotation.x = -1.3; archer.arms[0].rotation.x = -1.1;
    mats.push(...archer.mats); root.userData.archer = archer;
    top = 3.6;
  }
  aim.rotation.y = e.team === 'blue' ? PI : 0;
  const rubble = new THREE.Group(); rubble.visible = false; root.add(rubble);
  seed = e.id * 97 + 3;
  for (let i = 0; i < 10; i++) { const k = mesh(rbox(0.5, 0.4, 0.5), stone, (srand() - 0.5) * e.r * 1.6, 0.15, (srand() - 0.5) * e.r * 1.6, rubble); k.rotation.set(srand() * 3, srand() * 3, 0); k.scale.setScalar(0.6 + srand()); }
  mesh(cyl(0.1, 0.1, 0.8, 6), wood, 0.3, 0.3, -0.2, rubble).rotation.z = 1.1;
  const scorch = mesh(new THREE.CircleGeometry(e.r * 1.25, 24), flat(new THREE.MeshBasicMaterial({ color: 0x2a2620, transparent: true, opacity: 0.4, depthWrite: false })), 0, 0.03, 0, rubble, false);
  scorch.rotation.x = -PI / 2;
  { const keep = new Set([aim, rubble, root.userData.flag, barrelRef].filter(Boolean)); if (root.userData.archer) rigKeep(root.userData.archer, keep); mergeTree(root, keep, mats); }
  for (const m of mats) m.userData.e0 = { c: m.emissive.clone(), i: m.emissiveIntensity };
  root.position.set(wx(e.x), 0, wz(e.y));
  scene.add(root);
  return { root, g, rubble, aim, mats, top, tower: true, wasAlive: true, fx: '', lastAtk: 0, barrel: barrelRef };
}

// ---------- Unit views ----------
function makeRune(team, r) {
  const g = new THREE.Group(); g.position.y = 0.07;
  const col = TEAMLITE[team];
  const mat = op => flat(new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  const ring = (a, b, op) => { const m = mesh(new THREE.RingGeometry(a, b, 48), mat(op), 0, 0, 0, g, false); m.rotation.x = -PI / 2; m.userData.op = op; };
  ring(r * 0.95, r * 1.05, 0.9); ring(r * 0.62, r * 0.68, 0.7);
  const disc = mesh(new THREE.CircleGeometry(r * 0.6, 32), mat(0.25), 0, 0, 0, g, false); disc.rotation.x = -PI / 2; disc.userData.op = 0.25;
  for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; const d = mesh(new THREE.CircleGeometry(r * 0.09, 3), mat(0.9), Math.cos(a) * r * 0.82, 0, Math.sin(a) * r * 0.82, g, false); d.rotation.set(-PI / 2, 0, a); d.userData.op = 0.9; }
  g.children.forEach(c => c.renderOrder = 3);
  return g;
}
function buildUnitView(e) {
  const R = buildModel(e.key, e.team, e.kind);
  const root = new THREE.Group();
  const holder = new THREE.Group(); holder.add(R.group); root.add(holder);
  const s = e.r / R.baseR * (e.kind === 'troop' ? 1.35 : 1); R.group.scale.setScalar(s);
  const ally = e.team === myTeam() && e.owner >= 0 && e.owner !== S.me;
  const ringM = flat(new THREE.MeshBasicMaterial({ color: ally ? TEAMLITE[e.team] : TEAMC[e.team], transparent: true, opacity: 0.85, depthWrite: false }));
  const ring = mesh(new THREE.RingGeometry(e.r * 0.82, e.r * 1.04, 32), ringM, 0, 0.05, 0, root, false); ring.rotation.x = -PI / 2; ring.renderOrder = 2;
  let modRing = null;
  if (e.mod) {
    modRing = mesh(new THREE.RingGeometry(e.r * 1.07, e.r * 1.2, 32), flat(new THREE.MeshBasicMaterial({ color: hexStr(RARITY[e.mod].col), transparent: true, opacity: 0.95, depthWrite: false })), 0, 0.05, 0, root, false);
    modRing.rotation.x = -PI / 2; modRing.renderOrder = 2;
  }
  root.position.set(wx(e.x), 0, wz(e.y));
  root.rotation.y = e.team === 'blue' ? PI : 0;
  scene.add(root);
  let rune = null, beam = null;
  if (e.deploy > 0.2 && !e.under) {
    FX.dust(e.x, e.y, 8, Math.max(0.6, e.r * 1.6));
    rune = makeRune(e.team, Math.max(0.55, e.r * 1.25)); root.add(rune);
    beam = mesh(cyl(0.08, Math.max(0.4, e.r), 5, 16), flat(new THREE.MeshBasicMaterial({ color: TEAMLITE[e.team], transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })), 0, 2.5, 0, root, false);
  }
  return { root, holder, R, ring, modRing, lx: e.x, ly: e.y, yaw: root.rotation.y, scale: s, baseScale: 1,
    h: R.height * s + R.airH, fx: '', walk: Math.random() * 6, blink: 1 + Math.random() * 3, land: 0, hurt: 0, lastHp: e.hp, deployed: e.deploy <= 0, sq: 1, sqv: 0,
    spd: 0, amp: 0, yawVel: 0, flinch: 0, rune, runeT: 1, beam };
}
function setEmissive(mats, state) {
  for (const m of mats) {
    const e0 = m.userData.e0;
    if (state === 'flash') { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = 0.55; }
    else if (state === 'frozen') { m.emissive.setHex(0x4fc3ff); m.emissiveIntensity = 0.5; }
    else if (state === 'rage') { m.emissive.setHex(0xff2a40); m.emissiveIntensity = 0.3; }
    else if (state === 'burn') { m.emissive.setHex(0xff6a00); m.emissiveIntensity = 0.28; }
    else if (e0) { m.emissive.copy(e0.c); m.emissiveIntensity = e0.i; }
  }
}
function setOpacity(mats, a) {
  for (const m of mats) { if (m.userData.op0 === undefined) m.userData.op0 = { t: m.transparent, o: m.opacity }; m.transparent = a < 1 || m.userData.op0.t; m.opacity = a < 1 ? a * m.userData.op0.o : m.userData.op0.o; }
}
const angLerp = (a, b, k) => { const d = ((b - a + PI) % (PI * 2) + PI * 2) % (PI * 2) - PI; return a + d * k; };
const easeOut = k => 1 - (1 - k) * (1 - k);

const angDiff = (a, b) => ((b - a + PI) % (PI * 2) + PI * 2) % (PI * 2) - PI;
const easeOutBack = k => { const c = 1.7; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
const BIG_SWING = ['golem', 'golemite', 'brute', 'sapling', 'crucible', 'abastion'];
const HEAVY_STEP = ['abastion', 'troll', 'golem'];
// How each character moves. gait: march | run | sneak | lumber | glide | scamper | stomp | waddle
// idle: ready | fidget | scan | brace | sway | hop | float | breathe.  swing: slash | thrust | overhead | flurry | spin | punch
const STYLE_DEF = { gait: 'walk', idle: 'none', swing: 'slash' };
const STYLE = {
  squire:    { gait: 'march', idle: 'ready', swing: 'slash' },
  slingers:  { gait: 'scamper', tempo: 1.35, bounce: 1.7, idle: 'fidget' },
  mage:      { gait: 'glide', bounce: 0.2, idle: 'float' },
  longbow:   { gait: 'walk', stride: 1.3, tempo: 0.85, idle: 'scan' },
  bastion:   { gait: 'stomp', tempo: 0.8, bounce: 0.5, idle: 'brace', swing: 'thrust' },
  shade:     { gait: 'sneak', crouch: 0.5, tempo: 1.2, bounce: 0.35, idle: 'sway', swing: 'flurry' },
  imps:      { gait: 'scamper', tempo: 1.6, bounce: 2.0, idle: 'hop', swing: 'overhead' },
  tunneler:  { gait: 'waddle', tempo: 1.1, roll: 0.16, idle: 'fidget', swing: 'overhead' },
  militia:   { gait: 'march', idle: 'ready', swing: 'thrust' },
  mender:    { gait: 'glide', bounce: 0.2, idle: 'float' },
  skyblade:  { gait: 'run', stride: 1.3, lean: 1.8, idle: 'ready', swing: 'spin' },
  hexwarden: { gait: 'glide', bounce: 0.2, idle: 'float' },
  tinker:    { gait: 'waddle', tempo: 1.2, roll: 0.12, idle: 'fidget' },
  troll:     { gait: 'lumber', tempo: 0.75, roll: 0.14, crouch: 0.2, bounce: 0.7, idle: 'breathe', swing: 'overhead' },
  abastion:  { gait: 'stomp', tempo: 0.8, bounce: 0.6, roll: 0.05, idle: 'breathe', swing: 'punch' },
  golem:     { gait: 'lumber', tempo: 0.6, roll: 0.12, bounce: 0.5, idle: 'breathe', swing: 'punch' },
  golemite:  { gait: 'lumber', tempo: 0.8, roll: 0.12, idle: 'breathe', swing: 'punch' },
  brute:     { gait: 'lumber', tempo: 0.8, roll: 0.1, idle: 'sway', swing: 'spin' },
  sapling:   { gait: 'lumber', tempo: 0.9, roll: 0.1, idle: 'sway', swing: 'spin' },
};
function updateUnit(v, e, now, dt) {
  const R = v.R;
  const dx = e.x - v.lx, dy = e.y - v.ly, moved = Math.hypot(dx, dy);
  v.lx = e.x; v.ly = e.y;
  v.root.position.set(wx(e.x), 0, wz(e.y));
  const kb = e.kbT > 0;
  v.spd += (Math.min(dt > 0 ? moved / dt : 0, 4) - v.spd) * Math.min(1, dt * 10);
  const ranged = e.proj || e.range > 2;
  // ---- facing: springy turn toward target or travel direction
  let face = null;
  if (!kb && e.possess && e.possess.ax !== undefined && (e.possess.hold || e.atk > 0 || moved < 0.002)) {
    const a = e.possess.owner === undefined && e.owner === S.me && typeof AIM !== 'undefined' && AIM ? AIM : { x: e.possess.ax, y: e.possess.ay };
    if (Math.hypot(a.x - e.x, a.y - e.y) > 0.2) face = Math.atan2(a.x - e.x, a.y - e.y);
  } else if (!kb) {
    if (e.target && e.target.alive && (e.atk > 0 || e.windup > 0 || edge(e, e.target) <= e.range + 0.2)) face = Math.atan2(e.target.x - e.x, e.target.y - e.y);
    else if (moved > 0.002) face = Math.atan2(dx, dy);
  }
  if (R.aim) { if (e.target && e.target.alive) R.aim.rotation.y = angLerp(R.aim.rotation.y, Math.atan2(e.target.x - e.x, e.target.y - e.y) - v.root.rotation.y, Math.min(1, dt * 10)); }
  else if (e.kind === 'troop') {
    if (face !== null) v.yawVel += angDiff(v.yaw, face) * 170 * dt;
    v.yawVel *= Math.exp(-17 * dt); v.yaw += v.yawVel * dt; v.root.rotation.y = v.yaw;
  }
  // ---- walk cycle, scaled by how fast the troop is actually moving; each character has its own gait
  const ST = STYLE[e.key] || STYLE_DEF;
  const walking = v.spd > 0.12 && e.kind === 'troop' && !kb && !e.under;
  const amp = walking ? clamp(v.spd / Math.max(0.6, e.speed || 1), 0.35, 1.2) : 0;
  v.amp += (amp - v.amp) * Math.min(1, dt * 8);
  const prevW = v.walk;
  if (walking) v.walk += dt * (6 + (e.speed || 1) * 5) * Math.max(0.6, amp) * (ST.tempo || 1);
  const sw = Math.sin(v.walk) * v.amp, cw = Math.cos(v.walk);
  if (walking && !R.airH && Math.floor(prevW / PI) !== Math.floor(v.walk / PI)) {
    if (HEAVY_STEP.includes(e.key)) { FX.dust(e.x, e.y, 4, 0.75); if (e.key !== 'golem') S.shake = Math.max(S.shake || 0, 0.03); }
    else if (Math.random() < 0.7) FX.step(e.x, e.y);
  }
  const wu = e.windup || 0, atkK = e.atk > 0 ? e.atk / 0.18 : 0;
  const leaping = !!(e.dashing && e.dashing.leap), lt = leaping ? clamp(e.dashing.t || 0, 0, 1) : 0;
  const idle = !walking && atkK <= 0 && wu <= 0.05 && !leaping;
  v.idleT = idle ? (v.idleT || 0) + dt : 0;
  // a new strike starts: alternate hands for dual-wielders and punchers
  if (atkK > 0.85 && !v.atkOn) { v.atkOn = true; v.flip = !v.flip; } else if (atkK <= 0) v.atkOn = false;
  if (v.land > 0) v.land = Math.max(0, v.land - dt * 2.5);
  // ---- knees: bend to lift each foot, crouch before leaps, sink on landings
  let crouch = (ST.crouch || 0) * (0.5 + v.amp * 0.5);
  if (!ranged) crouch += wu * (ST.swing === 'overhead' ? 0.35 : 0.5);
  if (e.leapPrep > 0) crouch = 1.15;
  if (leaping) crouch = lt < 0.12 ? 0.05 : lt < 0.78 ? 1.25 : 0.3;
  crouch = Math.max(crouch, (v.land || 0) * 1.5);
  if (ST.idle === 'ready' && idle) crouch += 0.2 + Math.sin(now * 5.5 + e.id) * 0.08;           // bouncing on the toes
  const four = R.legs.length > 2, stride = 0.8 * (ST.stride || 1);
  R.legs.forEach((l, i) => {
    const sd = i % 2 ? 1 : -1, kn = R.knees[i];
    const liftK = kn ? Math.max(0, -cw * sd) * v.amp * (ST.stride || 1) : 0;
    const kT = kn ? crouch + liftK * 1.15 + v.amp * 0.15 : 0;
    const tgt = sw * stride * sd * (four && i > 1 ? -1 : 1) - kT * 0.5;
    l.rotation.x += (tgt - l.rotation.x) * Math.min(1, dt * 20);
    if (ST.gait === 'waddle' && !four) l.rotation.z = sd * -0.12 * (0.5 + v.amp);
    if (kn) kn.rotation.x += (kT - kn.rotation.x) * Math.min(1, dt * 22);
  });
  R.crouch = crouch;
  // ---- arms: shoulder + elbow, shaped by the gait and the character's attack style
  const strike = atkK > 0 ? -2.4 * easeOutBack(atkK) : 0;
  const big = BIG_SWING.includes(e.key), style = ST.swing || 'slash';
  const g = ST.gait, gSwing = { march: 1.5, run: 1.25, sneak: 0.35, lumber: 1.0, glide: 0.2, scamper: 1.7, stomp: 0.8, waddle: 0.9 }[g] ?? 0.9;
  const breath = Math.sin(now * 1.7 + e.id) * 0.05;
  R.arms.forEach((a, i) => {
    const el = R.elbows[i], sd = i === 0 ? -1 : 1;
    if (a.userData.z0 === undefined) a.userData.z0 = a.rotation.z;
    let tgt, eT = -0.25 + breath, zT = a.userData.z0;
    const swingA = sd * sw * 0.6 * gSwing;
    // elbows follow the gait
    if (g === 'run') eT = -1.25 - Math.max(0, -swingA) * 0.4;
    else if (g === 'sneak') eT = -1.0;
    else if (g === 'march') eT = -0.12;
    else if (g === 'lumber') eT = -0.12 - v.amp * 0.15;
    else if (g === 'scamper') eT = -0.6 + Math.sin(v.walk * 2 + i) * 0.5 * v.amp;
    else eT -= Math.max(0, -swingA) * 0.6;
    if (g === 'waddle') zT += -sd * 0.35 * (0.4 + v.amp);
    if (g === 'glide') zT += -sd * (0.18 + Math.sin(now * 1.5 + e.id) * 0.05);
    const twoHand = style === 'overhead' && big;
    const striker = style === 'flurry' || style === 'punch' ? i === (v.flip ? 1 : 0) : (i === 0 || big || twoHand);
    if (ranged) {
      tgt = swingA * 0.6 - wu * 1.0 - atkK * 0.5 + (atkK > 0.6 ? 0.4 : 0);
      eT = -0.7 - wu * 0.6 + atkK * 0.6;
    } else if (striker) {
      if (style === 'thrust' || style === 'flurry') {
        tgt = swingA * 0.5 + wu * 0.5 - (atkK > 0 ? 1.45 * easeOutBack(atkK) : 0);
        eT = atkK > 0 ? -0.05 : eT - wu * 1.4;
      } else if (style === 'overhead') {
        tgt = swingA * 0.5 - wu * 2.7 + (atkK > 0 ? -0.35 : 0);       // raise high, then chop straight down
        eT = atkK > 0 ? -0.05 : eT - wu * 1.1;
      } else if (style === 'punch') {
        tgt = swingA + wu * 0.9 - (atkK > 0 ? 1.7 * easeOutBack(atkK) : 0);
        eT = atkK > 0 ? -0.05 : -0.4 - wu * 1.5;
      } else {                                                      // slash: cock the elbow, whip it straight
        tgt = swingA + wu * 1.2 + strike;
        eT = eT - wu * 1.2 + (atkK > 0 ? 0.25 - atkK * 0.1 : 0);
      }
    } else {                                                        // off hand: guard up while fighting
      tgt = swingA - wu * 0.35 + atkK * 0.4 - (e.target && e.target.alive && !walking ? 0.35 : 0);
      eT = Math.min(eT, -0.55 - wu * 0.3);
      if (ST.idle === 'brace' && !walking) { tgt = -0.95; eT = -0.7; }
    }
    // idle personalities
    if (idle) {
      if (ST.idle === 'float') { tgt = -0.25 + Math.sin(now * 1.4 + i) * 0.08; eT = -0.5; zT = a.userData.z0 - sd * 0.25; }
      else if (ST.idle === 'fidget') { const f = Math.sin(now * 2.3 + e.id + i * 1.7); tgt = f * 0.25; eT = -0.4 + Math.min(0, f) * 0.6; }
      else if (ST.idle === 'breathe') { tgt = Math.sin(now * 1.2 + e.id) * 0.08; eT = -0.15 + breath; zT = a.userData.z0 - sd * (0.08 + breath); }
      else if (ST.idle === 'ready' && striker) { tgt = -0.55; eT = -0.9; }
    }
    if (leaping) { tgt = -2.85; eT = lt < 0.72 ? -0.55 : -0.02; }    // reach high, then straighten into the slam
    const k = Math.min(1, dt * (atkK > 0.7 ? 40 : 18));
    a.rotation.x += (tgt - a.rotation.x) * k;
    a.rotation.z += (zT - a.rotation.z) * Math.min(1, dt * 10);
    if (el) el.rotation.x += (clamp(eT, -2.4, 0.05) - el.rotation.x) * Math.min(1, dt * (atkK > 0.7 ? 30 : 16));   // lags a little: the forearm whips
  });
  if (R.rider) R.rider.arms[0].rotation.x = -0.8 + wu * 0.6 - atkK * 1.0;
  if (e.key === 'troll' && (atkK > 0 || wu > 0.1) && R.elbows[1]) { R.arms[1].rotation.x = R.arms[0].rotation.x; R.elbows[1].rotation.x = R.elbows[0].rotation.x; }   // two-handed grip
  // ---- torso twist; spinners whirl all the way round on a strike
  let twist = Math.sin(v.walk) * 0.14 * v.amp * (g === 'march' ? 0.6 : g === 'lumber' ? 1.8 : 1) + (!ranged ? -wu * 0.35 + atkK * 0.55 : 0);
  if (style === 'flurry' && atkK > 0) twist = (v.flip ? 0.5 : -0.5) * atkK;
  if (R.body) R.body.rotation.y = twist;
  v.holder.rotation.y = style === 'spin' && atkK > 0 ? -(1 - atkK) * PI * 2 : 0;
  if (ST.idle === 'breathe' && R.body) { const b = 1 + Math.sin(now * 1.7 + e.id) * 0.035; R.body.scale.set(b, 1 + (b - 1) * 0.6, b); }
  // ---- head: idle glances, steady while fighting
  if (R.head) {
    const look = e.target && e.target.alive && !walking ? 0 : Math.sin(now * (ST.idle === 'scan' ? 0.9 : 0.6) + e.id * 1.7) * (ST.idle === 'scan' ? 0.75 : 0.28);
    R.head.rotation.y += ((walking || atkK > 0 ? 0 : look) - R.head.rotation.y) * Math.min(1, dt * 4);
    if (!R.airH) R.head.rotation.z = walking ? Math.sin(v.walk) * 0.1 * v.amp : Math.sin(now * 0.8 + e.id) * 0.04;
    R.head.rotation.x = -wu * 0.15 + atkK * 0.2;
  }
  // ---- wings, capes and ponytails trail behind movement
  R.wings.forEach(w => w.rotation.z = Math.sin(now * (e.key === 'drake' ? 9 + v.spd * 3 : 40) + e.id) * (e.key === 'drake' ? 0.55 : 0.7) * (w.userData.side || 1));
  R.tails.forEach((t, i) => {
    if (t.userData.base === undefined) t.userData.base = t.rotation.x;
    t.rotation.x = t.userData.base + v.amp * 0.55 + Math.sin(now * 7 + i + e.id) * (0.06 + v.amp * 0.12);
    t.rotation.y = Math.sin(now * 4 + i + e.id) * 0.2 - v.yawVel * 0.04;
  });
  if (R.flame) R.flame.scale.set(1 + Math.sin(now * 17) * 0.1, 1 + Math.sin(now * 13 + 1) * 0.18 + wu * 0.3, 1);
  if (R.orbs) R.orbs.rotation.y += dt * (2.2 + wu * 6);
  if (R.spin) { R.spin.rotation.y += dt * (3 + wu * 10); R.spin.scale.setScalar(1 + wu * 0.35); }
  if (R.chimney && Math.random() < 0.15 + wu * 0.3) { const p = R.chimney.getWorldPosition(new THREE.Vector3()); emit(p.x + W / 2, p.z + H / 2, p.y + 0.3, 1, { tex: PUFF, color: 0x6a6670, speed: 0.2, up: 1.2, life: 1.0, grav: -0.3, size: 0.3, alpha: 0.6, grow: 2 }); }
  if (ranged && wu > 0.6 && Math.random() < 0.25 && (e.key === 'mage' || e.key === 'hexwarden' || e.key === 'mender')) emit(e.x, e.y, v.h * 0.8, 1, { color: e.key === 'mender' ? 0x9dff7a : e.key === 'mage' ? 0x99eeff : 0xd7a6ff, add: true, speed: 0.6, up: 0.4, life: 0.3, grav: 0, size: 0.25 });
  v.blink -= dt;
  const blinkScale = v.blink < 0.12 ? 0.12 : (atkK > 0.5 && !ranged ? 0.6 : 1);
  if (v.blink < 0) v.blink = 2 + Math.random() * 3.5;
  for (const eg of R.eyes) eg.scale.y = blinkScale;
  // ---- squash & stretch spring
  if (e.hp < v.lastHp - 1) { v.hurt = 0.22; v.flinch = 1; if (e.hp < v.lastHp - 40) FX.stars(e.x, e.y, v.h * 0.8, 2, 0xffffff); }
  v.lastHp = e.hp; v.hurt = Math.max(0, v.hurt - dt); v.flinch = Math.max(0, v.flinch - dt * 5);
  if (!v.deployed && e.deploy <= 0 && !e.under) { v.deployed = true; v.sqv = -6; FX.dust(e.x, e.y, 12, Math.max(0.7, e.r * 1.8)); FX.stars(e.x, e.y, 0.4, 6); if (e.r > 0.6) S.shake = Math.max(S.shake || 0, 0.12); }
  if (e.under) v.deployed = false;
  let target = 1 + (walking ? Math.sin(v.walk * 2) * 0.07 * v.amp : Math.sin(now * 2.4 + e.id) * 0.022);
  target += atkK * 0.14 - wu * 0.07 - v.hurt * 0.6;
  if (e.leapSlam && !leaping && e.leapPrep > 0) target -= 0.2;           // deep crouch before a leap
  if (leaping) target = 1.18 + Math.sin(lt * PI) * 0.1;                   // stretched mid-air
  if (v.wasLeap && !leaping) { v.sqv = -12; v.land = 1; FX.dust(e.x, e.y, 8, 1.2); }  // heavy landing squash
  v.wasLeap = leaping;
  v.sqv += (target - v.sq) * 220 * dt; v.sqv *= Math.exp(-13 * dt); v.sq += v.sqv * dt;
  const sq = clamp(v.sq, 0.55, 1.45), grow = e.deploy > 0 && !e.under ? 1 - e.deploy * 0.45 : 1;
  v.holder.scale.set(grow / Math.sqrt(sq), grow * sq, grow / Math.sqrt(sq));
  // ---- height: hover, a gravity-style drop on deploy, knockback hop
  let hy = R.airH ? R.airH + Math.sin(now * 3 + e.id) * 0.12 : Math.abs(Math.sin(v.walk)) * 0.09 * v.amp * (ST.bounce ?? 1);
  if (!R.airH && R.knees.length) hy -= (R.crouch || 0) * (R.hip || 0.4) * 0.16;
  if (idle && ST.idle === 'hop') hy += Math.max(0, Math.sin(now * 7 + e.id * 2)) * 0.12;
  if (idle && ST.idle === 'float') hy += 0.04 + Math.sin(now * 2 + e.id) * 0.04;
  if (ST.idle === 'fidget' && idle && (v.idleT % 3.2) > 2.9) hy += Math.sin(((v.idleT % 3.2) - 2.9) / 0.3 * PI) * 0.12;
  if (e.deploy > 0 && !e.under) hy += 4.5 * (2 * e.deploy - e.deploy * e.deploy);
  if (kb) { const p = 1 - e.kbT / 0.38; hy += Math.sin(p * PI) * (e.kbH || 0.6) * 1.1; }
  if (leaping) {
    hy += Math.sin(lt * PI) * 2.8;
    if (Math.random() < 0.5) emit(e.x, e.y, hy * 0.5, 1, { tex: PUFF, color: 0xeadcb8, speed: 0.3, up: 0, life: 0.4, grav: 0, size: 0.4, alpha: 0.5, grow: 1.2 });
  }
  v.holder.position.y = hy;
  // ---- lean: forward when running, back on wind-up, into the strike; flyers bank into turns
  let lean = v.amp * (R.airH ? 0.22 : 0.12) * (ST.lean ?? 1) + (ST.crouch || 0) * 0.35;
  if (!ranged) lean += -wu * 0.14 + atkK * 0.32; else lean += -atkK * 0.16;
  if (e.charging) lean += 0.25;
  if (leaping) lean = 0.35 - lt * 0.5;
  if (kb) lean = -0.55 * Math.sin((1 - e.kbT / 0.38) * PI);
  lean -= v.flinch * 0.25;
  v.holder.rotation.x += (lean - v.holder.rotation.x) * Math.min(1, dt * 14);
  let roll = clamp(-v.yawVel * (R.airH ? 0.09 : 0.02), -0.5, 0.5) + Math.sin(now * 1.3 + e.id) * 0.02;
  roll += Math.sin(v.walk) * (ST.roll || 0) * v.amp;
  if (idle && ST.idle === 'sway') roll += Math.sin(now * 1.6 + e.id) * 0.07;
  v.holder.rotation.z += (roll - v.holder.rotation.z) * Math.min(1, dt * 8);
  if (kb && Math.random() < 0.5) FX.step(e.x, e.y);
  // ---- summoning circle while deploying
  if (v.rune) {
    v.runeT = e.deploy > 0 && !e.under ? 1 : Math.max(0, v.runeT - dt * 3);
    const k = v.runeT;
    v.rune.rotation.y += dt * 2.5; v.rune.scale.setScalar(Math.min(1, (1 - Math.max(0, e.deploy)) * 3 + 0.2) * (1 + (1 - k) * 0.6));
    v.rune.children.forEach(c => c.material.opacity = (c.userData.op || 0.8) * k);
    if (v.beam) { v.beam.material.opacity = 0.35 * k * Math.max(0, e.deploy); v.beam.scale.y = 0.5 + Math.max(0, e.deploy); }
    if (k <= 0) { v.root.remove(v.rune); disposeObj(v.rune); v.rune = null; if (v.beam) { v.root.remove(v.beam); disposeObj(v.beam); v.beam = null; } }
  }
  if (e.possess && e.possess.charge >= 0.99 && Math.random() < 0.5) emit(e.x, e.y, v.h * 0.7, 1, { tex: STAR, color: 0xffe066, add: true, speed: 1.2, up: 1.2, life: 0.35, grav: 0, size: 0.2, spin: 8 });
  // --- possession marker: a bobbing gold arrow and a glowing ring
  if (e.possess) {
    if (!v.marker) {
      v.marker = new THREE.Group();
      const gold = M(0xffd34d, { emissive: 0xffb000, emissiveIntensity: 0.6 });
      mesh(cone(0.18, 0.32, 4), gold, 0, 0, 0, v.marker, false).rotation.x = PI;
      const halo = mesh(new THREE.RingGeometry(e.r * 1.25, e.r * 1.45, 32), flat(new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.9, depthWrite: false })), 0, 0, 0, null, false);
      halo.rotation.x = -PI / 2; halo.renderOrder = 2; v.root.add(halo); halo.position.y = 0.06; v.halo = halo;
      v.root.add(v.marker);
    }
    v.marker.visible = v.halo.visible = !e.under;
    v.marker.position.y = v.h + 0.55 + Math.sin(now * 5) * 0.12; v.marker.rotation.y = now * 3;
    v.halo.material.opacity = 0.6 + Math.sin(now * 6) * 0.3;
    if (Math.random() < 0.15) emit(e.x, e.y, 0.2, 1, { tex: STAR, color: 0xffe066, speed: 0.5, up: 1.2, life: 0.6, grav: 0, size: 0.16, spin: 5 });
  } else if (v.marker) { v.marker.visible = false; v.halo.visible = false; }

  // --- status visuals
  v.holder.visible = !e.under;
  if (e.under && Math.random() < 0.7) emit(e.x, e.y, 0.1, 1, { color: 0x8a6a45, tex: PUFF, speed: 1.2, up: 1.5, life: 0.5, grav: 5, size: 0.3 });
  if (e.whirl > 0) { v.whirlA = (v.whirlA || 0) + dt * 22; v.holder.rotation.y += v.whirlA; if (Math.random() < 0.6) emit(e.x, e.y, 0.6, 1, { color: 0xdff4ff, tex: PUFF, speed: 3, up: 0.5, life: 0.3, grav: 0, size: 0.35, alpha: 0.7 }); } else v.whirlA = 0;
  if (e.dashing) emit(e.x, e.y, 0.6, 2, { color: 0xb48cff, add: true, speed: 0.3, up: 0.2, life: 0.35, grav: 0, size: 0.5 });
  if (e.charging && Math.random() < 0.5) FX.dust(e.x, e.y, 1, 0.6);
  if (e.burn && Math.random() < 0.3) emit(e.x, e.y, hy + 0.5, 1, { color: 0xff7a20, add: true, speed: 0.3, up: 1.6, life: 0.4, grav: 0, size: 0.35 });
  if (e.stunT > 0 && Math.random() < 0.2) emit(e.x, e.y, v.h + 0.2, 1, { tex: STAR, color: 0xffe066, speed: 0.6, up: 0.3, life: 0.5, grav: 0, size: 0.18, spin: 6 });
  if (e.rageT > 0 && Math.random() < 0.2) emit(e.x, e.y, 0.2, 1, { color: 0xff3b5c, add: true, speed: 0.4, up: 1.6, life: 0.5, grav: 0, size: 0.3 });
  if (R.airH && Math.random() < 0.05) emit(e.x, e.y, hy, 1, { color: e.key === 'wisp' ? 0xff9a3c : 0xffffff, add: e.key === 'wisp', speed: 0.2, up: 0, life: 0.4, grav: 0, size: 0.25, alpha: 0.5 });
  if (e.key === 'mender' && Math.random() < 0.06) FX.heal(e.x, e.y, 0.6);
  const st = e.flash > 0.04 ? 'flash' : e.frozen > 0 ? 'frozen' : e.rageT > 0 ? 'rage' : e.burn ? 'burn' : '';
  if (st !== v.fx) { setEmissive(R.mats, st); v.fx = st; }
  const op = e.under ? 0 : e.stealth ? (e.team === myTeam() ? 0.4 : 0.14) : 1;
  if (op !== v.op) { setOpacity(R.mats, op); v.op = op; }
  v.ring.material.opacity = e.under ? 0 : e.stealth && e.team !== myTeam() ? 0.1 : 0.85;
  if (v.modRing) v.modRing.visible = !e.under;
}
function updateTower(v, e, now, dt) {
  if (e.alive && !v.wasAlive) { v.wasAlive = true; v.g.visible = true; v.rubble.visible = false; FX.stars(e.x, e.y, 2, 10); FX.dust(e.x, e.y, 16, 1.5); }
  if (!e.alive) {
    if (v.wasAlive) {
      v.wasAlive = false; v.g.visible = false; v.rubble.visible = true;
      FX.fire(e.x, e.y, 40, 1.8); FX.confetti(e.x, e.y, 40);
      debris(e.x, e.y, 2.2, 22, [0xc4c0b6, 0x9a968c, TEAMC[e.team], 0x8a5a32], 0.32, 1.4);
    }
    return;
  }
  if (e.target && e.target.alive && e.active) v.aim.rotation.y = angLerp(v.aim.rotation.y, Math.atan2(e.target.x - e.x, e.target.y - e.y), Math.min(1, dt * 8));
  if (v.root.userData.flag) v.root.userData.flag.rotation.y = Math.sin(now * 3 + e.x) * 0.3;
  const a = v.root.userData.archer, atkK = e.atk > 0 ? e.atk / 0.18 : 0, wu = e.windup || 0;
  const fired = e.atk > v.lastAtk + 0.05; v.lastAtk = e.atk;
  if (a) {
    for (const eg of a.eyes) eg.scale.y = (now + e.id) % 4 < 0.12 ? 0.12 : 1;
    a.arms[0].rotation.x = -1.1 + wu * 0.55 - atkK * 0.5;   // draw the string back, then release
    a.arms[1].rotation.x = -1.3 - wu * 0.1;
    a.group.position.z = -atkK * 0.08;
  }
  if (v.barrel) {
    v.barrel.position.z = 0.35 - atkK * 0.3;                // cannon kicks back on each shot
    if (fired) {
      const p = v.barrel.getWorldPosition(new THREE.Vector3());
      const f = new THREE.Vector3(0, 0, 0.7).applyQuaternion(v.aim.getWorldQuaternion(new THREE.Quaternion()));
      emit(p.x + f.x + W / 2, p.z + f.z + H / 2, p.y + 0.1, 6, { tex: PUFF, color: 0xdddddd, speed: 1.2, up: 0.6, life: 0.6, grav: -0.3, size: 0.4, alpha: 0.8, grow: 1.6, drag: 3 });
      FX.sparks(p.x + f.x + W / 2, p.z + f.z + H / 2, p.y + 0.1, 0xffc061, 4);
    }
  }
  if (e.hp < (v.lastHp ?? e.hp) - 30 && Math.random() < 0.5) debris(e.x, e.y, 2.4, 1, [0xc4c0b6, 0x9a968c], 0.14, 0.6);
  v.lastHp = e.hp;
  const st = e.flash > 0.04 ? 'flash' : e.frozen > 0 ? 'frozen' : '';
  if (st !== v.fx) { setEmissive(v.mats, st); v.fx = st; }
}

// ---------- Battle sync ----------
let views = new Map(), projViews = new Map(), boltViews = new Map(), zoneViews = new Map(), fxViews = new Map();
let lastS = null, frameNo = 0, lastT = performance.now() / 1000;
function disposeObj(obj) {
  if (!obj) return;
  scene.remove(obj);
  obj.traverse(o => {
    if (!(o.isMesh || o.isSprite)) return;
    if (o.geometry && !CACHED.has(o.geometry) && !o.isSprite) o.geometry.dispose();
    if (o.material && !Object.values(PROJ_MAT).includes(o.material) && !Object.values(chunkMats).includes(o.material)) o.material.dispose();
  });
}
function disposeView(v) { disposeObj(v.root); }
function resetViews() {
  for (const v of views.values()) disposeView(v);
  for (const m of [projViews, boltViews, zoneViews, fxViews]) { for (const o of m.values()) disposeObj(o.obj); m.clear(); }
  views.clear();
  for (const b of BODIES) b.chunk ? scene.remove(b.obj) : disposeView(b.view); BODIES.length = 0;
  for (const p of PARTS) { scene.remove(p); FREE.push(p); } PARTS.length = 0;
  for (const d of DECALS) { scene.remove(d.m); d.m.geometry.dispose(); d.m.material.dispose(); } DECALS.length = 0;
}
function syncEnts(now, dt) {
  for (const e of S.ents) {
    let v = views.get(e.id);
    if (!v) { v = e.kind === 'tower' ? buildTower(e) : buildUnitView(e); views.set(e.id, v); }
    v.seen = frameNo; v.e = e;
    v.tower ? updateTower(v, e, now, dt) : updateUnit(v, e, now, dt);
  }
  for (const [id, v] of views) if (v.seen !== frameNo) {
    const e = v.e;
    views.delete(id);
    if (e.kind === 'building') { FX.fire(e.x, e.y, 16, 1); debris(e.x, e.y, 1, 10, [0x8a5a32, 0xb07a44, TEAMC[e.team]], 0.22, 0.9); disposeView(v); }
    else if (e.key === 'wisp') { FX.fire(e.x, e.y, 10, 0.6); disposeView(v); }
    else { FX.puff(e.x, e.y, (v.R.airH || 0.5), 0.8); FX.stars(e.x, e.y, (v.R.airH || 0.6) + 0.3, 5, e.team === 'blue' ? 0x9fc4ff : 0xffb0b2); ragdoll(v, e); }
  }
}
const PROJ_MAT = {};
function projMat(col) { return PROJ_MAT[col] || (PROJ_MAT[col] = M(hexStr(col).getHex(), { emissive: hexStr(col).getHex(), emissiveIntensity: 0.5 })); }
function syncProjs() {
  const live = new Set(S.projs);
  for (const p of S.projs) {
    let v = projViews.get(p);
    if (!v) {
      const src = p.src, arrow = (src.kind === 'tower' && !src.king) || src.key === 'longbow' || src.key === 'turret';
      const obj = new THREE.Group();
      if (arrow) { mesh(cyl(0.025, 0.025, 0.55, 6), projMat('#c9a06a'), 0, 0, 0, obj).rotation.x = PI / 2; mesh(cone(0.06, 0.15, 6), projMat('#dfe4ec'), 0, 0, 0.32, obj).rotation.x = PI / 2; mesh(cone(0.06, 0.1, 3), projMat('#ffffff'), 0, 0, -0.25, obj).rotation.x = PI / 2; }
      else if (src.key === 'slingers' || p.lob) mesh(sph(p.lob ? 0.3 : 0.1, 10, 8), projMat('#9a968e'), 0, 0, 0, obj);
      else {
        mesh(sph(Math.max(0.12, p.size), 12, 10), projMat(src.king ? '#3a3d44' : p.color), 0, 0, 0, obj);
        if (!src.king) { const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: hexStr(p.color), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); gl.scale.setScalar(p.size * 6); obj.add(gl); }
      }
      const h0 = src.kind === 'tower' ? (src.king ? 2.7 : 3.0) : src.kind === 'building' ? 1.6 : src.air ? 1.7 : 0.8;
      v = { obj, d0: Math.max(0.5, Math.hypot(p.tx - p.x, p.ty - p.y)), h0, arc: p.lob ? Math.max(2.5, Math.hypot(p.tx - p.x, p.ty - p.y) * 0.35) : src.kind === 'tower' ? (src.king ? 1.6 : 0.8) : 0.5, trail: !arrow && !src.king && src.key !== 'slingers', smoke: p.lob || src.king };
      scene.add(obj); projViews.set(p, v);
    }
    const rem = Math.hypot(p.tx - p.x, p.ty - p.y), k = clamp(1 - rem / v.d0, 0, 1);
    const ht = p.tgt.air ? 1.6 : 0.5;
    const pos = new THREE.Vector3(wx(p.x), v.h0 + (ht - v.h0) * k + Math.sin(k * PI) * v.arc, wz(p.y));
    v.obj.lookAt(pos.x + (wx(p.tx) - pos.x), ht, pos.z + (wz(p.ty) - pos.z) + 1e-4);
    v.obj.position.copy(pos);
    if (v.trail && Math.random() < 0.7) emit(p.x, p.y, pos.y, 1, { color: hexStr(p.color), add: true, speed: 0.1, up: 0, life: 0.25, grav: 0, size: p.size * 2.5 });
    if (v.smoke && Math.random() < 0.4) emit(p.x, p.y, pos.y, 1, { tex: PUFF, color: 0xdddddd, speed: 0.1, up: 0.2, life: 0.4, grav: 0, size: 0.25, alpha: 0.6, grow: 1 });
    v.last = { x: p.tx, y: p.ty, h: ht, col: p.color, splash: p.splash, lob: p.lob, king: p.src.king };
  }
  for (const [p, v] of projViews) if (!live.has(p)) {
    scene.remove(v.obj); projViews.delete(p);
    const L = v.last; if (!L) continue;
    if (L.lob) { FX.dust(L.x, L.y, 12, 1.2); debris(L.x, L.y, 0.4, 4, [0x9a968e, 0x8a8478], 0.16, 0.8); }
    else if (L.king) { FX.puff(L.x, L.y, L.h, 0.6); FX.sparks(L.x, L.y, L.h, 0xffd34d, 6); }
    else if (L.splash) { emit(L.x, L.y, L.h, 10, { color: hexStr(L.col), add: true, speed: 3, up: 1.5, life: 0.35, size: 0.4 }); FX.stars(L.x, L.y, L.h, 3, hexStr(L.col).getHex()); }
    else FX.sparks(L.x, L.y, L.h, 0xfff2b0, 4);
  }
}
function groundDisc(r, color, op) {
  const m = mesh(new THREE.CircleGeometry(r, 40), flat(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false })), 0, 0.06, 0, null, false);
  m.rotation.x = -PI / 2; m.renderOrder = 3; return m;
}
function syncBolts(now) {
  const live = new Set(S.bolts);
  for (const b of S.bolts) {
    let v = boltViews.get(b);
    const p = 1 - b.t / b.dur;
    if (!v) {
      const obj = new THREE.Group(); scene.add(obj); v = { obj, kind: b.kind };
      if (b.kind === 'pot') {
        v.ball = new THREE.Group(); obj.add(v.ball); v.spinPot = true;
        const clay = M(0xc97a4a), clay2 = M(0xa85f36);
        mesh(sph(0.42), clay, 0, 0, 0, v.ball).scale.set(1, 0.92, 1);
        mesh(cyl(0.24, 0.3, 0.18, 16), clay2, 0, 0.42, 0, v.ball);
        mesh(tor(0.27, 0.05), clay2, 0, 0.5, 0, v.ball).rotation.x = PI / 2;
        mesh(dome(0.26, 0.5), M(0x8a5a32), 0, 0.5, 0, v.ball);
        mesh(tor(0.41, 0.05), M(TEAMC[b.team] || 0xffffff), 0, 0.02, 0, v.ball).rotation.x = PI / 2;
        for (const sx of [-1, 1]) mesh(sph(0.06, 8, 6), M(0xffe066, { emissive: 0xffb000, emissiveIntensity: 1 }), sx * 0.12, 0.12, 0.38, v.ball, false);
        v.mark = groundDisc(1.3, TEAMC[b.team] || 0xffffff, 0.2); v.mark.position.set(wx(b.x), 0.06, wz(b.y)); obj.add(v.mark);
      } else if (b.kind === 'fall' || b.kind === 'meteor') {
        v.ball = new THREE.Group(); obj.add(v.ball);
        mesh(sph(b.kind === 'meteor' ? 0.55 : 0.45, 14, 10), b.kind === 'meteor' ? M(0x6a5a50, { emissive: 0xff4a00, emissiveIntensity: 0.6 }) : flat(new THREE.MeshBasicMaterial({ color: 0xffc061 })), 0, 0, 0, v.ball);
        const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xff7a20, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); gl.scale.setScalar(2.6); v.ball.add(gl);
        v.mark = groundDisc(b.a.r, b.kind === 'meteor' ? 0xff2a2a : 0xff8a20, 0.18); v.mark.position.set(wx(b.x), 0.06, wz(b.y)); obj.add(v.mark);
      } else if (b.kind === 'rain') {
        v.thorns = [];
        for (let i = 0; i < 10; i++) { const t = mesh(cone(0.07, 0.42, 6), M(0x7fd65a), 0, 0, 0, obj); t.rotation.x = PI; const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * b.r; t.userData = { x: b.x + Math.cos(a) * r, y: b.y + Math.sin(a) * r }; v.thorns.push(t); }
      } else if (b.kind === 'drop') {
        v.bomb = mesh(sph(0.2, 12, 10), M(0x2a2a30), wx(b.x), 2, wz(b.y), obj);
      } else if (b.kind === 'summon') {
        v.mark = groundDisc(0.8, b.team === 'blue' ? 0x6ea0ff : 0xff6b6e, 0.35); v.mark.position.set(wx(b.x), 0.06, wz(b.y)); obj.add(v.mark);
      } else if (b.kind === 'zap') {
        const mat = flat(new THREE.MeshBasicMaterial({ color: 0xfff6a0, transparent: true })); let px = wx(b.x), py = 9, pz = wz(b.y);
        for (let i = 0; i < 5; i++) {
          const nx = wx(b.x) + (i < 4 ? (Math.random() - 0.5) * 1.2 : 0), ny = 9 - (i + 1) * 1.8, nz = wz(b.y) + (i < 4 ? (Math.random() - 0.5) * 1.2 : 0);
          const L = Math.hypot(nx - px, ny - py, nz - pz), seg = mesh(box(0.1, L, 0.1), mat, (px + nx) / 2, (py + ny) / 2, (pz + nz) / 2, obj, false);
          seg.lookAt(nx, ny, nz); seg.rotateX(PI / 2); px = nx; py = ny; pz = nz;
        }
        v.mat = mat;
      }
      boltViews.set(b, v);
    }
    if (v.ball) {
      const sx = b.kind === 'meteor' ? b.x + 3 : b.sx, sy = b.kind === 'meteor' ? b.y - 5 : b.sy, h0 = b.kind === 'meteor' ? 14 : 3.5;
      const x = sx + (b.x - sx) * p, y = sy + (b.y - sy) * p, h = b.kind === 'meteor' ? h0 * (1 - p) + 0.3 : h0 * (1 - p) + Math.sin(p * PI) * 6 + 0.3;
      v.ball.position.set(wx(x), h, wz(y)); v.ball.rotation.x += v.spinPot ? 0.12 : 0.2; if (v.spinPot) v.ball.rotation.z += 0.05;
      if (v.spinPot) { if (Math.random() < 0.4) emit(x, y, h, 1, { tex: PUFF, color: 0xeadcb8, speed: 0.2, up: 0.2, life: 0.4, grav: 0, size: 0.3, alpha: 0.6, grow: 1.2 }); }
      else {
        if (Math.random() < 0.7) emit(x, y, h, 1, { color: 0xff8a2a, add: true, speed: 0.5, up: 0.3, life: 0.3, grav: 0, size: 0.5, alpha: 0.8 });
        if (Math.random() < 0.3) emit(x, y, h, 1, { tex: PUFF, color: 0x777077, speed: 0.2, up: 0.4, life: 0.6, grav: 0, size: 0.35, alpha: 0.5, grow: 1.5 });
      }
      v.mark.material.opacity = 0.12 + p * 0.25;
    }
    if (v.bomb) v.bomb.position.y = 0.2 + (1 - p) * 1.9;
    if (b.kind === 'summon' && v.mark) { v.mark.scale.setScalar(0.4 + p * 0.6); if (Math.random() < 0.5) emit(b.x, b.y, 0.1, 1, { tex: STAR, color: 0xffffff, speed: 1, up: 2, life: 0.4, grav: 0, size: 0.2, alpha: 0.8, spin: 6 }); }
    if (v.thorns) for (const t of v.thorns) t.position.set(wx(t.userData.x), 0.2 + (1 - p) * 7, wz(t.userData.y));
    if (v.mat) v.mat.opacity = 0.6 + Math.random() * 0.4;
  }
  for (const [b, v] of boltViews) if (!live.has(b)) {
    disposeObj(v.obj); boltViews.delete(b);
    if (b.kind === 'fall' || b.kind === 'meteor') { FX.fire(b.x, b.y, 30, b.a.r / 2); debris(b.x, b.y, 0.3, 5, [0x8a6240, 0x6a4a30], 0.15, 0.9); }
    else if (b.kind === 'rain') FX.leaves(b.x, b.y, b.a.r);
    else if (b.kind === 'pulse') b.a.freeze ? FX.ice(b.x, b.y, b.a.r) : (emit(b.x, b.y, 0.5, 20, { tex: PUFF, color: b.col === '#4fb3ff' ? 0x8fd2ff : 0xffffff, speed: 4, up: 1, life: 0.55, grav: 0, size: 0.45, alpha: 0.7, spread: b.a.r, drag: 3 }), b.col === '#4fb3ff' && emit(b.x, b.y, 0.3, 14, { color: 0x6fc0ff, speed: 2, up: 3, life: 0.5, grav: 8, size: 0.18, spread: b.a.r }));
    else if (b.kind === 'zap') { FX.sparks(b.x, b.y, 0.5, 0xfff6a0, 14); FX.stars(b.x, b.y, 0.5, 4, 0xfff6a0); }
    else if (b.kind === 'rally') emit(b.x, b.y, 0.5, 26, { tex: STAR, color: 0xff4060, add: true, speed: 3, up: 3, life: 0.6, size: 0.3, spread: b.rally.r, spin: 6 });
    else if (b.kind === 'drop') FX.fire(b.x, b.y, 14, 0.7);
    else if (b.kind === 'pot') { FX.dust(b.x, b.y, 14, 1.2); FX.stars(b.x, b.y, 0.5, 8, 0xffe066); debris(b.x, b.y, 0.6, 9, [0xc97a4a, 0xa85f36, 0x8a5a32], 0.18, 0.9); }
    else if (b.kind === 'summon') { FX.dust(b.x, b.y, 8, 0.8); FX.stars(b.x, b.y, 0.4, 4); }
  }
}
function syncZones(now) {
  const live = new Set(S.zones);
  for (const z of S.zones) {
    let v = zoneViews.get(z);
    if (!v) {
      const obj = new THREE.Group(); scene.add(obj);
      if (z.vx || z.vy) {
        v = { obj, spin: mesh(new THREE.ConeGeometry(z.r, 2.6, 20, 1, true), flat(new THREE.MeshBasicMaterial({ color: 0xe8fbff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })), 0, 1.3, 0, obj, false) };
        v.spin.rotation.x = PI;
      } else { v = { obj, disc: groundDisc(z.r, hexStr(z.col || '#ff6a00'), 0.3) }; obj.add(v.disc); }
      zoneViews.set(z, v);
    }
    v.obj.position.set(wx(z.x), 0, wz(z.y));
    if (v.spin) { v.spin.rotation.y += 0.4; emit(z.x, z.y, 0.6, 2, { tex: PUFF, color: 0xffffff, speed: 2.5, up: 2, life: 0.4, grav: 0, size: 0.35, alpha: 0.6 }); }
    if (v.disc) {
      v.disc.material.opacity = (0.22 + Math.sin(now * 9 + z.x) * 0.06) * Math.min(1, z.t);
      if (Math.random() < 0.6) {
        const ex = z.x + (Math.random() - 0.5) * z.r * 1.4, ey = z.y + (Math.random() - 0.5) * z.r * 1.4;
        if (z.col === '#7dff9a' || z.heal) FX.heal(ex, ey, 0.2);
        else emit(ex, ey, 0.1, 1, z.slow ? { tex: STAR, color: 0x6fbf4a, speed: 0.2, up: 0.8, life: 0.5, grav: 0, size: 0.18, spin: 4 } : { color: 0xff7a20, add: true, speed: 0.2, up: 1.6, life: 0.5, grav: 0, size: 0.35 });
      }
    }
  }
  for (const [z, v] of zoneViews) if (!live.has(z)) { disposeObj(v.obj); zoneViews.delete(z); }
}
// ---------- Thunderstrike: a jagged bolt from the sky, a flash and a scorch mark ----------
const ZAP_MAT = () => flat(new THREE.MeshBasicMaterial({ color: 0xfff8c8, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
function makeZap(f) {
  const g = new THREE.Group(); g.position.set(wx(f.x), 0, wz(f.y)); scene.add(g);
  const top = f.small ? 2.2 : 13, n = f.small ? 4 : 11, pts = [];
  for (let i = 0; i <= n; i++) { const k = i / n, j = (1 - k) * (f.small ? 0.25 : 0.9) * (i && i < n ? 1 : 0); pts.push(new THREE.Vector3((Math.random() - 0.5) * j * 2, top * (1 - k), (Math.random() - 0.5) * j * 2)); }
  const core = ZAP_MAT(), halo = flat(new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  const seg = (a, b, w, m) => { const L = a.distanceTo(b), o = mesh(new THREE.CylinderGeometry(w, w, L, 5, 1), m, 0, 0, 0, g, false); o.position.copy(a).add(b).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); return o; };
  for (let i = 0; i < n; i++) { seg(pts[i], pts[i + 1], f.small ? 0.04 : 0.07, core); seg(pts[i], pts[i + 1], f.small ? 0.12 : 0.22, halo); }
  // a couple of forks off the main bolt
  if (!f.small) for (let k = 0; k < 3; k++) { const i = 2 + Math.floor(Math.random() * (n - 4)), a = pts[i]; const b = a.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.4, -1.2 - Math.random(), (Math.random() - 0.5) * 2.4)); seg(a, b, 0.035, core); }
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xfff2a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); flash.scale.setScalar(f.small ? 1.6 : 4); flash.position.y = 0.4; g.add(flash);
  FX.sparks(f.x, f.y, 0.3, 0xfff6a0, f.small ? 6 : 18); FX.stars(f.x, f.y, 0.6, f.small ? 2 : 5, 0xfff6a0);
  if (!f.small) { FX.dust(f.x, f.y, 10, 0.9); addCrack(f.x, f.y, 0.7); emit(f.x, f.y, 0.3, 10, { tex: PUFF, color: 0x8a8aa0, speed: 1.5, up: 1.2, life: 0.8, grav: 0, size: 0.4, alpha: 0.6, grow: 1.5 }); }
  return { obj: g, zap: true, core, halo, flash };
}
function tickZap(v, f, p) {
  const flick = p < 0.5 ? (Math.random() < 0.3 ? 0.35 : 1) : 1 - (p - 0.5) * 2;
  v.core.opacity = flick; v.halo.opacity = 0.55 * flick; v.flash.material.opacity = Math.max(0, 1 - p * 1.6);
}
// ---------- Hellfire: a roaring pillar of flame on each enemy ----------
function makeFirePillar(f) {
  const g = new THREE.Group(); g.position.set(wx(f.x), 0, wz(f.y)); scene.add(g);
  const r = f.r;
  const mk2 = (c, o) => flat(new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  const outer = mesh(new THREE.CylinderGeometry(r * 0.45, r * 1.05, 3.4, 20, 1, true), flat(new THREE.MeshBasicMaterial({ color: 0xff4a12, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide })), 0, 1.7, 0, g, false);
  const mid = mesh(new THREE.CylinderGeometry(r * 0.35, r * 0.8, 3.0, 18, 1, true), mk2(0xff9a2a, 0.85), 0, 1.5, 0, g, false);
  const inner = mesh(new THREE.CylinderGeometry(r * 0.25, r * 0.55, 2.6, 16, 1, true), mk2(0xffd34d, 0.8), 0, 1.3, 0, g, false);
  const base = mesh(new THREE.RingGeometry(r * 0.2, r * 1.25, 32), mk2(0xff7a1f, 0.8), 0, 0.08, 0, g, false); base.rotation.x = -PI / 2;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xff8a2a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); glow.scale.setScalar(r * 4); glow.position.y = 0.8; g.add(glow);
  emit(f.x, f.y, 0.2, 14, { color: 0xffb347, add: true, speed: 2.2, up: 3, life: 0.6, grav: -1, size: 0.35 });
  FX.sparks(f.x, f.y, 0.4, 0xffd34d, 10); addCrack(f.x, f.y, r * 0.8);
  return { obj: g, fire: true, outer, mid, inner, base, glow, r };
}
function tickFire(v, f, p) {
  const rise = Math.min(1, p / 0.15), fade = p > 0.55 ? 1 - (p - 0.55) / 0.45 : 1;
  v.outer.scale.set(1 + Math.sin(p * 40) * 0.05, Math.max(0.01, rise * fade), 1 + Math.cos(p * 37) * 0.05);
  v.inner.scale.set(1, Math.max(0.01, rise * (0.6 + 0.4 * fade)), 1);
  v.mid.scale.set(1 + Math.cos(p * 31) * 0.06, Math.max(0.01, rise * fade), 1); v.mid.rotation.y += 0.1; v.mid.material.opacity = 0.85 * fade;
  v.outer.rotation.y += 0.15; v.inner.rotation.y -= 0.2;
  v.outer.material.opacity = 0.75 * fade; v.inner.material.opacity = 0.8 * fade; v.base.material.opacity = 0.8 * fade; v.glow.material.opacity = fade;
  for (let q = 0; q < 2; q++) if (Math.random() < 0.8 * fade) emit(f.x + (Math.random() - 0.5) * v.r, f.y + (Math.random() - 0.5) * v.r, 0.3 + Math.random() * 1.5, 1, { tex: PUFF, color: Math.random() < 0.5 ? 0xff7a1f : 0xffc04d, add: true, speed: 0.4, up: 2.5, life: 0.5, grav: -1, size: 0.45, grow: 0.5 });
}
function syncFx() {
  const live = new Set(S.fx);
  for (const f of S.fx) {
    let v = fxViews.get(f);
    if (!v) {
      if (f.fxk === 'zap') v = makeZap(f);
      else if (f.fxk === 'fire') v = makeFirePillar(f);
      else if (f.slam) {
        const g = new THREE.Group(); g.position.set(wx(f.x), 0, wz(f.y)); scene.add(g);
        const rings = [];
        for (let i = 0; i < 3; i++) {
          const m = mesh(new THREE.RingGeometry(0.8, 1, 64), flat(new THREE.MeshBasicMaterial({ color: i ? 0xffffff : 0xefe2c4, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide })), 0, 0.1 + i * 0.02, 0, g, false);
          m.rotation.x = -PI / 2; m.renderOrder = 5; rings.push(m);
        }
        const wall = mesh(new THREE.CylinderGeometry(1, 1.08, 0.7, 48, 1, true), flat(new THREE.MeshBasicMaterial({ color: 0xeadcb8, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide })), 0, 0.35, 0, g, false);
        v = { obj: g, slam: true, rings, wall, r: f.r };
        const k = f.small ? 0.6 : 1;
        FX.dust(f.x, f.y, Math.round(28 * k), 2 * k);
        emit(f.x, f.y, 0.2, Math.round(16 * k), { tex: PUFF, color: 0xd9c8a0, speed: 5 * k, up: 0.6, life: 0.8, grav: 0, size: 0.6, alpha: 0.7, grow: 1.6, drag: 4, spread: 0.5 });
        debris(f.x, f.y, 0.3, f.small ? 6 : 14, [0x8a6240, 0x9a968e, 0x6a4a30, 0x7ccb5a], 0.2, 1.3 * k);
        FX.stars(f.x, f.y, 0.6, Math.round(8 * k), 0xffe066); FX.sparks(f.x, f.y, 0.4, 0xfff2b0, 10);
        addCrack(f.x, f.y, f.r * 0.85 * k);
      } else if (f.arc) {
        const m = mesh(new THREE.RingGeometry(f.r * 0.45, f.r, 24, 1, -f.ang - f.spread, f.spread * 2), flat(new THREE.MeshBasicMaterial({ color: hexStr(f.color), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })), wx(f.x), 0.5, wz(f.y), scene, false);
        m.rotation.x = -PI / 2; m.renderOrder = 5; v = { obj: m, arc: true };
        for (let i = 0; i < 6; i++) { const a = f.ang + (i / 5 - 0.5) * f.spread * 2; emit(f.x + Math.cos(a) * f.r * 0.8, f.y + Math.sin(a) * f.r * 0.8, 0.5, 1, { color: 0xffffff, add: true, speed: 1.5, up: 0.8, life: 0.25, grav: 2, size: 0.18 }); }
      } else if (f.line) {
        const L = Math.hypot(f.x2 - f.x, f.y2 - f.y) || 0.01;
        const m = mesh(box(0.09, 0.09, L), flat(new THREE.MeshBasicMaterial({ color: hexStr(f.color), transparent: true })), wx((f.x + f.x2) / 2), 0.9, wz((f.y + f.y2) / 2), scene, false);
        m.lookAt(wx(f.x2), 0.9, wz(f.y2)); v = { obj: m };
      } else if (f.r <= 0.5) { FX.sparks(f.x, f.y, 0.6, 0xffffff, 3); FX.stars(f.x, f.y, 0.7, 1, 0xffffff); v = { obj: null }; }
      else {
        const m = mesh(new THREE.RingGeometry(0.86, 1, 48), flat(new THREE.MeshBasicMaterial({ color: hexStr(f.color), transparent: true, depthWrite: false, side: THREE.DoubleSide })), wx(f.x), 0.12, wz(f.y), scene, false);
        m.rotation.x = -PI / 2; m.renderOrder = 4; v = { obj: m };
        if (f.r >= 3) FX.dust(f.x, f.y, 16, 1.5);
        if (f.color === '#7dff9a') FX.heal(f.x, f.y, f.r * 0.6);
      }
      fxViews.set(f, v);
    }
    if (!v.obj) continue;
    const p = 1 - f.t / f.dur;
    if (v.zap) { tickZap(v, f, p); continue; }
    if (v.fire) { tickFire(v, f, p); continue; }
    if (v.slam) {
      v.rings.forEach((m, i) => { const q = clamp((p - i * 0.14) / 0.72, 0, 1); m.scale.setScalar(Math.max(0.01, v.r * (0.15 + 1.05 * easeOut(q)))); m.material.opacity = q <= 0 ? 0 : (1 - q) * 0.85; });
      const w = v.r * (0.2 + 0.95 * easeOut(p)); v.wall.scale.set(w, Math.max(0.05, 1 - p * 0.8), w); v.wall.material.opacity = (1 - p) * 0.45;
      continue;
    }
    v.obj.material.opacity = 1 - p;
    if (v.arc) { v.obj.scale.setScalar(0.85 + p * 0.25); continue; }
    if (!f.line) v.obj.scale.setScalar(Math.max(0.01, f.r * (0.3 + 0.7 * easeOut(p))));
  }
  for (const [f, v] of fxViews) if (!live.has(f)) { disposeObj(v.obj); fxViews.delete(f); }
}

// ---------- Deploy overlay + ghost ----------
function updateDeployZone(key) {
  const show = !!key && CARDS[key].type !== 'spell' && !S.over;
  arena.dz.visible = show;
  if (!show) return;
  const team = S.sandbox && typeof sbSide !== 'undefined' ? sbSide : myTeam();
  const sig = team + key + (S.sandbox ? 'sb' : '') + S.ents.filter(e => e.kind !== 'troop' && e.alive).map(e => e.id).join(',');
  if (sig === arena.dsig) return;
  arena.dsig = sig;
  const T = 16, c = arena.dc;
  if (c.width !== W * T) { c.width = W * T; c.height = H * T; }
  const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  const ok = (x, y) => S.sandbox ? sandboxOk(key, x + 0.5, y + 0.5) : canDeploy(team, x + 0.5, y + 0.5, key);
  const bad = []; for (let y = 0; y < H; y++) { bad.push([]); for (let x = 0; x < W; x++) bad[y].push(!ok(x, y)); }
  // plain red on blocked tiles
  g.fillStyle = 'rgba(255,40,40,0.32)';
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bad[y][x]) g.fillRect(x * T, y * T, T, T);
  // bright edge where blocked meets allowed
  g.strokeStyle = 'rgba(255,60,60,0.95)'; g.lineWidth = 3;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!bad[y][x]) continue;
    if (y > 0 && !bad[y - 1][x]) { g.beginPath(); g.moveTo(x * T, y * T + 1); g.lineTo(x * T + T, y * T + 1); g.stroke(); }
    if (y < H - 1 && !bad[y + 1][x]) { g.beginPath(); g.moveTo(x * T, y * T + T - 1); g.lineTo(x * T + T, y * T + T - 1); g.stroke(); }
    if (x > 0 && !bad[y][x - 1]) { g.beginPath(); g.moveTo(x * T + 1, y * T); g.lineTo(x * T + 1, y * T + T); g.stroke(); }
    if (x < W - 1 && !bad[y][x + 1]) { g.beginPath(); g.moveTo(x * T + T - 1, y * T); g.lineTo(x * T + T - 1, y * T + T); g.stroke(); }
  }
  arena.dtex.magFilter = THREE.LinearFilter; arena.dtex.minFilter = THREE.LinearFilter;
  arena.dtex.needsUpdate = true;
}
// Troops and buildings snap to tile centres (spells stay free), so what you see is exactly where it lands.
function snapPlace(key, p) {
  if (!p || !key) return p;
  if (CARDS[key].type === 'spell') return p;
  return { x: clamp(Math.floor(p.x) + 0.5, 0.5, W - 0.5), y: clamp(Math.floor(p.y) + 0.5, 0.5, H - 0.5) };
}
const placeOk = (key, p) => S.sandbox ? sandboxOk(key, p.x, p.y) : canDeploy(myTeam(), p.x, p.y, key);
function tileToClient(x, y, h = 0.5) {
  const [px, py] = proj(x, y, h), r = cv.getBoundingClientRect();
  return [r.left + px * r.width / VW, r.top + py * r.height / VH];
}
const ghost = { key: '', obj: null, model: null, ret: null, tile: null, rangeRing: null, pos: new THREE.Vector3(), valid: 1, shown: false, last: null };
function buildReticle() {
  const g = new THREE.Group();
  const mats = [];
  const mat = op => { const m = flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide })); mats.push(m); return m; };
  const dashes = new THREE.Group(); g.add(dashes);
  const back = mesh(new THREE.RingGeometry(0.78, 1.06, 48), flat(new THREE.MeshBasicMaterial({ color: 0x0a0d16, transparent: true, opacity: 0.32, depthWrite: false })), 0, -0.003, 0, g, false); back.rotation.x = -PI / 2;
  for (let i = 0; i < 12; i++) { const m = mesh(new THREE.RingGeometry(0.8, 1, 8, 1, i / 12 * PI * 2, PI * 2 / 12 * 0.6), mat(1), 0, 0, 0, dashes, false); m.rotation.x = -PI / 2; }
  const inner = mesh(new THREE.CircleGeometry(1, 48), mat(0.13), 0, -0.005, 0, g, false); inner.rotation.x = -PI / 2;
  const ring2 = mesh(new THREE.RingGeometry(0.42, 0.47, 40), mat(0.6), 0, 0, 0, g, false); ring2.rotation.x = -PI / 2;
  const chev = [];
  for (let i = 0; i < 4; i++) {
    const c = new THREE.Group(); c.rotation.y = i * PI / 2; g.add(c);
    const m = mesh(cone(0.16, 0.26, 3), mat(0.95), 0, 0.05, 1.25, c, false); m.rotation.set(-PI / 2, 0, PI); m.scale.set(1, 1, 0.35);
    chev.push(m);
  }
  const beamM = flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); mats.push(beamM);
  const beam = mesh(cyl(0.05, 0.35, 3.2, 16), beamM, 0, 1.6, 0, g, false);
  g.traverse(c => { c.renderOrder = 5; });
  Object.assign(g.userData, { mats, dashes, ring2, chev, beam });
  return g;
}
function updateGhost(key, hover, now, dt) {
  const want = key && hover && !S.over ? key + (S.sandbox ? 'sb' : (meP().mods[key] || '')) : '';
  if (want !== ghost.key) {
    disposeObj(ghost.obj); disposeObj(ghost.tile);
    ghost.obj = ghost.tile = ghost.model = ghost.rangeRing = null; ghost.key = want; ghost.shown = false;
    if (want) {
      const st = statsFor(S.me, key), obj = new THREE.Group();
      const ret = buildReticle(); obj.add(ret); ghost.ret = ret;
      const r = st.type === 'spell' ? (st.cyclone ? 1.7 : st.radius || 2) : Math.max(0.85, (st.size || 0.5) * 1.7);
      ret.scale.setScalar(r);
      ret.userData.beam.scale.set(1 / r, 1 / r, 1 / r); ret.userData.beam.position.y = 1.6 / r;
      const cs = 1 / Math.max(1, r * 0.6); ret.userData.chev.forEach(c => c.scale.set(cs, cs, 0.35 * cs));
      if (st.type === 'spell' && st.cyclone) { const path = mesh(new THREE.PlaneGeometry(3.4, 9), flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false })), 0, 0.06, -4.5 * (myTeam() === 'blue' ? 1 : -1), obj, false); path.rotation.x = -PI / 2; }
      if (st.type !== 'spell') {
        const u = ret.userData; u.dashes.visible = u.ring2.visible = u.beam.visible = false; u.chev.forEach(c => { c.visible = false; });   // troops: just the troop on its tile
        const model = new THREE.Group(); obj.add(model); ghost.model = model;
        const n = Math.min(5, st.count || 1);
        for (let i = 0; i < n; i++) {
          const R = buildModel(key, myTeam(), st.type); R.group.scale.setScalar((st.size || 0.5) / R.baseR * (st.type === 'troop' ? 1.35 : 1));
          if (n > 1) { const a = i / n * PI * 2 + PI / 2, rr = 0.3 + st.size * 0.9; R.group.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr); }
          R.group.position.y = R.airH; R.group.rotation.y = myTeam() === 'blue' ? PI : 0;
          for (const m of R.mats) m.userData.outlineParameters = NO_OL;
          setOpacity(R.mats, 0.7); model.add(R.group);
        }
        if (st.range > 2) {
          const R0 = st.range + st.size, rr = new THREE.Group(); rr.position.y = 0.07; obj.add(rr);
          const fill = mesh(new THREE.CircleGeometry(R0, 64), flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, depthWrite: false })), 0, 0, 0, rr, false); fill.rotation.x = -PI / 2;
          const edge = mesh(new THREE.RingGeometry(R0 - 0.12, R0, 64), flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false })), 0, 0.002, 0, rr, false); edge.rotation.x = -PI / 2;
          rr.children.forEach(c => c.renderOrder = 4);
          rr.material = { color: { copy: c => { fill.material.color.copy(c); edge.material.color.copy(c); } } };
          ghost.rangeRing = rr;
        }
        const tile = mesh(new THREE.PlaneGeometry(0.96, 0.96), flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false })), 0, 0.055, 0, scene, false);
        tile.rotation.x = -PI / 2; ghost.tile = tile;
      }
      scene.add(obj); ghost.obj = obj;
    }
  }
  if (!ghost.obj) return;
  const sp = snapPlace(key, hover), ok = placeOk(key, sp);
  const tgt = new THREE.Vector3(wx(sp.x), 0, wz(sp.y));
  if (!ghost.shown) { ghost.pos.copy(tgt); ghost.shown = true; }
  ghost.pos.lerp(tgt, 1 - Math.exp(-dt * 22));          // glide smoothly between tiles
  ghost.obj.position.copy(ghost.pos);
  ghost.valid += ((ok ? 1 : 0) - ghost.valid) * Math.min(1, dt * 12);
  const col = new THREE.Color(0xff3b3b).lerp(new THREE.Color(myTeam() === 'blue' ? 0x7fd0ff : 0xffb0b4), ghost.valid);
  const u = ghost.ret.userData;
  for (const m of u.mats) m.color.copy(col);
  u.dashes.rotation.y += dt * (0.8 + (1 - ghost.valid) * 3);
  u.ring2.scale.setScalar(1 + Math.sin(now * 5) * 0.12);
  u.chev.forEach(c => { c.position.z = 1.25 + Math.sin(now * 6) * 0.12; });
  u.beam.material.opacity = 0.1 + Math.sin(now * 4) * 0.04;
  if (ghost.tile) { ghost.tile.position.set(tgt.x, 0.055, tgt.z); ghost.tile.material.color.copy(col); ghost.tile.material.opacity = 0.4; }
  if (ghost.rangeRing) ghost.rangeRing.material.color.copy(col);
  if (ghost.last && Math.hypot(ghost.last.x - hover.x, ghost.last.y - hover.y) > 0.25 && Math.random() < 0.6)
    emit(hover.x, hover.y, 0.15, 1, { tex: STAR, color: col.getHex(), add: true, speed: 0.4, up: 0.8, life: 0.45, grav: 0, size: 0.2, spin: 6 });
  ghost.last = { x: hover.x, y: hover.y };
  ghost.card = key; ghost.at = sp;
}
// the card's name over the see-through troop, and a filling ring while it waits for energy
function ghostLabel() {
  if (!ghost.obj || S.over) return;
  const c = CARDS[ghost.card], cost = costOf(ghost.card), have = S.sandbox ? cost : meP().energy, k = ppt(ghost.at.x, ghost.at.y);
  const [x, y] = proj(ghost.at.x, ghost.at.y, c.type === 'spell' ? 0.6 : c.air ? 3.2 : 2.3);
  octx.textAlign = 'center'; octx.textBaseline = 'middle'; octx.lineWidth = 4; octx.strokeStyle = '#000b';
  octx.font = `900 ${Math.max(13, Math.round(k * 0.6))}px system-ui`;
  octx.strokeText(c.name, x, y); octx.fillStyle = '#fff'; octx.fillText(c.name, x, y);
  if (have >= cost) return;
  const [gx, gy] = proj(ghost.at.x, ghost.at.y, 0.05);
  octx.lineWidth = 7; octx.strokeStyle = '#000a'; octx.beginPath(); octx.arc(gx, gy, k * 0.95, 0, PI * 2); octx.stroke();
  octx.lineWidth = 4; octx.strokeStyle = '#e15cff'; octx.beginPath(); octx.arc(gx, gy, k * 0.95, -PI / 2, -PI / 2 + PI * 2 * have / cost); octx.stroke();
}
// sparkle burst where a card lands
function placeBurst(key, x, y) {
  if (CARDS[key].type === 'spell') emit(x, y, 0.2, 10, { tex: STAR, color: 0xffffff, add: true, speed: 2.5, up: 2, life: 0.4, grav: 2, size: 0.22, spin: 8 });
  else emit(x, y, 0.2, 14, { tex: STAR, color: TEAMLITE[myTeam()], add: true, speed: 3, up: 3, life: 0.5, grav: 4, size: 0.25, spin: 10 });
}

// ---------- Enemy attack ranges while placing a card ----------
const rangeViz = { pool: [], threats: 0, warnAt: null };
function rangeMesh() {
  const g = new THREE.Group();
  const fill = mesh(new THREE.CircleGeometry(1, 72), flat(new THREE.MeshBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.07, depthWrite: false })), 0, 0, 0, g, false);
  const edge = mesh(new THREE.RingGeometry(0.985, 1, 96), flat(new THREE.MeshBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.55, depthWrite: false })), 0, 0.003, 0, g, false);
  fill.rotation.x = edge.rotation.x = -PI / 2; fill.renderOrder = edge.renderOrder = 2;
  g.userData = { fill, edge }; scene.add(g);
  return g;
}
function updateRangeViz(key, hover, now) {
  let i = 0, threats = 0;
  rangeViz.warnAt = null;
  if (key && !S.over) {
    const team = S.sandbox && typeof sbSide !== 'undefined' ? sbSide : myTeam();
    const p = hover ? snapPlace(key, hover) : null;
    const airCard = CARDS[key].air;
    for (const e of S.ents) {
      if (!e.alive || e.team === team || !(e.dmg > 0) || e.range < 2 || e.under) continue;
      const R = e.range + e.r + 0.45;
      const sleeping = e.kind === 'tower' && !e.active;
      if (p && (!airCard || e.hitsAir) && !sleeping && Math.hypot(p.x - e.x, p.y - e.y) <= R) threats++;
    }
    if (threats && p) rangeViz.warnAt = p;
  }
  for (; i < rangeViz.pool.length; i++) rangeViz.pool[i].visible = false;
  rangeViz.threats = threats;
}

// ---------- Aim reticle while controlling a troop ----------
let AIM = null;   // the UI writes the current aim point (tile coords) here
const aimUI = { g: null };
function buildAimUI() {
  const g = new THREE.Group(), mats = [];
  const mat = (op, add) => { const m = flat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending })); mats.push(m); return m; };
  const flatMesh = (geom, m, parent) => { const o = mesh(geom, m, 0, 0.09, 0, parent, false); o.rotation.x = -PI / 2; o.renderOrder = 6; return o; };
  // target marker
  const tgt = new THREE.Group(); g.add(tgt);
  const dash = new THREE.Group(); tgt.add(dash);
  for (let i = 0; i < 8; i++) flatMesh(new THREE.RingGeometry(0.42, 0.55, 6, 1, i / 8 * PI * 2, PI * 2 / 8 * 0.55), mat(1), dash);
  flatMesh(new THREE.CircleGeometry(0.1, 16), mat(1), tgt);
  for (let i = 0; i < 4; i++) { const c = flatMesh(new THREE.PlaneGeometry(0.06, 0.22), mat(1), tgt); const a = i * PI / 2; c.position.set(Math.cos(a) * 0.28, 0.09, Math.sin(a) * 0.28); c.rotation.z = a; }
  const splash = flatMesh(new THREE.RingGeometry(0.94, 1, 40), mat(0.6), tgt);
  // dotted aim line
  const dots = [];
  for (let i = 0; i < 14; i++) dots.push(flatMesh(new THREE.CircleGeometry(0.06, 10), mat(0.8), g));
  // range ring around the troop + melee swing wedge + bomb circle
  const range = flatMesh(new THREE.RingGeometry(0.97, 1, 64), mat(0.3), g);
  const wedge = new THREE.Group(); g.add(wedge);
  const wedgeFill = flatMesh(new THREE.CircleGeometry(1, 32, -0.85, 1.7), mat(0.18, true), wedge);
  const wedgeEdge = flatMesh(new THREE.RingGeometry(0.95, 1, 32, 1, -0.85, 1.7), mat(0.9), wedge);
  const bomb = flatMesh(new THREE.RingGeometry(0.9, 1, 40), mat(0.8), g);
  scene.add(g);
  Object.assign(aimUI, { g, mats, tgt, dash, splash, dots, range, wedge, wedgeFill, wedgeEdge, bomb, spread: 0.85 });
}
function updateAimUI(now, dt) {
  const e = CAM.mode === 'possess' ? S.ents.find(x => x.id === CAM.follow && x.alive && x.possess) : null;
  if (!e || !AIM || e.under || !(e.dmg > 0)) { if (aimUI.g) aimUI.g.visible = false; return; }
  if (!aimUI.g) buildAimUI();
  const A = aimUI; A.g.visible = true;
  const k = e.possess.charge || 0, full = k >= 0.99;
  const col = new THREE.Color(0xffffff).lerp(new THREE.Color(0xffd34d), k);
  if (full) col.lerp(new THREE.Color(0xff8a2a), (Math.sin(now * 18) + 1) * 0.25);
  for (const m of A.mats) m.color.copy(col);
  let dx = AIM.x - e.x, dy = AIM.y - e.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  const ux = wx(e.x), uz = wz(e.y), air = (views.get(e.id) || {}).R?.airH || 0;
  const ranged = (e.proj || e.kamikaze || e.beam) && !(e.air && e.bldgOnly);
  const bomber = e.air && e.bldgOnly;
  A.tgt.visible = ranged; A.dots.forEach(d => d.visible = ranged); A.wedge.visible = !ranged && !bomber; A.bomb.visible = bomber; A.range.visible = ranged;
  if (ranged) {
    const maxR = e.kamikaze ? e.range + 3 + k * 2 : e.beam ? e.range + e.r : e.range + e.r + 1.5 * k;
    const free = e.splash || e.kamikaze;         // splash shots land on the cursor; others fly to full range
    const reach = free ? Math.min(L, maxR) : (e.beam ? maxR : Math.min(L, maxR));
    const px = e.x + dx * reach, py = e.y + dy * reach;
    A.tgt.position.set(wx(px), 0, wz(py));
    A.dash.rotation.y += dt * (1.5 + k * 6);
    A.tgt.scale.setScalar(1 + (full ? Math.sin(now * 12) * 0.08 : 0) + k * 0.25);
    const sr = e.kamikaze ? (e.splash || 1) * (1 + k * 0.5) : e.splash ? e.splash * (1 + 0.3 * k) : 0;
    A.splash.visible = sr > 0; if (sr > 0) A.splash.scale.setScalar(sr / A.tgt.scale.x);
    A.range.position.set(ux, 0, uz); A.range.scale.setScalar(maxR);
    const len = e.beam || !free ? maxR : reach;
    A.dots.forEach((d, i) => { const f = (i + ((now * 2) % 1)) / A.dots.length; d.position.set(ux + dx * len * f, 0.09, uz + dy * len * f); d.scale.setScalar(0.7 + k * 0.6); d.material.opacity = 0.8 * (1 - f * 0.5); });
  } else if (bomber) {
    A.bomb.position.set(ux, 0.09, uz); A.bomb.scale.setScalar(1.3 + k * 0.7);
  } else {
    const reach = e.range + e.r + 0.5 + k * 0.8, spread = (e.cleave ? 1.6 : 0.85) + k * 0.25;
    if (Math.abs(spread - A.spread) > 0.01) {
      A.spread = spread;
      A.wedgeFill.geometry.dispose(); A.wedgeFill.geometry = new THREE.CircleGeometry(1, 32, -spread, spread * 2);
      A.wedgeEdge.geometry.dispose(); A.wedgeEdge.geometry = new THREE.RingGeometry(0.95, 1, 32, 1, -spread, spread * 2);
    }
    A.wedge.position.set(ux, 0, uz); A.wedge.scale.setScalar(reach);
    A.wedge.rotation.y = -Math.atan2(dy, dx) + 0;   // ground-plane angle
    A.wedgeFill.material.opacity = 0.12 + k * 0.35;
  }
  void air;
}

// ---------- Ambient life ----------
function ambient(now) {
  if (Math.random() < 0.04) { const x = Math.random() * W, y = Math.random() * H; if (Math.abs(y - 16) > 1.5) emit(x, y, 0.3, 1, { tex: STAR, color: [0xffe066, 0xffffff, 0xff9ad5][Math.random() * 3 | 0], speed: 0.15, up: 0.25, life: 2.5, grav: 0, size: 0.1, alpha: 0.7, spin: 1 }); }
  if (Math.random() < 0.08) emit(Math.random() * W, 15.2 + Math.random() * 1.6, -0.25, 1, { color: 0xe6f8ff, speed: 0.2, up: 0.1, life: 0.8, grav: 0, size: 0.18, alpha: 0.6 });
}

// ---------- Camera ----------
let viewSign = 1;
function fitCamera() {
  camera.zoom = 1;
  camera.aspect = VW / VH;
  const flip = viewSign;
  const dir = new THREE.Vector3(0, Math.sin(CAM_EL), Math.cos(CAM_EL) * flip);
  const pts = [];
  for (const x of [-W / 2 - 0.4, W / 2 + 0.4]) for (const z of [-H / 2 - 0.4, H / 2 + 0.4]) for (const y of [0, 3.6]) pts.push(new THREE.Vector3(x, y, z));
  const topPad = 46 / VH * 2;
  camTarget.set(0, 0, 1 * flip);
  const place = d => { camera.position.copy(camTarget).addScaledVector(dir, d); camera.lookAt(camTarget); camera.updateProjectionMatrix(); camera.updateMatrixWorld(); };
  for (let it = 0; it < 5; it++) {
    let lo = 5, hi = 400;
    for (let i = 0; i < 32; i++) {
      const d = (lo + hi) / 2; place(d);
      const ok = pts.every(p => { const q = p.clone().project(camera); return Math.abs(q.x) < 0.985 && q.y < 0.99 - topPad && q.y > -0.99; });
      ok ? hi = d : lo = d;
    }
    place(hi);
    let mn = 9, mx = -9; for (const p of pts) { const q = p.clone().project(camera); mn = Math.min(mn, q.y); mx = Math.max(mx, q.y); }
    camTarget.z -= ((mx + mn) / 2 + topPad / 2) * 6 * flip;
  }
  camHome.copy(camera.position);
  const d = camera.position.distanceTo(camTarget);
  if (CAM.mode === 'fixed') { scene.fog.near = d * 1.4; scene.fog.far = d * 3; }
}
// Camera modes: 'fixed' (classic overview), 'free' (fly around), 'possess' (follow a troop)
const CAM = { mode: 'fixed', yaw: 0, pitch: 0.9, dist: 40, target: new THREE.Vector3(), follow: 0 };
function camFromFixed() {
  const off = camHome.clone().sub(camTarget);
  CAM.dist = off.length(); CAM.pitch = Math.asin(off.y / CAM.dist); CAM.yaw = Math.atan2(off.x, off.z); CAM.target.copy(camTarget);
}
function camSetMode(mode, followId) {
  if (mode !== 'fixed' && CAM.mode === 'fixed') camFromFixed();
  if (mode === 'possess' && CAM.mode !== 'possess') { CAM.dist = 7.5; CAM.pitch = 0.5; CAM.yaw = myTeam() === 'blue' ? 0 : PI; }
  if (mode === 'free' && CAM.mode === 'possess') { CAM.dist = Math.max(CAM.dist, 16); CAM.pitch = Math.max(CAM.pitch, 0.75); }
  CAM.mode = mode; CAM.follow = followId || 0;
}
const clampTarget = () => { CAM.target.x = clamp(CAM.target.x, -22, 22); CAM.target.z = clamp(CAM.target.z, -28, 28); CAM.target.y = Math.max(0, CAM.target.y); };
function camBasis() { return { fx: -Math.sin(CAM.yaw), fz: -Math.cos(CAM.yaw), rx: Math.cos(CAM.yaw), rz: -Math.sin(CAM.yaw) }; }
function camOrbit(dx, dy) { CAM.yaw -= dx * 0.008; CAM.pitch = clamp(CAM.pitch + dy * 0.006, 0.12, 1.45); }
function camPan(dx, dy) {
  const b = camBasis(), k = CAM.dist * 0.0022;
  CAM.target.x += -b.rx * dx * k + b.fx * dy * k; CAM.target.z += -b.rz * dx * k + b.fz * dy * k; clampTarget();
}
function camMove(ix, iy, dt) {
  const b = camBasis(), k = Math.max(6, CAM.dist * 0.8) * dt;
  CAM.target.x += (b.rx * ix + b.fx * iy) * k; CAM.target.z += (b.rz * ix + b.fz * iy) * k; clampTarget();
}
function camZoom(f) { CAM.dist = clamp(CAM.dist * f, CAM.mode === 'possess' ? 3 : 4, 90); }
// turn stick/keys (right, forward) into a direction in tile space, relative to the camera
function steerFromInput(ix, iy) { const b = camBasis(); return { mx: b.rx * ix + b.fx * iy, my: b.rz * ix + b.fz * iy }; }
function applyCamera(dt) {
  const zoom = camPunch(dt);
  if (Math.abs(camera.zoom - zoom) > 1e-5) { camera.zoom = zoom; camera.updateProjectionMatrix(); }
  const fov = CAM.mode === 'possess' ? 46 : 30;
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 5); camera.updateProjectionMatrix(); }
  if (CAM.mode === 'fixed') { camera.position.copy(camHome); camera.lookAt(camTarget); }
  else {
    if (CAM.mode === 'possess') {
      const e = S.ents.find(x => x.id === CAM.follow), v = views.get(CAM.follow);
      if (e && e.alive) { const t = new THREE.Vector3(wx(e.x), (v ? v.R.airH : 0) + 0.9, wz(e.y)); CAM.target.lerp(t, 1 - Math.exp(-10 * dt)); }
    }
    const cp = Math.cos(CAM.pitch);
    camera.position.set(CAM.target.x + Math.sin(CAM.yaw) * cp * CAM.dist, CAM.target.y + Math.sin(CAM.pitch) * CAM.dist, CAM.target.z + Math.cos(CAM.yaw) * cp * CAM.dist);
    camera.lookAt(CAM.target);
    scene.fog.near = 30 + CAM.dist; scene.fog.far = 100 + CAM.dist * 2;
  }
  if (S.shake > 0) camera.position.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, 0).multiplyScalar(S.shake * (CAM.mode === 'fixed' ? 0.8 : 0.25)));
  camera.updateMatrixWorld();
}
function pickOwnTroop(p) {
  let best = null, bd = 1.7;
  for (const e of S.ents) if (e.alive && e.kind === 'troop' && e.owner === S.me && !e.under) { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) { bd = d; best = e; } }
  return best;
}

function resizeCanvas() {
  const st = document.getElementById('stage');
  VW = Math.max(1, st.clientWidth); VH = Math.max(1, st.clientHeight); PR = Math.min(typeof GFX === 'undefined' ? 2 : GFX.maxPR, window.devicePixelRatio || 1);
  renderer.setPixelRatio(PR); renderer.setSize(VW, VH, false);
  ov.width = Math.round(VW * PR); ov.height = Math.round(VH * PR);
  fitCamera();
  if (typeof fxResize === 'function') fxResize();
}
const _ray = new THREE.Raycaster(), _ndc = new THREE.Vector2(), _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _hit = new THREE.Vector3();
function screenToTile(cx, cy) {
  const r = cv.getBoundingClientRect();
  _ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  _ray.setFromCamera(_ndc, camera);
  if (!_ray.ray.intersectPlane(_plane, _hit)) return null;
  const x = _hit.x + W / 2, y = _hit.z + H / 2;
  return (x >= 0 && x <= W && y >= 0 && y <= H) ? { x, y } : null;
}

// ---------- 2D overlay (health bars, numbers, status) ----------
const _v = new THREE.Vector3();
function proj(x, y, h) { _v.set(wx(x), h, wz(y)).project(camera); return _v.z > 1 ? [-9999, -9999] : [(_v.x + 1) / 2 * VW, (1 - _v.y) / 2 * VH]; }
function ppt(x, y) { const a = proj(x - 0.5, y, 0), b = proj(x + 0.5, y, 0); return Math.hypot(b[0] - a[0], b[1] - a[1]); }
function obar(cx, cy, w, h, frac, col) {
  const r = h / 2;
  octx.fillStyle = '#000c'; roundRectO(cx - w / 2 - 1.5, cy - 1.5, w + 3, h + 3, r + 1.5); octx.fill();
  octx.fillStyle = col; roundRectO(cx - w / 2, cy, Math.max(h, w * clamp(frac, 0, 1)), h, r); octx.fill();
  octx.fillStyle = '#ffffff40'; roundRectO(cx - w / 2, cy, Math.max(h, w * clamp(frac, 0, 1)), h * 0.45, r * 0.5); octx.fill();
}
function roundRectO(x, y, w, h, r) { octx.beginPath(); octx.moveTo(x + r, y); octx.arcTo(x + w, y, x + w, y + h, r); octx.arcTo(x + w, y + h, x, y + h, r); octx.arcTo(x, y + h, x, y, r); octx.arcTo(x, y, x + w, y, r); octx.closePath(); }
function oemoji(ch, x, y, px) { octx.font = `${Math.round(px)}px ${EMOJI_FONT}`; octx.textAlign = 'center'; octx.textBaseline = 'middle'; octx.fillText(ch, x, y); }
function drawOverlay(now) {
  octx.setTransform(PR, 0, 0, PR, 0, 0); octx.clearRect(0, 0, VW, VH);
  for (const e of S.ents) {
    const v = views.get(e.id); if (!v) continue;
    const k = ppt(e.x, e.y);
    if (e.kind === 'tower') {
      if (!e.alive) continue;
      const [x, y] = proj(e.x, e.y, v.top + 0.5);
      const w = e.r * 1.7 * k, hh = Math.max(6, k * 0.26);
      obar(x, y, w, hh, e.hp / e.maxhp, TEAMBAR[e.team]); trailBar(e, x, y, w, hh);
      octx.font = `900 ${Math.max(11, Math.round(k * 0.48))}px system-ui`; octx.textAlign = 'center'; octx.textBaseline = 'bottom';
      octx.lineWidth = 4; octx.strokeStyle = '#000b'; octx.strokeText(Math.ceil(e.hp), x, y - 2); octx.fillStyle = '#fff'; octx.fillText(Math.ceil(e.hp), x, y - 2);
      if (e.king && !e.active) oemoji('💤', x + w / 2 + 8, y - 6 + Math.sin(now * 2) * 3, k * 0.6);
      statusRow(e, x, y - k * 0.8, k);
      continue;
    }
    const top = v.h + (e.deploy > 0 && !e.under ? 4.5 * (2 * e.deploy - e.deploy * e.deploy) : 0) + 0.25;
    const [x, y] = proj(e.x, e.y, top);
    const hide = (e.stealth && e.team !== myTeam()) || e.under;
    if (!hide && e.deploy <= 0 && (e.hp < e.maxhp || e.maxShield > 0 || e.kind === 'building')) {
      const w = Math.max(18, e.r * 2.1 * k), hh = Math.max(4, k * 0.15);
      obar(x, y, w, hh, e.hp / e.maxhp, TEAMBAR[e.team]); if (!e.maxShield) trailBar(e, x, y, w, hh);
      if (e.shield > 0) obar(x, y - hh - 3, w, Math.max(3, hh * 0.75), e.shield / e.maxShield, '#e6ecf5');
    }
    if (e.deploy > 0 && !e.under) {
      const [gx, gy] = proj(e.x, e.y, 0.05);
      octx.beginPath(); octx.arc(gx, gy, (e.r + 0.15) * k, -PI / 2, -PI / 2 + PI * 2 * (1 - e.deploy)); octx.strokeStyle = '#fff'; octx.lineWidth = 2.5; octx.stroke();
    }
    if (!hide) statusRow(e, x, y - k * 0.35, k);
    if (e.champion && !e.under) oemoji('⭐', x, y - k * 0.75, Math.max(11, k * 0.45));
  }
  if (CAM.mode === 'possess') {
    const e = S.ents.find(x => x.id === CAM.follow && x.alive && x.possess);
    const k = e ? (e.possess.charge || 0) : 0;
    if (e && (k > 0 || e.possess.hold)) {
      const v = views.get(e.id), [x, y] = proj(e.x, e.y, (v ? v.h : 1) * 0.5), rad = Math.max(26, ppt(e.x, e.y) * (e.r + 0.55));
      octx.lineCap = 'round';
      octx.lineWidth = 7; octx.strokeStyle = '#000a'; octx.beginPath(); octx.arc(x, y, rad, -PI / 2, PI * 1.5); octx.stroke();
      octx.lineWidth = 5; octx.strokeStyle = k >= 0.99 ? (Math.sin(now * 18) > 0 ? '#ffe066' : '#ff8a2a') : `hsl(${50 - k * 10}, 100%, ${70 - k * 15}%)`;
      octx.beginPath(); octx.arc(x, y, rad, -PI / 2, -PI / 2 + PI * 2 * k); octx.stroke();
      if (k >= 0.99) { octx.font = '900 13px system-ui'; octx.textAlign = 'center'; octx.lineWidth = 3; octx.strokeStyle = '#000b'; octx.strokeText('MAX', x, y - rad - 8); octx.fillStyle = '#ffe066'; octx.fillText('MAX', x, y - rad - 8); }
      octx.lineCap = 'butt';
    }
  }
  octx.font = `900 ${Math.round(ppt(9, 16) * 0.75)}px system-ui`; octx.textAlign = 'center'; octx.textBaseline = 'middle';
  for (const t of S.texts) {
    const [x, y] = proj(t.x, t.y, 1.2 + (1 - t.t) * 1.2);
    const pop = 1 + Math.max(0, (t.t - (t.dur || 1) + 0.15)) * 3;
    octx.save(); octx.translate(x, y); octx.scale(pop, pop);
    octx.globalAlpha = Math.min(1, t.t * 2); octx.lineWidth = 4; octx.strokeStyle = '#000a'; octx.strokeText(t.txt, 0, 0); octx.fillStyle = t.col; octx.fillText(t.txt, 0, 0);
    octx.restore();
  }
  octx.globalAlpha = 1;
  ghostLabel();
  drawFeel(now);
}
function statusRow(e, x, y, k) {
  const ic = [];
  if (e.frozen > 0) ic.push('❄️'); if (e.stunT > 0) ic.push('💫'); if (e.slowT > 0) ic.push('🐌'); if (e.burn) ic.push('🔥'); if (e.rageT > 0) ic.push('💢');
  ic.forEach((c, i) => oemoji(c, x + (i - (ic.length - 1) / 2) * k * 0.45, y, Math.max(10, k * 0.4)));
}

// Build every card in play while the battle loads, so nothing stutters when it first appears.
// Each model is drawn once, too small to see, then set aside (kept, so the graphics stay ready).
const WARM = new Map(); let warmGroup = null;
function warmUp() {
  warmGroup = new THREE.Group(); warmGroup.position.y = 0.5;
  for (const p of S.players) for (const key of p.deck || p.hand || []) {
    const id = key + p.team, c = CARDS[key];
    if (WARM.has(id) || !c || c.type === 'spell') continue;
    const g = buildModel(key, p.team, c.type).group;
    g.scale.setScalar(0.0005); g.traverse(o => { o.frustumCulled = false; }); WARM.set(id, g); warmGroup.add(g);
  }
  scene.add(warmGroup);
}

// ---------- Frame ----------
function draw(selKey, hover) {
  const now = performance.now() / 1000, dt = Math.min(0.05, now - lastT); lastT = now;
  if (warmGroup) { scene.remove(warmGroup); warmGroup = null; }
  if (S !== lastS) { resetViews(); lastS = S; warmUp(); }
  else if (S.rewarm) { S.rewarm = false; warmUp(); }   // decks were just drafted
  const vs = myTeam() === 'red' ? -1 : 1;
  if (vs !== viewSign) { viewSign = vs; fitCamera(); }
  frameNo++;
  syncEnts(now, dt); syncProjs(); syncBolts(now); syncZones(now); syncFx();
  tickBodies(dt); tickParticles(dt); tickDecals(dt); ambient(now);
  arena.waterTex.offset.x = (now * 0.05) % 1;
  updateDeployZone(hover && hover.queued ? null : selKey); updateGhost(selKey, hover, now, dt); updateAimUI(now, dt);
  scene.background.lerp(S.mode === 'chaos' && S.twist ? SKY_CHAOS : SKY, 0.05);
  scene.fog.color.copy(scene.background);
  applyCamera(dt);
  typeof renderScene === 'function' ? renderScene(dt) : (outline ? outline.render(scene, camera) : renderer.render(scene, camera));
  drawOverlay(now);
}
