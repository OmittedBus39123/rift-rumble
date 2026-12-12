'use strict';
// ============================================================
//  Rift Rumble — visual polish layered on top of render3d.js:
//  bloom glow, colour grading + screen effects, flash lights,
//  and a richer particle system. Toggle in the pause menu.
// ============================================================

const GFX = {
  level: (() => { try { return localStorage.getItem('rr_gfx2') || 'high'; } catch (_) { return 'high'; } })(),
  slowFrames: 0, frames: 0, maxPR: 2,
  opts: { hdr: true, samples: 2, scale: 1 },   // 4x MSAA on a float target was the big cost on Macs
};
const hiFx = () => GFX.level === 'high';

// ---------- Post-processing: outline render -> bloom -> grade ----------
let composer = null, bloomPass = null, gradePass = null, hdrTargets = false;

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uAberr: { value: 0 }, uVig: { value: 0.32 }, uSat: { value: 1.08 }, uCon: { value: 1.04 },
    uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(1, 1, 1) },
    uHurt: { value: 0 }, uWarm: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uAberr, uVig, uSat, uCon, uFlash, uHurt, uWarm; uniform vec3 uFlashCol;
    varying vec2 vUv;
    // keep cartoon colours as they are, softly roll off anything brighter
    vec3 shoulder(vec3 c) { vec3 o = c - 0.85; return mix(c, 0.85 + 0.15 * (1.0 - exp(-o / 0.15)), step(0.85, c)); }
    void main() {
      vec2 c = vUv - 0.5; float d = length(c);
      vec2 off = c * uAberr * (0.4 + d * 1.6);
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      col = shoulder(max(col, 0.0));
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uCon + 0.5;
      col *= mix(vec3(1.0), vec3(1.08, 1.0, 0.9), uWarm);
      col *= 1.0 - uVig * smoothstep(0.38, 0.9, d);
      col = mix(col, vec3(0.75, 0.04, 0.06), uHurt * smoothstep(0.32, 0.78, d));
      col += uFlashCol * uFlash;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

function makeOutlinePass() {
  const p = new THREE.Pass(); p.needsSwap = false;
  p.render = function (r, writeBuffer, readBuffer) {
    const ac = r.autoClear; r.autoClear = true;
    r.setRenderTarget(readBuffer);
    outline ? outline.render(scene, camera) : r.render(scene, camera);
    r.autoClear = ac;
  };
  return p;
}
function buildComposer() {
  if (composer || !THREE.EffectComposer || !THREE.UnrealBloomPass || !THREE.ShaderPass) return;
  try {
    const gl2 = renderer.capabilities.isWebGL2;
    hdrTargets = GFX.opts.hdr && gl2 && !!renderer.extensions.get('EXT_color_buffer_float');
    const size = fxSize();
    const opts = { format: THREE.RGBAFormat, type: hdrTargets ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const rt = gl2 && THREE.WebGLMultisampleRenderTarget ? new THREE.WebGLMultisampleRenderTarget(size.x, size.y, opts) : new THREE.WebGLRenderTarget(size.x, size.y, opts);
    if ('samples' in rt) rt.samples = GFX.opts.samples;   // keep edges smooth (the canvas' own antialiasing is bypassed)
    composer = new THREE.EffectComposer(renderer, rt);
    composer.addPass(makeOutlinePass());
    // only things brighter than a lit white surface glow: fire, magic, lightning, gems
    bloomPass = new THREE.UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.6, 0.45, hdrTargets ? 1.3 : 0.92);
    composer.addPass(bloomPass);
    gradePass = new THREE.ShaderPass(GRADE_SHADER);
    composer.addPass(gradePass);
    composer.setSize(size.x, size.y);
  } catch (err) {
    console.warn('Bloom unavailable, using simple rendering', err);
    composer = null; GFX.level = 'low';
  }
}
function fxSize() { return renderer.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(GFX.opts.scale).floor(); }
function fxResize() {
  if (!composer) return;
  const size = fxSize();
  composer.setSize(size.x, size.y);
}
function rebuildComposer() { if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); } composer = bloomPass = gradePass = null; }

// ---------- Screen effects ----------
const SCR = { flash: 0, flashCol: new THREE.Color(1, 1, 1), aberr: 0, hurt: 0 };
function screenFlash(col, amt) { if (amt > SCR.flash * 0.6) SCR.flashCol.set(col); SCR.flash = Math.min(0.7, Math.max(SCR.flash, amt)); }
function screenKick(amt) { SCR.aberr = Math.min(0.012, Math.max(SCR.aberr, amt * 0.4)); }
const lowFxDiv = (() => {
  const d = document.createElement('div');
  d.id = 'screenfx';
  d.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;transition:none';
  const st = document.getElementById('stage'), ovc = document.getElementById('ov');
  if (st) st.insertBefore(d, ovc);
  return d;
})();
function tickScreen(dt) {
  SCR.flash *= Math.exp(-dt * 7);
  SCR.hurt *= Math.exp(-dt * 2.2);
  SCR.aberr = Math.max(SCR.aberr * Math.exp(-dt * 6), (S.shake || 0) * 0.01);
  const warm = S.overtime ? 0.6 : 0;
  if (gradePass) {
    const u = gradePass.uniforms;
    u.uFlash.value = SCR.flash; u.uFlashCol.value.copy(SCR.flashCol);
    u.uAberr.value = SCR.aberr; u.uHurt.value = SCR.hurt;
    u.uWarm.value += (warm - u.uWarm.value) * Math.min(1, dt * 2);
  }
  // simple-mode fallback: a CSS overlay for flashes and the hurt vignette
  if (!hiFx() || !composer) {
    const f = SCR.flash, h = SCR.hurt;
    lowFxDiv.style.opacity = Math.min(1, f + h * 1.2).toFixed(3);
    lowFxDiv.style.background = h > f
      ? 'radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(190,10,20,0.85) 100%)'
      : `rgba(${SCR.flashCol.r * 255 | 0},${SCR.flashCol.g * 255 | 0},${SCR.flashCol.b * 255 | 0},0.9)`;
  } else lowFxDiv.style.opacity = '0';
}

// ---------- Flash lights (a fixed pool, so shaders never recompile mid-battle) ----------
const LPOOL = [];
for (let i = 0; i < 6; i++) {
  const l = new THREE.PointLight(0xffffff, 0, 6, 2);
  l.position.set(0, -40, 0); scene.add(l);
  LPOOL.push({ l, t: 0, dur: 1, i0: 0 });
}
function lightFlash(x, y, h, col, intensity, range, dur) {
  if (!hiFx()) return;
  // don't stack lights on one spot; just refresh the one already there
  for (const p of LPOOL) if (p.t > p.dur * 0.4 && p.l.position.distanceToSquared(new THREE.Vector3(wx(x), h, wz(y))) < 4) { p.t = Math.max(p.t, dur * 0.8); return; }
  intensity *= 0.45;
  let s = LPOOL[0];
  for (const p of LPOOL) if (p.t / p.dur * p.i0 < s.t / s.dur * s.i0) s = p;
  s.l.color.set(col); s.l.position.set(wx(x), h, wz(y)); s.l.distance = range;
  s.i0 = intensity; s.t = dur; s.dur = dur;
}
function tickLights(dt) {
  for (const p of LPOOL) {
    if (p.t <= 0) { p.l.intensity = 0; continue; }
    p.t -= dt; const k = Math.max(0, p.t / p.dur);
    p.l.intensity = p.i0 * k * k * (0.85 + Math.random() * 0.3);
  }
}

// ---------- Particles: colour-over-life, streaks, flicker, smoke wobble ----------
const SPARK = canvasTex(64, 16, g => { const gr = g.createLinearGradient(0, 0, 64, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g.fillStyle = gr; g.beginPath(); g.ellipse(32, 8, 32, 6, 0, 0, PI * 2); g.fill(); });
const SMOKE = canvasTex(64, 64, g => { for (let i = 0; i < 9; i++) { const x = 18 + Math.random() * 28, y = 18 + Math.random() * 28, r = 10 + Math.random() * 12; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, PI * 2); g.fill(); } });
const FLARE = canvasTex(64, 64, g => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.ellipse(32, 32, 31, 2, 0, 0, PI * 2); g.ellipse(32, 32, 2, 31, 0, 0, PI * 2); g.fill(); });

const _vm = new THREE.Matrix4();
emit = function (x, y, h, n, o = {}) {
  const cap = hiFx() ? 900 : 320;
  if (!hiFx()) n = Math.ceil(n * 0.6);
  for (let i = 0; i < n; i++) {
    if (PARTS.length > cap) return;
    let sp = FREE.pop();
    if (!sp) sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, transparent: true, depthWrite: false }));
    const m = sp.material;
    m.map = o.tex || (o.streak ? SPARK : GLOW);
    m.color.set(o.color ?? 0xffffff);
    m.blending = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    m.opacity = o.alpha ?? 1;
    m.rotation = Math.random() * PI * 2;
    const a = Math.random() * PI * 2, s = (o.speed ?? 2) * (0.4 + Math.random() * 0.8);
    sp.position.set(wx(x) + (Math.random() - 0.5) * (o.spread ?? 0.3), h + Math.random() * (o.hj ?? 0.2), wz(y) + (Math.random() - 0.5) * (o.spread ?? 0.3));
    const u = sp.userData.c1 ? sp.userData : (sp.userData = { c1: new THREE.Color(), c2: new THREE.Color() });
    u.c1.set(o.color ?? 0xffffff);
    if (o.color2 !== undefined) { u.c2.set(o.color2); u.fade = true; } else u.fade = false;
    u.vx = Math.cos(a) * s; u.vy = (o.up ?? 2) * (0.5 + Math.random()); u.vz = Math.sin(a) * s;
    u.life = (o.life ?? 0.6) * (0.7 + Math.random() * 0.6); u.max = u.life;
    u.grav = o.grav ?? 4; u.size = (o.size ?? 0.35) * (o.sizeJ ? 0.6 + Math.random() * 0.8 : 1); u.grow = o.grow ?? 1; u.a0 = o.alpha ?? 1;
    u.spin = o.spin ? (Math.random() - 0.5) * o.spin : 0; u.drag = o.drag ?? 0;
    u.streak = o.streak ? (o.stretch ?? 0.09) : 0; u.flicker = o.flicker || 0; u.wobble = o.wobble || 0; u.ph = Math.random() * 10;
    u.bounce = o.bounce ?? 0.3; u.fadeIn = o.fadeIn || 0;
    sp.scale.set(u.size, u.size, 1);
    scene.add(sp); PARTS.push(sp);
  }
};
tickParticles = function (dt) {
  _vm.copy(camera.matrixWorldInverse); const e = _vm.elements;
  for (let i = PARTS.length - 1; i >= 0; i--) {
    const p = PARTS[i], u = p.userData, m = p.material;
    u.life -= dt;
    if (u.life <= 0) { scene.remove(p); PARTS.splice(i, 1); FREE.push(p); continue; }
    u.vy -= u.grav * dt;
    if (u.drag) { const d = Math.exp(-u.drag * dt); u.vx *= d; u.vz *= d; u.vy *= d; }
    if (u.wobble) { u.ph += dt * 3; u.vx += Math.sin(u.ph) * u.wobble * dt; u.vz += Math.cos(u.ph * 1.3) * u.wobble * dt; }
    p.position.x += u.vx * dt; p.position.y += u.vy * dt; p.position.z += u.vz * dt;
    if (p.position.y < 0.05) { p.position.y = 0.05; u.vy *= -u.bounce; u.vx *= 0.7; u.vz *= 0.7; }
    const k = u.life / u.max, age = 1 - k;
    if (u.fade) m.color.copy(u.c1).lerp(u.c2, age);
    let a = u.a0 * Math.min(1, k * 1.8);
    if (u.fadeIn) a *= Math.min(1, age / u.fadeIn);
    if (u.flicker) a *= 1 - u.flicker * Math.random();
    m.opacity = a;
    const sz = u.size * (1 + age * u.grow);
    if (u.streak) {
      // stretch along the direction of travel as seen by the camera
      const vx = e[0] * u.vx + e[4] * u.vy + e[8] * u.vz, vy = e[1] * u.vx + e[5] * u.vy + e[9] * u.vz;
      m.rotation = Math.atan2(vy, vx);
      p.scale.set(sz * (1.5 + Math.hypot(vx, vy) * u.streak * 10), sz * 0.45, 1);
    } else {
      m.rotation += u.spin * dt;
      p.scale.set(sz, sz, 1);
    }
  }
};

// richer versions of the shared effects
Object.assign(FX, {
  flash: (x, y, h, col = 0xffffff, size = 2, life = 0.18) => emit(x, y, h, 1, { tex: FLARE, color: col, add: true, speed: 0, up: 0, grav: 0, life, size, grow: 0.6, spread: 0, hj: 0 }),
  sparks: (x, y, h, col = 0xfff2b0, n = 5) => {
    emit(x, y, h, n, { streak: true, color: 0xffffff, color2: col, add: true, speed: 4.2, up: 2.6, life: 0.32, grav: 9, size: 0.16, bounce: 0.45, stretch: 0.12 });
    if (n >= 4) emit(x, y, h, 1, { color: col, add: true, speed: 0, up: 0, life: 0.14, grav: 0, size: 0.9, grow: 0.5, spread: 0 });
  },
  embers: (x, y, h, n = 6, r = 1) => emit(x, y, h, n, { color: 0xffe08a, color2: 0xff4a12, add: true, speed: 0.8 * r, up: 1.6, life: 1.2, grav: -0.6, size: 0.09, sizeJ: true, flicker: 0.5, wobble: 2.5, spread: r, drag: 0.6 }),
  smoke: (x, y, h, n = 4, r = 1, col = 0x4a4650) => emit(x, y, h, n, { tex: SMOKE, color: col, color2: 0x9a96a0, speed: 0.6 * r, up: 0.9, life: 1.6, grav: -0.35, size: 0.7 * r, sizeJ: true, alpha: 0.55, grow: 2.2, drag: 1.2, wobble: 1, spin: 0.8, fadeIn: 0.15, spread: 0.6 * r }),
  dust: (x, y, n = 10, s = 1) => {
    emit(x, y, 0.12, n, { tex: SMOKE, color: 0xe9dcbc, color2: 0xf6efdf, speed: 2.6 * s, up: 0.5, life: 0.75, grav: 0.4, size: 0.5 * s, sizeJ: true, alpha: 0.85, grow: 1.6, drag: 3.5, spin: 1.5, spread: 0.3 * s });
    if (hiFx() && n >= 6) emit(x, y, 0.1, Math.ceil(n / 3), { color: 0x8a7a5a, speed: 3 * s, up: 2.5, life: 0.5, grav: 12, size: 0.07, bounce: 0.35 });
  },
  fire: (x, y, n, r = 1) => {
    emit(x, y, 0.3, n, { color: 0xffd070, color2: 0xff3a0a, alpha: 0.8, add: true, speed: 3.6 * r, up: 2.6, life: 0.55, grav: -0.5, size: 0.7 * r, sizeJ: true, drag: 3, grow: 0.4, wobble: 2 });
    FX.smoke(x, y, 0.6, Math.max(2, n / 3 | 0), r);
    FX.embers(x, y, 0.4, Math.max(3, n / 2 | 0), r);
    emit(x, y, 0.3, n / 3 | 0, { streak: true, color: 0xffffff, color2: 0xffa040, add: true, speed: 6 * r, up: 4, life: 0.4, grav: 9, size: 0.14, bounce: 0.4 });
    FX.flash(x, y, 0.6, 0xffb060, 1.4 * r, 0.16);
  },
  ice: (x, y, r) => {
    emit(x, y, 0.4, 18, { streak: true, color: 0xffffff, color2: 0x9fe6ff, add: true, speed: 3 * r / 3, up: 2.5, life: 0.7, grav: 4, size: 0.2, spread: r });
    emit(x, y, 0.3, 10, { tex: SMOKE, color: 0xdff8ff, color2: 0xffffff, speed: 1, up: 0.4, life: 1.1, grav: -0.2, size: 0.8, alpha: 0.5, grow: 1.5, spread: r, drag: 1.5 });
    emit(x, y, 0.4, 8, { tex: STAR, color: 0xe6fdff, add: true, speed: 2, up: 2.5, life: 0.7, grav: 4, size: 0.3, spread: r, spin: 6 });
  },
  heal: (x, y, r) => {
    emit(x, y, 0.3, 14, { tex: FLARE, color: 0xb8ffc0, color2: 0x4fdc6a, add: true, speed: 0.5, up: 2.2, life: 0.9, grav: -0.5, size: 0.3, spread: r * 1.4, spin: 3, flicker: 0.3 });
  },
});

// ---------- React to what happens on the field ----------
const seenFx = new WeakSet(), towerHp = new Map();
const HOT = ['#ff9a3c', '#ffb347', '#ff6a00', '#ff5a1f', '#ffe066', '#c97a4a'];
function onFx(f) {
  if (f.fxk === 'zap') {
    lightFlash(f.x, f.y, 2.5, 0xcfe4ff, f.small ? 1.6 : 4.5, f.small ? 4 : 9, f.small ? 0.2 : 0.4);
    FX.flash(f.x, f.y, 0.5, 0xdfefff, f.small ? 1 : 2.4, 0.2);
    if (!f.small) { screenFlash(0xdfeeff, 0.32); screenKick(0.02); FX.embers(f.x, f.y, 0.3, 6, 0.6); }
  } else if (f.fxk === 'fire') {
    lightFlash(f.x, f.y, 1.4, 0xff7a2a, 3, 6, 1.0);
    screenFlash(0xff8a3a, 0.07);
    FX.embers(f.x, f.y, 0.5, 6, f.r); FX.smoke(f.x, f.y, 2.6, 2, f.r);
  } else if (f.slam) {
    lightFlash(f.x, f.y, 1.2, 0xffe2b0, f.small ? 1.2 : 2.2, f.r * 3, 0.4);
    screenKick(f.small ? 0.012 : 0.024);
    FX.flash(f.x, f.y, 0.4, 0xfff0d0, f.r * 1.0, 0.16);
  } else if (!f.line && !f.arc && f.r >= 1) {
    const c = String(f.color || '').toLowerCase().slice(0, 7);
    if (HOT.includes(c)) {
      lightFlash(f.x, f.y, 1.4, 0xff8a3a, 1.6 + f.r * 0.5, f.r * 3.2, 0.5);
      FX.flash(f.x, f.y, 0.6, 0xffb060, f.r * 0.9, 0.16);
      if (f.r >= 1.8) { screenKick(0.012); FX.smoke(f.x, f.y, 0.8, 3, f.r * 0.6); FX.embers(f.x, f.y, 0.4, 5, f.r * 0.6); }
    } else if (c === '#aef4ff') { lightFlash(f.x, f.y, 1.5, 0x9fe6ff, 2.2, f.r * 3, 0.6); screenFlash(0xcff6ff, 0.12); }
    else if (c === '#7dff9a') lightFlash(f.x, f.y, 1.5, 0x7dff9a, 1.4, f.r * 3, 0.6);
    else if (c === '#fff6a0') lightFlash(f.x, f.y, 1.5, 0xfff6a0, 1, f.r * 2.5, 0.3);
  }
}
function watchField() {
  for (const f of S.fx) if (!seenFx.has(f)) { seenFx.add(f); onFx(f); }
  const mine = myTeam();
  for (const e of S.ents) {
    if (e.kind !== 'tower') continue;
    const prev = towerHp.get(e.id);
    towerHp.set(e.id, e.alive ? e.hp : 0);
    if (prev === undefined) continue;
    const drop = prev - (e.alive ? e.hp : 0);
    if (drop > 0 && e.team === mine) SCR.hurt = Math.min(0.55, SCR.hurt + drop / (e.king ? 900 : 700));
    if (prev > 0 && !e.alive) {
      screenFlash(e.team === mine ? 0xffd0d0 : 0xfff2b0, 0.45); screenKick(0.035);
      lightFlash(e.x, e.y, 3, 0xffc070, 5, 12, 0.9);
      FX.fire(e.x, e.y, 24, 1.6); FX.smoke(e.x, e.y, 2, 10, 2);
    }
  }
}

// ---------- Frame: called by render3d's draw() ----------
let lastFxS = null;
function renderScene(dt) {
  if (S !== lastFxS) { lastFxS = S; towerHp.clear(); SCR.flash = SCR.hurt = SCR.aberr = 0; }
  watchField(); tickLights(dt); tickScreen(dt);
  // auto-drop to simple graphics if the game is struggling
  if (hiFx() && !document.hidden && dt > 0) {
    GFX.frames++; if (dt > 1 / 26) GFX.slowFrames++;
    if (GFX.frames >= 120) {
      if (GFX.slowFrames > 75 && GFX.maxPR > 1.5 && PR > 1.5) { GFX.maxPR = 1.5; resizeCanvas(); }   // first try: slightly fewer pixels
      else if (GFX.slowFrames > 75) { setGfx('low'); if (typeof toast === 'function') toast('Switched to Low graphics for smoother play'); }
      GFX.frames = GFX.slowFrames = 0;
    }
  }
  if (hiFx()) { if (!composer) buildComposer(); }
  if (hiFx() && composer) composer.render(dt);
  else outline ? outline.render(scene, camera) : renderer.render(scene, camera);
}
function setGfx(level) {
  GFX.level = level; GFX.frames = GFX.slowFrames = 0;
  try { localStorage.setItem('rr_gfx2', level); } catch (_) {}
  if (level === 'high' && composer) fxResize();
  if (level === 'low') for (const p of LPOOL) { p.t = 0; p.l.intensity = 0; }
  const b = document.getElementById('gfxBtn');
  if (b) b.textContent = '✨ Graphics: ' + (level === 'high' ? 'High' : 'Low');
}
(() => {
  const b = document.getElementById('gfxBtn');
  if (b) { b.addEventListener('click', () => setGfx(hiFx() ? 'low' : 'high')); setGfx(GFX.level); }
})();
