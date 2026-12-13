'use strict';
// Keeps a copy of the game on the phone so the app opens instantly, even offline.
// server.py replaces __VERSION__ with a hash of the game files, so any edit
// makes phones download a complete fresh copy.
const CACHE = 'rift-__VERSION__';
const THREE_EX = 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/';
const FILES = [
  '/', '/manifest.webmanifest', '/icons/icon-180.png', '/icons/icon-192.png', '/icons/icon-512.png',
  ...['data', 'engine', 'ai', 'render3d', 'vfx', 'net', 'ui', 'feel', 'app'].map(f => `/js/${f}.js`),
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
  ...['effects/OutlineEffect', 'shaders/CopyShader', 'shaders/LuminosityHighPassShader',
    'postprocessing/EffectComposer', 'postprocessing/ShaderPass', 'postprocessing/UnrealBloomPass'].map(f => THREE_EX + f + '.js'),
];

// card pictures: nice to have, so a missing one never blocks the update
const ART = ['squire', 'slingers', 'golem', 'swarm', 'mage', 'ram', 'brute', 'wisp'].map(k => `/icons/card-${k}.jpg`);

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(u => new Request(u, { mode: 'cors', cache: 'no-cache' }))).then(() => Promise.all(ART.map(u => c.add(u).catch(() => {}))))).then(() => self.skipWaiting())
));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('rift-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const key = r.mode === 'navigate' && new URL(r.url).pathname === '/' ? '/' : r.url;   // room links open the same page
  e.respondWith(caches.open(CACHE).then(c => c.match(key)).then(hit => hit || fetch(r)));
});
