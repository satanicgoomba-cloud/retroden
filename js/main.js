import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import * as M from './models.js';
import { SYSTEMS, systemForFolder, systemForExt, consoleAccepts } from './systems.js';
import { EmuInstance, captureWindowTexture } from './emu.js';
import * as SP from './spotify.js';

const $ = (s) => document.querySelector(s);
const VERSION = '1.0.0';

// ============================================================ helper (local Drive bridge)
const helper = {
  base: localStorage.getItem('retroden.helper') || 'http://127.0.0.1:7777',
  ok: false, status: null,
  async get(p) { const r = await fetch(this.base + p); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); },
  async post(p, b) { const r = await fetch(this.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return r.json(); },
  file(root, path) { return `${this.base}/file?root=${root}&path=${encodeURIComponent(path)}`; },
};
const settings = Object.assign({ emuMode: 'browser', fov: 70, sens: 1 }, JSON.parse(localStorage.getItem('retroden.settings') || '{}'));
const saveSettings = () => localStorage.setItem('retroden.settings', JSON.stringify(settings));

// ============================================================ toasts / hint
function toast(msg, err, ms = 3800) {
  const d = document.createElement('div'); d.className = 'toast' + (err ? ' err' : ''); d.textContent = msg;
  $('#toasts').appendChild(d); setTimeout(() => d.remove(), ms);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ============================================================ renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
$('#app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050407);
const camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.02, 60);
camera.position.set(0, 1.62, -0.35);
scene.add(camera);
const controls = new PointerLockControls(camera, renderer.domElement);
controls.pointerSpeed = settings.sens;
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

scene.add(new THREE.HemisphereLight(0xaab6ff, 0x3a2a1a, 0.8));
const shelfLight = new THREE.PointLight(0xfff0d8, 6, 7, 1.3); shelfLight.position.set(2.4, 2.45, -0.4); scene.add(shelfLight);
const shelfLight2 = new THREE.PointLight(0xfff0d8, 3, 5, 1.3); shelfLight2.position.set(2.6, 2.4, 2.4); scene.add(shelfLight2);
const ceilLight = new THREE.PointLight(0xffe2b8, 7, 9, 1.4); ceilLight.position.set(0.5, 2.6, 0); scene.add(ceilLight);
const fixture = M.cyl(0.25, 0.3, 0.06, M.mat(0xfff4e0, { emissive: 0xffe8c0, emissiveIntensity: 1.2 }), 0.5, 2.77, 0, scene, 32);

// ============================================================ world registries
const items = [];          // interactive things
const surfaces = [];       // static meshes you can place onto
let rayTargets = [];
const rebuildTargets = () => { rayTargets = [...surfaces, ...items.filter((i) => i.group.parent && !i.held).map((i) => i.group)]; };
let dirty = false; const markDirty = () => { dirty = true; };

function addStatic(obj, placeable = true) { scene.add(obj); if (placeable) surfaces.push(obj); return obj; }
function at(obj, x, y, z, ry = 0) { obj.position.set(x, y, z); obj.rotation.y = ry; return obj; }

function registerItem(item) {
  item.group.traverse((o) => { o.userData.item = item; });
  items.push(item); scene.add(item.group); rebuildTargets();
  return item;
}
function removeItem(item) {
  const i = items.indexOf(item); if (i >= 0) items.splice(i, 1);
  item.group.removeFromParent(); rebuildTargets();
}
const itemOf = (obj) => { while (obj) { if (obj.userData.item) return obj.userData.item; obj = obj.parent; } return null; };

// ============================================================ room
let library = { systems: [] }, games = [], channels = [], customAssets = { posters: [], misc: [] };
const texLoader = new THREE.TextureLoader(); texLoader.setCrossOrigin('anonymous');
const loadTex = (url) => new Promise((res) => texLoader.load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, () => res(null)));
const loadImg = (url) => new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });

let room, turntable, nowPlayingSpot, bookcases = [];
async function buildRoom() {
  const custom = {};
  for (const f of customAssets.misc) {
    const n = f.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
    if (n === 'wallpaper' || n === 'floor') custom[n] = await loadTex(helper.file('custom', f));
  }
  room = M.makeRoom(custom);
  scene.add(room.group);
  room.group.traverse((o) => { if (o.name === 'floor') surfaces.push(o); });

  // TV wall stand (north)
  addStatic(at(M.makeLowStand(3.7, 0.5, 0.85), 0, 0, -3.07));
  addStatic(at(M.makeCouch(), 0, 0, 1.75));
  addStatic(at(M.makeTable(1.1, 0.42, 0.55, 'coffee', '#4a2e18'), 0, 0, 0.55));
  addStatic(at(M.makeTable(0.8, 0.55, 0.55, 'side', '#5b3a1e'), -3.4, 0, 0.35, Math.PI / 2));
  addStatic(at(M.makeTable(0.9, 0.6, 0.75, 'corner', '#3b2717'), -3.05, 0, 2.85, Math.PI * 0.75));
  const cred = addStatic(at(M.makeLowStand(1.6, 0.62, 0.5), 1.7, 0, 3.22, Math.PI));
  const lamp = M.makeLamp(); at(lamp, -1.4, 0, 2.6); scene.add(lamp);

  // bookcases (east wall) for your game library
  for (let i = 0; i < 4; i++) {
    const bc = M.makeBookcase(1.45, 2.2, 0.32, 6);
    at(bc.group, 3.83, 0, -2.6 + i * 1.5, -Math.PI / 2);
    addStatic(bc.group); bookcases.push(bc);
  }
  // posters
  const posterTexs = [];
  for (const p of customAssets.posters.slice(0, 7)) { const t = await loadTex(helper.file('custom', p)); if (t) posterTexs.push(t); }
  const spots = [[-1.6, 1.85, -3.49, 0], [1.6, 1.9, -3.49, 0], [-3.99, 1.7, -2.2, Math.PI / 2], [-3.99, 1.75, 1.4, Math.PI / 2], [0.6, 1.7, 3.49, Math.PI], [2.9, 1.75, 3.49, Math.PI], [0, 2.05, -3.49, 0]];
  spots.forEach(([x, y, z, r], i) => {
    const t = posterTexs[i] || M.posterTex(i);
    const ar = t.image ? t.image.width / t.image.height : 400 / 560;
    const h = 0.7, w = h * ar;
    scene.add(at(M.makePoster(t, w, h), x, y, z, r));
  });

  // turntable + speakers on the credenza
  const tt = M.makeTurntable();
  turntable = { kind: 'turntable', key: 'turntable', group: tt.group, parts: tt, record: null, needle: false, on: false, playing: false };
  at(tt.group, 1.6, 0.62, 3.2, Math.PI);
  registerItem(turntable);
  for (const x of [0.6, 2.8]) { const sp = M.makeSpeaker(); sp.scale.setScalar(2.2); addStatic(at(sp, x, 0, 3.2, Math.PI)); }
  nowPlayingSpot = { pos: new THREE.Vector3(2.12, 0.62, 3.37), rotY: Math.PI };
  const stand = M.box(0.32, 0.015, 0.06, M.mat(0x222222), 0, 0, 0); at(stand, 2.12, 0.627, 3.33, 0); scene.add(stand);
}

// ============================================================ TVs
const tvs = [];
const SOURCE_AV = 'av', SOURCE_OFF = 'off', SOURCE_CAPTURE = 'capture';

function createTV(model, key) {
  const m = M.makeTV(model);
  const tv = { kind: 'tv', key: key || `tv:${model}:${Date.now()}`, model, group: m.group, m, source: SOURCE_AV, chIdx: 0, video: null, videoTex: null, staticUntil: 0, capture: null };
  tv.light = new THREE.PointLight(0x9fb8ff, 0, 3.2, 1.8);
  tv.light.position.set(m.screen.position.x, m.screen.position.y, m.screen.position.z + 0.45);
  m.group.add(tv.light);
  tvs.push(tv);
  return registerItem(tv);
}

function tvSources(tv) {
  return [SOURCE_OFF, SOURCE_AV, ...channels.map((c, i) => 'ch:' + i), SOURCE_CAPTURE];
}
function sourceLabel(src) {
  if (src === SOURCE_OFF) return 'Off';
  if (src === SOURCE_AV) return 'AV (console)';
  if (src === SOURCE_CAPTURE) return 'Window capture';
  const c = channels[+src.slice(3)]; return c ? 'CH ' + (+src.slice(3) + 1) + ' · ' + c.name : 'No channel';
}

function setTVSource(tv, src, opts = {}) {
  if (tv.source === src && !opts.force) return;
  if (tv.capture && src !== SOURCE_CAPTURE) { tv.capture.stop(); tv.capture = null; }
  tv.source = src; tv.staticUntil = performance.now() + 350;
  if (src.startsWith('ch:')) playChannel(tv, +src.slice(3), opts.file);
  else if (tv.video) { tv.video.pause(); }
  if (src === SOURCE_CAPTURE && !tv.capture) {
    captureWindowTexture().then((c) => { tv.capture = c; c.stream.getVideoTracks()[0].onended = () => { if (tv.capture === c) { tv.capture = null; } }; })
      .catch(() => toast('Window capture cancelled', true));
  }
  markDirty();
}
function cycleChannel(tv, dir) {
  const list = tvSources(tv);
  const i = list.indexOf(tv.source);
  let n = list[(i + dir + list.length) % list.length];
  if (n === SOURCE_CAPTURE) n = list[(list.indexOf(n) + dir + list.length) % list.length];
  setTVSource(tv, n);
  toast(tv.m.name + ': ' + sourceLabel(n), false, 1600);
}

function ensureVideo(tv) {
  if (tv.video) return tv.video;
  const v = document.createElement('video');
  v.crossOrigin = 'anonymous'; v.playsInline = true; v.preload = 'auto'; v.muted = !userInteracted;
  v.addEventListener('ended', () => nextEpisode(tv, 1));
  v.addEventListener('error', () => { if (tv.source.startsWith('ch:')) setTimeout(() => nextEpisode(tv, 1), 800); });
  tv.video = v;
  tv.videoTex = new THREE.VideoTexture(v); tv.videoTex.colorSpace = THREE.SRGBColorSpace;
  return v;
}
function playChannel(tv, ci, file) {
  const ch = channels[ci]; if (!ch || !ch.files.length) return;
  const v = ensureVideo(tv);
  tv.chIdx = ci;
  tv.fileIdx = file != null ? ch.files.indexOf(file) : Math.floor(Math.random() * ch.files.length);
  if (tv.fileIdx < 0) tv.fileIdx = 0;
  loadEpisode(tv, file == null);
}
function loadEpisode(tv, randomStart) {
  const ch = channels[tv.chIdx]; const f = ch.files[tv.fileIdx];
  const v = tv.video;
  v.src = helper.file('tv', f);
  tv.nowPlaying = f.split('/').pop().replace(/\.[^.]+$/, '');
  v.onloadedmetadata = () => {
    if (randomStart && isFinite(v.duration) && v.duration > 120) v.currentTime = v.duration * (0.05 + Math.random() * 0.55);
    v.play().catch(() => {});
  };
}
function nextEpisode(tv, dir) {
  const ch = channels[tv.chIdx]; if (!ch) return;
  tv.fileIdx = (tv.fileIdx + dir + ch.files.length) % ch.files.length;
  tv.staticUntil = performance.now() + 250;
  loadEpisode(tv, false);
}

function consolesFor(tv) { return items.filter((i) => i.kind === 'console' && i.linkedTV === tv); }
function linkConsole(c) {
  let best = null, bd = 4.0;
  const p = c.group.getWorldPosition(new THREE.Vector3());
  for (const tv of tvs) { const d = tv.group.getWorldPosition(new THREE.Vector3()).distanceTo(p); if (d < bd) { bd = d; best = tv; } }
  c.linkedTV = best;
}

function updateTV(tv, now, camPos) {
  const u = tv.m.screen.material.uniforms;
  u.time.value = now / 1000;
  let mode = 0, tex = null, aspect = 4 / 3;
  if (tv.source === SOURCE_OFF) mode = 0;
  else if (now < tv.staticUntil) mode = 1;
  else if (tv.source === SOURCE_AV) {
    const c = consolesFor(tv).find((x) => x.on);
    if (c && c.native) { tex = c.native.texture; mode = 2; aspect = c.native.video.videoWidth / c.native.video.videoHeight || 4 / 3; }
    else if (c && c.emu && c.emu.texture) { tex = c.emu.texture; mode = 2; aspect = c.emu.updateAspect(); }
    else if (c) mode = 1;
    else mode = tv.m.crt && tv.model !== 'silver03' ? 1 : 3;
  } else if (tv.source === SOURCE_CAPTURE) {
    if (tv.capture) { tex = tv.capture.texture; mode = 2; aspect = tv.capture.video.videoWidth / tv.capture.video.videoHeight || 16 / 9; } else mode = 3;
  } else if (tv.video) {
    if (tv.video.readyState >= 2) { tex = tv.videoTex; mode = 2; aspect = tv.video.videoWidth / tv.video.videoHeight || 4 / 3; } else mode = 1;
  }
  u.mode.value = mode;
  if (tex) { u.map.value = tex; u.texAspect.value.set(aspect, 1); }
  tv.light.intensity = mode === 0 ? 0 : mode === 1 ? 0.35 : 0.7;
  // spatial-ish volume
  const pos = tv.group.getWorldPosition(_v1);
  const d = pos.distanceTo(camPos);
  const vol = sit && sit.tv === tv ? 1 : Math.max(0, Math.min(1, 1.15 - d / 6)) * (sit ? 0.25 : 1);
  if (tv.video && tv.source.startsWith('ch:')) { tv.video.volume = vol; tv.video.muted = !userInteracted; }
  if (tv.source === SOURCE_AV) for (const c of consolesFor(tv)) if (c.emu) c.emu.setVolume(vol);
  if (tv.source !== SOURCE_AV) for (const c of consolesFor(tv)) if (c.emu) c.emu.setVolume(0);
}

// ============================================================ consoles
let consoleSeq = 0;
function createConsole(system, key) {
  const sys = SYSTEMS[system];
  const m = M.makeConsole(sys.console);
  const pad = M.makeGamepad(m.color);
  pad.position.set(0.1, 0, m.group.children.length ? 0.22 : 0.2); pad.rotation.y = -0.3; m.group.add(pad);
  const c = { kind: 'console', key: key || `console:${system}:${++consoleSeq}:${Date.now() % 100000}`, system, group: m.group, m, cart: null, on: false, emu: null, native: null, linkedTV: null };
  return registerItem(c);
}

function insertCart(con, cart) {
  if (con.cart) ejectCart(con, false);
  con.cart = cart; cart.inConsole = con;
  const sys = SYSTEMS[cart.system];
  if (con.m.slotType === 'disc') {
    cart.group.visible = false;
    cart.discMesh = M.makeDiscInTray(cart.labelMesh.material);
    con.m.slot.add(cart.discMesh);
    scene.add(cart.group);
  } else {
    con.m.slot.add(cart.group);
    cart.group.position.set(0, -cart.dims[1] * (con.m.slotType === 'front' || con.m.slotType === 'frontcard' ? 0.25 : 0.45), 0);
    cart.group.rotation.set(0, 0, 0);
    cart.group.visible = true;
  }
  cart.held = false;
  rebuildTargets(); markDirty();
}
function ejectCart(con, toHand = true) {
  const cart = con.cart; if (!cart) return null;
  if (con.on) powerConsole(con, false);
  con.cart = null; cart.inConsole = null;
  if (cart.discMesh) { cart.discMesh.removeFromParent(); cart.discMesh = null; }
  cart.group.visible = true;
  scene.add(cart.group);
  if (toHand) hold(cart); else returnHome(cart);
  rebuildTargets(); markDirty();
  return cart;
}

async function powerConsole(con, on) {
  if (on === con.on) return;
  if (on && !con.cart) { toast('No game inserted — put a cartridge or disc in first.'); return; }
  con.on = on;
  con.m.led.material = con.m.led.material.clone();
  con.m.led.material.emissiveIntensity = on ? 3 : 0;
  if (!con.linkedTV) linkConsole(con);
  if (on) {
    const tv = con.linkedTV;
    if (tv && tv.source !== SOURCE_AV) setTVSource(tv, SOURCE_AV);
    const g = con.cart.game, sys = SYSTEMS[con.cart.system];
    if (settings.emuMode === 'native' && g.file) {
      const r = await helper.post('/api/launch', { system: con.cart.system, file: g.file }).catch((e) => ({ ok: false, error: e.message }));
      if (!r.ok) { toast(r.error || 'Could not launch RetroArch', true, 8000); con.on = false; con.m.led.material.emissiveIntensity = 0; return; }
      toast(`RetroArch started (${r.core}). Choose the RetroArch window to show it on the TV.`, false, 7000);
      try { con.native = await captureWindowTexture(); } catch { toast('No window selected. RetroArch is still running in its own window.', true); }
    } else {
      con.emu = new EmuInstance({
        core: sys.core, romUrl: g.url, name: `${con.cart.system}-${g.name}`,
        onExit: () => exitSit(),
        onStart: () => { if (sit && sit.console === con) con.emu.setActive(true); },
      });
    }
  } else {
    if (sit && sit.console === con) exitSit();
    con.emu?.destroy(); con.emu = null;
    if (con.native) { con.native.stop(); con.native = null; helper.post('/api/stop-native', {}).catch(() => {}); }
  }
}

// ============================================================ cartridges / discs
const labelCache = new Map(); // game key -> material
const genericLabel = new Map();
let labelLoads = 0, labelsLoaded = 0;
function genericLabelMat(system) {
  if (!genericLabel.has(system)) {
    const sys = SYSTEMS[system];
    const c = M.labelCanvas(sys.label, sys, null, sys.label);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    genericLabel.set(system, new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, color: 0xbbbbbb }));
  }
  return genericLabel.get(system);
}
function thumbUrl(sys, name) {
  const repo = sys.thumbs.replace(/ /g, '_');
  const safe = name.replace(/[&*/:`<>?\\|"]/g, '_');
  return `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(safe)}.png`;
}
async function loadLabel(cart) {
  if (cart.labelState) return;
  cart.labelState = 'loading'; labelLoads++;
  const k = cart.key;
  let matl = labelCache.get(k);
  if (!matl) {
    const sys = SYSTEMS[cart.system], g = cart.game;
    let img = null;
    if (g.label) img = await loadImg(helper.file('custom', g.label));
    if (!img && g.labelUrl) img = await loadImg(g.labelUrl);
    if (!img && navigator.onLine) img = await loadImg(thumbUrl(sys, g.name));
    const t = new THREE.CanvasTexture(M.labelCanvas(g.name, sys, img, sys.label));
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    matl = new THREE.MeshStandardMaterial({ map: t, roughness: 0.45 });
    labelCache.set(k, matl);
  }
  cart.labelMesh.material = matl;
  if (cart.discMesh) cart.discMesh.children[1].material = matl;
  cart.labelState = 'done'; labelLoads--; labelsLoaded++;
}
function unloadLabel(cart) {
  const m = labelCache.get(cart.key);
  if (m) { m.map.dispose(); m.dispose(); labelCache.delete(cart.key); }
  cart.labelMesh.material = genericLabelMat(cart.system); cart.labelState = null; labelsLoaded--;
}

function createCart(game, system) {
  const sys = SYSTEMS[system];
  const { group, labelMesh } = M.makeMediaObject(sys, genericLabelMat(system));
  const cart = { kind: 'cart', key: 'cart:' + (game.file || game.name), system, game, group, labelMesh, dims: group.userData.dims, home: null };
  return registerItem(cart);
}

function returnHome(cart) {
  if (cart.inConsole) return;
  cart.held = false;
  scene.add(cart.group);
  if (cart.home) { cart.group.position.copy(cart.home.pos); cart.group.rotation.set(0, cart.home.rotY, 0); }
  else { const p = camera.position.clone(); p.y = 0; cart.group.position.copy(p); }
  rebuildTargets(); markDirty();
}

function shelveLibrary() {
  // place carts on bookcases, grouped by system
  let bi = 0, si = 0, x = null;
  const bc = () => bookcases[bi];
  const order = [...games].sort((a, b) => a.system.localeCompare(b.system) || a.game.name.localeCompare(b.game.name));
  let lastSys = null, overflow = 0;
  for (const cart of order) {
    if (bi >= bookcases.length) { overflow++; cart.group.visible = false; cart.home = null; cart.offShelf = true; continue; }
    const w = cart.dims[0] * (cart.dims[0] > 0.12 ? 1 : 1) + 0.006;
    const depthW = cart.dims[2] + 0.004;
    const slotWidth = SYSTEMS[cart.system].media === 'disc' ? depthW : depthW; // spines out = compact
    const SLOT_ORDER = [3, 2, 4, 1, 5, 0];
    let slot = bc().slots[SLOT_ORDER[si]];
    if (x === null) x = slot.x0;
    if (lastSys && lastSys !== cart.system) x += 0.03;
    lastSys = cart.system;
    // carts stand facing outward, packed by thickness (like a real collection), label visible when pulled
    if (x + slotWidth > slot.x1 || cart.dims[1] > slot.height) {
      si++; x = null;
      if (si >= bc().slots.length) { bi++; si = 0; }
      if (bi >= bookcases.length) { overflow++; cart.group.visible = false; cart.offShelf = true; continue; }
      slot = bc().slots[SLOT_ORDER[si]]; x = slot.x0;
    }
    const local = new THREE.Vector3(x + slotWidth / 2, slot.y, 0.16 - 0.012 - cart.dims[0] / 2);
    const world = bc().group.localToWorld(local.clone());
    const rotY = bc().group.rotation.y - Math.PI / 2; // spine faces out
    cart.home = { pos: world, rotY };
    cart.group.position.copy(world); cart.group.rotation.set(0, rotY, 0);
    x += slotWidth;
  }
  if (overflow) toast(`${overflow} games didn't fit on the shelves. Spawn them from the Games menu (Tab).`, false, 6000);
}

// Spines: cart front label faces the side; add a spine label so you can read titles on the shelf.
function addSpine(cart) {
  const [w, h, d] = cart.dims;
  const name = cart.game.name.replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
  const c = document.createElement('canvas'); c.width = 512; c.height = 48;
  const g = c.getContext('2d');
  const sys = SYSTEMS[cart.system];
  g.fillStyle = '#' + new THREE.Color(sys.cartColor ?? 0x222222).getHexString(); g.fillRect(0, 0, 512, 48);
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, 512, 48);
  g.fillStyle = '#fff'; g.font = 'bold 30px Helvetica, Arial, sans-serif'; g.textBaseline = 'middle';
  g.fillText(name.slice(0, 30), 10, 26);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Mesh(new THREE.PlaneGeometry(h * 0.92, Math.max(0.006, d * 0.85)), new THREE.MeshBasicMaterial({ map: t, toneMapped: false, color: 0xbbbbbb }));
  sp.rotation.set(0, Math.PI / 2, Math.PI / 2);
  sp.position.set(w / 2 + 0.0008, h / 2, 0);
  sp.userData.item = cart;
  cart.group.add(sp);
}

// ============================================================ records
let recordSeq = 0;
function coverCanvas(rec, imgs) {
  const S = 640; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#111'; g.fillRect(0, 0, S, S);
  const ok = imgs.filter(Boolean);
  if (ok.length <= 1) { if (ok[0]) g.drawImage(ok[0], 0, 0, S, S); }
  else {
    const n = Math.ceil(Math.sqrt(ok.length)); const cs = S / n;
    ok.forEach((im, i) => g.drawImage(im, (i % n) * cs, Math.floor(i / n) * cs, cs, cs));
  }
  if (rec.kind === 'queue') {
    g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(0, S - 70, S, 70);
    g.fillStyle = '#ffd84a'; g.font = '900 30px "Arial Black", sans-serif'; g.fillText('MIXTAPE', 20, S - 26);
    g.fillStyle = '#fff'; g.font = '22px Helvetica'; g.textAlign = 'right'; g.fillText(rec.uris.length + ' songs' + (rec.shuffle ? ' · shuffle' : ''), S - 20, S - 28);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function recordLabelTex(rec) {
  const S = 512; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const hue = [...rec.name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 360;
  g.fillStyle = `hsl(${hue},65%,45%)`; g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 4; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 18, 0, 7); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const title = rec.kind === 'queue' ? 'MIXTAPE' : rec.name;
  let size = 46; g.font = `900 ${size}px "Arial Black", sans-serif`;
  while (g.measureText(title).width > S * 0.8 && size > 18) { size -= 2; g.font = `900 ${size}px "Arial Black", sans-serif`; }
  g.fillText(title, S / 2, S * 0.3);
  g.font = '26px Helvetica, Arial'; g.fillText((rec.kind === 'queue' ? rec.uris.length + ' songs' : rec.artist || '').slice(0, 34), S / 2, S * 0.7);
  g.font = 'bold 20px Helvetica'; g.fillStyle = 'rgba(255,255,255,.8)';
  g.fillText(rec.kind === 'single' ? '45 RPM · SIDE A' : rec.shuffle ? '33⅓ · SHUFFLE' : '33⅓ RPM', S / 2, S * 0.8);
  g.fillStyle = '#000'; g.beginPath(); g.arc(S / 2, S / 2, 14, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
async function createSleeve(rec, key) {
  rec.id = rec.id || 'rec' + Date.now() + (++recordSeq);
  const imgs = await Promise.all((rec.covers || []).slice(0, 16).map(loadImg));
  const s = { kind: 'sleeve', key: key || 'sleeve:' + rec.id, rec, hasRecord: true, group: M.makeSleeve(coverCanvas(rec, imgs)) };
  return registerItem(s);
}
function createRecord(rec) {
  const r = { kind: 'record', key: 'record:' + rec.id, rec, group: M.makeRecord(recordLabelTex(rec)) };
  return registerItem(r);
}
function takeRecordOut(sleeve) {
  if (!sleeve.hasRecord) return;
  sleeve.hasRecord = false;
  const r = createRecord(sleeve.rec);
  if (held === sleeve) {
    held = null; sleeve.held = false;
    const ttPos = turntable.group.getWorldPosition(new THREE.Vector3());
    if (ttPos.distanceTo(camera.position) < 6) placeAt(sleeve, nowPlayingSpot.pos, nowPlayingSpot.rotY);
    else placeAt(sleeve, new THREE.Vector3(camera.position.x, 0, camera.position.z), yaw());
  }
  hold(r);
  toast(`“${sleeve.rec.name}”: record out. Click the turntable to put it on.`);
  markDirty();
}
function putOnTurntable(rec) {
  if (turntable.record) return toast('There’s already a record on the turntable.');
  held = null; rec.held = false;
  turntable.parts.recordMount.add(rec.group);
  rec.group.position.set(0, 0, 0); rec.group.rotation.set(0, 0, 0);
  turntable.record = rec; rec.onTurntable = true;
  rebuildTargets(); markDirty();
}
function takeFromTurntable() {
  const r = turntable.record; if (!r) return;
  turntable.record = null; r.onTurntable = false;
  if (turntable.needle) toggleNeedle();
  scene.add(r.group); hold(r);
}
function toggleNeedle() { turntable.needle = !turntable.needle; SP.activate(); }
function toggleTurntable() { turntable.on = !turntable.on; SP.activate(); }
async function updateTurntable(dt) {
  const t = turntable, p = t.parts;
  if (t.on) p.platter.rotation.y -= dt * (t.record?.rec.kind === 'single' ? 4.71 : 3.49);
  const target = t.needle ? p.arm.userData.play : p.arm.userData.rest;
  p.arm.rotation.y += (target - p.arm.rotation.y) * Math.min(1, dt * 4);
  p.arm.userData.arm.rotation.x = t.needle && Math.abs(p.arm.rotation.y - target) < 0.02 ? 0.035 : -0.02;
  p.led.material.emissiveIntensity = t.on ? 2.5 : 0;
  const shouldPlay = !!(t.on && t.needle && t.record && Math.abs(p.arm.rotation.y - target) < 0.03);
  if (shouldPlay !== t.playing) {
    t.playing = shouldPlay;
    if (shouldPlay) {
      if (!SP.isLoggedIn()) { toast('Connect Spotify in the Records menu (Tab) to hear records.', true); return; }
      const fresh = t.lastRec !== t.record.rec.id; t.lastRec = t.record.rec.id;
      SP.playRecord(t.record.rec, fresh).catch((e) => toast('Spotify: ' + e.message, true, 6000));
    } else SP.pause();
  }
  if (t.playing) { const d = t.group.getWorldPosition(_v1).distanceTo(camera.position); SP.setVolume(Math.max(0.05, Math.min(1, 1.25 - d / 7))); }
}

// ============================================================ holding / placing
let held = null, heldRot = 0;
function hold(item) {
  if (held && held !== item) returnOrDrop(held);
  held = item; item.held = true; heldRot = 0;
  camera.add(item.group);
  const big = item.kind === 'tv' || item.kind === 'turntable';
  const dist = item.kind === 'tv' ? 1.3 : item.kind === 'console' ? 0.55 : item.kind === 'sleeve' || item.kind === 'record' ? 0.5 : 0.32;
  item.group.position.set(big ? 0 : 0.08, big ? -0.6 : -0.1, -dist);
  item.group.rotation.set(item.kind === 'record' ? 1.1 : 0.12, item.kind === 'cart' && item.dims ? 0 : 0, 0);
  rebuildTargets();
}
function placeAt(item, pos, rotY) {
  scene.add(item.group); item.held = false;
  item.group.position.copy(pos); item.group.rotation.set(0, rotY, 0);
  if (item.kind === 'console') linkConsole(item);
  if (item.kind === 'tv') items.filter((i) => i.kind === 'console').forEach(linkConsole);
  if (held === item) held = null;
  rebuildTargets(); markDirty();
}
function returnOrDrop(item) {
  held = null; item.held = false;
  if (item.kind === 'cart' && item.home) return returnHome(item);
  const p = new THREE.Vector3(camera.position.x, 0, camera.position.z);
  placeAt(item, p, yaw());
}
const yaw = () => { const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); return e.y; };

// ============================================================ interaction
const ray = new THREE.Raycaster(); ray.far = 3.6;
const _v1 = new THREE.Vector3(), _n = new THREE.Vector3();
let target = null; // { item, hit, normal }

function pick() {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const hits = ray.intersectObjects(rayTargets, true);
  for (const h of hits) {
    if (!h.object.visible || h.object.name === 'glass') continue;
    let o = h.object, vis = true; while (o) { if (!o.visible) vis = false; o = o.parent; } if (!vis) continue;
    const item = itemOf(h.object);
    if (item && item.held) continue;
    const normal = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    return { item, hit: h, normal, part: h.object.name };
  }
  return null;
}

function actionsFor(t) {
  const A = {}; // click, e, g
  const it = t?.item;
  if (held) {
    if (held.kind === 'cart' && it && (it.kind === 'console' || (it.kind === 'cart' && it.inConsole))) {
      const con = it.kind === 'console' ? it : it.inConsole;
      if (consoleAccepts(con.system, held.system)) A.click = [`Insert into ${con.m.name}`, () => { const c = held; held = null; insertCart(con, c); }];
      else A.click = [`Doesn’t fit this console (${SYSTEMS[con.system].label})`, null];
    } else if (held.kind === 'record' && it && (it === turntable || it.onTurntable)) {
      A.click = turntable.record ? ['Turntable already has a record', null] : ['Put record on turntable', () => putOnTurntable(held)];
    } else if (held.kind === 'record' && it && it.kind === 'sleeve' && it.rec.id === held.rec.id && !it.hasRecord) {
      A.click = ['Slide back into sleeve', () => { const r = held; held = null; removeItem(r); it.hasRecord = true; markDirty(); }];
    } else if (t && t.normal.y > 0.55) {
      A.click = ['Place', () => placeAt(held, t.hit.point, yaw() + heldRot)];
    }
    if (held.kind === 'sleeve' && held.hasRecord) A.e = ['Slide record out', () => takeRecordOut(held)];
    A.q = [held.kind === 'cart' && held.home ? 'Put back on shelf' : 'Drop', () => returnOrDrop(held)];
    return A;
  }
  if (!it) return A;
  if (it.kind === 'cart') {
    if (it.inConsole) { A.click = ['Eject ' + it.game.name, () => ejectCart(it.inConsole)]; A.e = [it.inConsole.on ? 'Power off' : 'Power on', () => powerConsole(it.inConsole, !it.inConsole.on)]; }
    else A.click = ['Pick up ' + it.game.name, () => { if (!it.labelState) loadLabel(it); hold(it); }];
  } else if (it.kind === 'console') {
    const name = it.m.name + (it.cart ? ' · ' + it.cart.game.name : ' · empty');
    A.e = [it.on ? 'Power off' : 'Power on', () => powerConsole(it, !it.on)];
    A.click = it.on && it.linkedTV ? ['Sit and play', () => enterSit(it.linkedTV, 'play')] : !it.on ? ['Power on', () => powerConsole(it, true)] : null;
    A.g = ['Move console', () => { if (it.on) powerConsole(it, false); hold(it); }];
    A.title = name + (it.linkedTV ? ` → ${it.linkedTV.m.name}` : ' (no TV nearby)');
  } else if (it.kind === 'tv') {
    A.title = it.m.name + ' · ' + sourceLabel(it.source) + (it.source.startsWith('ch:') && it.nowPlaying ? ' · ' + it.nowPlaying : '');
    const con = consolesFor(it).find((c) => c.on);
    if (it.source === SOURCE_AV && con) A.e = A.click = ['Sit and play ' + (con.cart?.game.name || ''), () => enterSit(it, 'play')];
    else if (it.source !== SOURCE_OFF) A.e = A.click = ['Sit and watch', () => enterSit(it, 'watch')];
    else A.e = A.click = ['Turn on', () => setTVSource(it, SOURCE_AV)];
    A.ch = true;
    A.g = ['Move TV', () => hold(it)];
  } else if (it.kind === 'turntable') {
    if (t.part === 'button') A.click = [turntable.on ? 'Stop turntable' : 'Start turntable', toggleTurntable];
    else if (isArm(t.hit.object)) A.click = [turntable.needle ? 'Lift needle' : 'Drop the needle', toggleNeedle];
    else if (turntable.record) A.click = ['Take record off', takeFromTurntable];
    A.e = [turntable.on ? 'Switch off' : 'Switch on', toggleTurntable];
    A.g = ['Move turntable', () => { hold(turntable); }];
    const tr = SP.spotifyState.track;
    A.title = 'Turntable' + (turntable.record ? ' · ' + turntable.record.rec.name : ' · empty') + (turntable.playing && tr ? ` ♪ ${tr.name}` : '');
  } else if (it.kind === 'record') {
    if (it.onTurntable) { A.click = ['Take record off', takeFromTurntable]; A.e = [turntable.on ? 'Switch off' : 'Switch on', toggleTurntable]; }
    else A.click = ['Pick up record · ' + it.rec.name, () => hold(it)];
  } else if (it.kind === 'sleeve') {
    A.click = ['Pick up “' + it.rec.name + '”', () => hold(it)];
    if (it.hasRecord) A.e = ['Slide record out', () => takeRecordOut(it)];
  }
  return A;
}
function isArm(o) { while (o) { if (o.name === 'arm') return true; o = o.parent; } return false; }

function renderHint() {
  const h = $('#hint');
  $('#crosshair').hidden = !controls.isLocked || !!sit;
  if (!controls.isLocked || sit) { if (h._last !== '') { h.innerHTML = ''; h._last = ''; } return; }
  const A = actionsFor(target);
  const parts = [];
  if (A.title) parts.push(`<div class="t">${esc(A.title)}</div>`);
  if (!A.title && target?.item?.kind === 'cart') parts.push(`<div class="t">${esc(target.item.game.name)} <span class="tag">${esc(SYSTEMS[target.item.system].label)}</span></div>`);
  if (A.click) parts.push(`<span class="k"><b>Click</b> ${esc(A.click[0])}</span>`);
  if (A.e) parts.push(`<span class="k"><b>E</b> ${esc(A.e[0])}</span>`);
  if (A.g) parts.push(`<span class="k"><b>G</b> ${esc(A.g[0])}</span>`);
  if (A.ch) parts.push(`<span class="k"><b>[ ]</b> channel</span>`);
  if (A.q) parts.push(`<span class="k"><b>Q</b> ${esc(A.q[0])}</span>`);
  if (held) parts.push(`<span class="k"><b>R</b> rotate</span>`);
  const html = parts.join(' ');
  if (h._last !== html) { h.innerHTML = html; h._last = html; }
  $('#crosshair').classList.toggle('hot', !!(A.click && A.click[1]));
}

// ============================================================ sit (play / watch)
let sit = null;
function enterSit(tv, kind) {
  const scr = tv.m.screen;
  const center = scr.getWorldPosition(new THREE.Vector3());
  const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(scr.getWorldQuaternion(new THREE.Quaternion()));
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const h = Math.max(tv.m.sh, tv.m.sw / camera.aspect);
  const dist = (h / 2) / Math.tan(fov / 2) * 1.18;
  const to = center.clone().addScaledVector(nrm, dist);
  const look = new THREE.Matrix4().lookAt(to, center, new THREE.Vector3(0, 1, 0));
  const q = new THREE.Quaternion().setFromRotationMatrix(look);
  const con = consolesFor(tv).find((c) => c.on);
  sit = { tv, kind, console: kind === 'play' ? con : null, from: camera.position.clone(), fromQ: camera.quaternion.clone(), to, toQ: q, t: 0 };
  controls.unlock();
  if (kind === 'play' && con?.emu) { con.emu.setActive(true); }
  if (kind === 'play' && con?.native) toast('Click the RetroArch window to control the game. Press Esc here to stand up.');
  const hud = $('#sit-hud'); hud.hidden = false;
  hud.textContent = kind === 'play'
    ? `Playing ${con?.cart?.game.name || ''} · keyboard or gamepad · Esc / F1 / Select+Start to stand up`
    : `Watching ${sourceLabel(tv.source)} · Space pause · ←/→ seek · N/P next/prev · [ ] channel · Esc stand up`;
}
function exitSit() {
  if (!sit) return;
  if (sit.console?.emu) sit.console.emu.setActive(false);
  sit.back = true; sit.t = 0;
  [sit.to, sit.from] = [sit.from, sit.to]; [sit.toQ, sit.fromQ] = [sit.fromQ, sit.toQ];
  $('#sit-hud').hidden = true;
  renderer.domElement.focus();
}
function updateSit(dt) {
  if (!sit) return;
  sit.t = Math.min(1, sit.t + dt * 2.2);
  const e = sit.t < 0.5 ? 2 * sit.t * sit.t : 1 - Math.pow(-2 * sit.t + 2, 2) / 2;
  camera.position.lerpVectors(sit.from, sit.to, e);
  camera.quaternion.slerpQuaternions(sit.fromQ, sit.toQ, e);
  if (sit.back && sit.t >= 1) { sit = null; showStart(false); toast('Click to look around again.', false, 2000); }
}

// ============================================================ input
const keys = {};
let userInteracted = false;
let crouch = false;
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') { if (e.code === 'Escape') e.target.blur(); return; }
  if (e.code === 'Tab') { e.preventDefault(); toggleMenu(); return; }
  if (sit) {
    if (e.code === 'Escape') { exitSit(); return; }
    if (sit.kind === 'watch') {
      const v = sit.tv.video;
      if (e.code === 'BracketRight') cycleChannel(sit.tv, 1);
      if (e.code === 'BracketLeft') cycleChannel(sit.tv, -1);
      if (v && sit.tv.source.startsWith('ch:')) {
        if (e.code === 'Space') { v.paused ? v.play() : v.pause(); e.preventDefault(); }
        if (e.code === 'ArrowRight') v.currentTime += 15;
        if (e.code === 'ArrowLeft') v.currentTime -= 15;
        if (e.code === 'KeyN') nextEpisode(sit.tv, 1);
        if (e.code === 'KeyP') nextEpisode(sit.tv, -1);
      }
    }
    return;
  }
  keys[e.code] = true;
  if (!controls.isLocked) return;
  const A = actionsFor(target);
  if (e.code === 'KeyE' && A.e?.[1]) A.e[1]();
  if (e.code === 'KeyG' && A.g?.[1]) A.g[1]();
  if (e.code === 'KeyQ' && A.q?.[1]) A.q[1]();
  if (e.code === 'KeyR' && held) heldRot += Math.PI / 4;
  if (e.code === 'KeyC') crouch = !crouch;
  if (target?.item?.kind === 'tv' && !held) {
    if (e.code === 'BracketRight') cycleChannel(target.item, 1);
    if (e.code === 'BracketLeft') cycleChannel(target.item, -1);
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('wheel', (e) => { if (held && controls.isLocked) heldRot += Math.sign(e.deltaY) * 0.2; }, { passive: true });
renderer.domElement.addEventListener('mousedown', (e) => {
  userInteracted = true;
  if (sit) { if (sit.console?.emu) sit.console.emu.setActive(true); return; }
  if (!controls.isLocked) { if ($('#menu').hidden) controls.lock(); return; }
  if (e.button !== 0) return;
  const A = actionsFor(target);
  if (A.click?.[1]) A.click[1]();
});
controls.addEventListener('unlock', () => { if (!sit && $('#menu').hidden) showStart(true); });
controls.addEventListener('lock', () => { $('#start').hidden = true; userInteracted = true; });
function showStart(v) { $('#start').hidden = !v; }
$('#enter').addEventListener('click', () => { userInteracted = true; controls.lock(); });

// ============================================================ movement
const vel = new THREE.Vector3();
function move(dt) {
  if (!controls.isLocked || sit) return;
  const speed = keys.ShiftLeft || keys.ShiftRight ? 4.2 : 2.2;
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  vel.lerp(new THREE.Vector3(r, 0, f).normalize().multiplyScalar(speed), Math.min(1, dt * 10));
  controls.moveRight(vel.x * dt); controls.moveForward(vel.z * dt);
  const p = camera.position;
  const W = room.W / 2 - 0.3, D = room.D / 2 - 0.3;
  p.x = Math.max(-W, Math.min(W, p.x)); p.z = Math.max(-D, Math.min(D, p.z));
  p.y += ((crouch ? 1.05 : 1.62) - p.y) * Math.min(1, dt * 8);
}

// ============================================================ save / load
function serialize() {
  const out = { v: 1, items: [] };
  for (const it of items) {
    if (it.held && it !== held) continue;
    const o = { key: it.key, kind: it.kind };
    const g = it.group;
    if (!it.inConsole && !it.onTurntable && g.parent === scene) { o.pos = g.position.toArray().map((n) => +n.toFixed(4)); o.rotY = +g.rotation.y.toFixed(4); }
    if (it.kind === 'tv') { o.model = it.model; o.source = it.source; }
    if (it.kind === 'console') { o.system = it.system; o.cart = it.cart?.key || null; }
    if (it.kind === 'sleeve') { o.rec = { ...it.rec, _started: undefined }; o.hasRecord = it.hasRecord; }
    if (it.kind === 'record') { o.rec = it.rec; o.onTurntable = !!it.onTurntable; }
    if (it.kind === 'cart' && !o.pos && !it.inConsole) continue;
    if (it.kind === 'cart' && it.home && o.pos && it.home.pos.distanceTo(g.position) < 0.001) continue;
    out.items.push(o);
  }
  return out;
}
async function save() {
  dirty = false;
  const s = serialize();
  localStorage.setItem('retroden.room', JSON.stringify(s));
  if (helper.ok) helper.post('/api/state', s).catch(() => {});
}
setInterval(() => { if (dirty) save(); }, 4000);
addEventListener('beforeunload', () => { if (dirty) localStorage.setItem('retroden.room', JSON.stringify(serialize())); });

async function loadState() {
  let s = null;
  if (helper.ok) s = await helper.get('/api/state').catch(() => null);
  if (!s || !s.items) s = JSON.parse(localStorage.getItem('retroden.room') || 'null');
  return s && s.items ? s : null;
}

// ============================================================ default layout
const DEFAULT_TVS = [
  ['wood83', -1.35, 0.5, -3.2, 0], ['black94', -0.2, 0.5, -3.18, 0], ['panel16', 1.15, 0.5, -3.3, 0],
  ['console58', -3.62, 0, -1.4, Math.PI / 2], ['portable74', -3.5, 0.55, 0.25, Math.PI / 2], ['silver03', -3.156, 0.6, 2.956, Math.PI * 0.75],
];
const CONSOLE_SPOTS = [[-1.35, 0.5, -2.78, 0], [-0.2, 0.5, -2.75, 0], [1.15, 0.5, -2.85, 0], [-3.32, 0, -0.85, Math.PI / 2], [-3.42, 0.55, 0.58, Math.PI / 2], [-2.859, 0.6, 2.659, Math.PI * 0.75]];

async function buildWorld() {
  const state = await loadState();
  const saved = new Map((state?.items || []).map((o) => [o.key, o]));

  DEFAULT_TVS.forEach(([model, x, y, z, r], i) => { const tv = createTV(model, `tv:${model}:default`); at(tv.group, x, y, z, r); });

  // library -> carts
  for (const s of library.systems) {
    const system = systemForFolder(s.folder, s.games[0]?.ext);
    if (!system) { toast(`Unknown system folder "${s.folder}" — rename it (e.g. NES, SNES, N64, Genesis, PS1).`, true, 7000); continue; }
    for (const g of s.games) {
      g.url = helper.file('games', g.file);
      const c = createCart(g, system);
      addSpine(c);
      games.push(c);
    }
  }
  shelveLibrary();

  // consoles: one per system you own (most games first), next to the TVs
  const counts = {};
  for (const c of games) counts[c.system] = (counts[c.system] || 0) + 1;
  const sysOrder = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (!sysOrder.length) sysOrder.push('nes', 'snes', 'genesis');
  const extraSpots = [];
  for (let i = 0; i < 10; i++) extraSpots.push([-1.6 + (i % 5) * 0.4, 0.42, 0.45 + Math.floor(i / 5) * 0.2, 0]);
  sysOrder.forEach((system, i) => {
    const spot = CONSOLE_SPOTS[i] || extraSpots[i - CONSOLE_SPOTS.length];
    if (!spot) return;
    const con = createConsole(system, `console:${system}:default`);
    at(con.group, spot[0] + (CONSOLE_SPOTS[i] ? 0 : 0), spot[1], spot[2], spot[3]);
  });

  // apply saved state
  if (state) {
    for (const o of state.items) {
      let it = items.find((x) => x.key === o.key);
      if (!it) {
        if (o.kind === 'tv') it = createTV(o.model, o.key);
        else if (o.kind === 'console') it = createConsole(o.system, o.key);
        else if (o.kind === 'sleeve') { it = await createSleeve(o.rec, o.key); it.hasRecord = o.hasRecord; }
        else if (o.kind === 'record') it = createRecord(o.rec);
        else continue;
      }
      if (o.pos) { it.group.position.fromArray(o.pos); it.group.rotation.set(0, o.rotY || 0, 0); it.group.visible = true; }
      if (it.kind === 'tv' && o.source) it._savedSource = o.source;
      if (it.kind === 'record' && o.onTurntable) putOnTurntable(it);
    }
    for (const o of state.items) if (o.kind === 'console' && o.cart) {
      const con = items.find((x) => x.key === o.key), cart = items.find((x) => x.key === o.cart);
      if (con && cart && !cart.inConsole) insertCart(con, cart);
    }
  }
  // auto-insert a game into each empty default console (EmuVR-style ready-to-play)
  for (const con of items.filter((i) => i.kind === 'console' && !i.cart && !saved.has(i.key))) {
    const cart = games.find((g) => g.system === con.system && !g.inConsole && !saved.has(g.key));
    if (cart) insertCart(con, cart);
  }
  items.filter((i) => i.kind === 'console').forEach(linkConsole);
  for (const tv of tvs) {
    const src = tv._savedSource;
    const hasConsole = consolesFor(tv).length > 0;
    if (src && (src === SOURCE_OFF || src === SOURCE_AV || (src.startsWith('ch:') && channels[+src.slice(3)]))) setTVSource(tv, src, { force: true });
    else if (!hasConsole && channels.length) setTVSource(tv, 'ch:' + (tvs.indexOf(tv) % channels.length), { force: true });
    else setTVSource(tv, SOURCE_AV, { force: true });
  }
  rebuildTargets();
}

// ============================================================ drag & drop ROMs (no helper needed)
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  for (const f of e.dataTransfer.files) {
    const ext = f.name.split('.').pop().toLowerCase();
    const system = systemForExt(ext);
    if (!system) { toast(`Don’t know which system “${f.name}” is for.`, true); continue; }
    const g = { name: f.name.replace(/\.[^.]+$/, ''), ext, url: URL.createObjectURL(f), file: null };
    const c = createCart(g, system); addSpine(c); games.push(c);
    placeAt(c, new THREE.Vector3(0 + (Math.random() - 0.5) * 0.6, 0.42, 0.55), Math.PI);
    loadLabel(c);
    toast(`${g.name} added to the coffee table (this session only).`);
  }
});

// ============================================================ menu
function toggleMenu(force) {
  const m = $('#menu');
  const open = force ?? m.hidden;
  m.hidden = !open;
  if (open) { controls.unlock(); $('#start').hidden = true; renderMenu(); setTimeout(() => $('#lib-search').focus(), 30); }
  else if (!sit) { controls.lock(); }
}
$('#menu-close').onclick = () => toggleMenu(false);
document.querySelectorAll('nav button[data-tab]').forEach((b) => b.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x.dataset.tab === b.dataset.tab));
  renderMenu();
});
const activeTab = () => document.querySelector('nav button.on')?.dataset.tab;

function renderMenu() {
  const tab = activeTab();
  if (tab === 'library') renderLibrary();
  if (tab === 'tvs') renderTVs();
  if (tab === 'records') renderRecords();
  if (tab === 'spawn') renderSpawn();
  if (tab === 'settings') renderSettings();
}

function renderLibrary() {
  const sel = $('#lib-system');
  const sysIds = [...new Set(games.map((g) => g.system))];
  if (sel.options.length !== sysIds.length + 1) sel.innerHTML = '<option value="">All systems</option>' + sysIds.map((s) => `<option value="${s}">${esc(SYSTEMS[s].label)}</option>`).join('');
  const q = $('#lib-search').value.toLowerCase(), sv = sel.value;
  const list = games.filter((g) => (!sv || g.system === sv) && g.game.name.toLowerCase().includes(q)).slice(0, 300);
  $('#lib-list').innerHTML = list.length ? list.map((g) => `<div class="item"><div class="grow"><div class="name">${esc(g.game.name)}</div><div class="meta">${esc(g.game.file || 'dropped file')}</div></div><span class="tag">${esc(SYSTEMS[g.system].label)}</span><button data-hold="${esc(g.key)}">Hold</button><button class="pri" data-play="${esc(g.key)}">Play</button></div>`).join('')
    : `<p class="meta">${helper.ok ? 'No games found. Put ROMs in your Drive folder: <b>' + esc(helper.status?.config.gamesDir) + '</b>/&lt;System&gt;/' : 'Start the helper to load your Drive library, or drag ROM files onto this window.'}</p>`;
  $('#lib-list').querySelectorAll('[data-hold]').forEach((b) => b.onclick = () => { const c = games.find((x) => x.key === b.dataset.hold); if (c.inConsole) ejectCart(c.inConsole, false); c.group.visible = true; loadLabel(c); hold(c); toggleMenu(false); });
  $('#lib-list').querySelectorAll('[data-play]').forEach((b) => b.onclick = () => quickPlay(games.find((x) => x.key === b.dataset.play)));
}
$('#lib-search').oninput = renderLibrary; $('#lib-system').onchange = renderLibrary;

function quickPlay(cart) {
  let con = items.find((i) => i.kind === 'console' && consoleAccepts(i.system, cart.system) && i.linkedTV);
  if (!con) {
    con = createConsole(cart.system);
    const p = camera.position.clone().add(new THREE.Vector3(0, 0, -0.8).applyQuaternion(camera.quaternion)); p.y = 0;
    placeAt(con, p, yaw());
  }
  if (cart.inConsole && cart.inConsole !== con) ejectCart(cart.inConsole, false);
  if (held === cart) held = null;
  cart.group.visible = true; loadLabel(cart);
  if (con.cart !== cart) { if (con.on) powerConsole(con, false); insertCart(con, cart); }
  $('#menu').hidden = true;
  const go = () => { if (con.linkedTV) enterSit(con.linkedTV, 'play'); };
  if (!con.on) powerConsole(con, true).then(go); else go();
}

function renderTVs() {
  $('#tv-list').innerHTML = tvs.map((tv, i) => {
    const opts = tvSources(tv).map((s) => `<option value="${s}" ${s === tv.source ? 'selected' : ''}>${esc(sourceLabel(s))}</option>`).join('');
    const ch = tv.source.startsWith('ch:') ? channels[+tv.source.slice(3)] : null;
    const eps = ch ? `<select data-ep="${i}">${ch.files.map((f, k) => `<option value="${esc(f)}" ${k === tv.fileIdx ? 'selected' : ''}>${esc(f.split('/').slice(1).join(' / ') || f)}</option>`).join('')}</select>` : '';
    const cons = consolesFor(tv).map((c) => `${c.m.name}${c.cart ? ' (' + c.cart.game.name + ')' : ''}${c.on ? ' · ON' : ''}`).join(', ') || 'no console nearby';
    return `<div class="tvrow"><div class="top"><b>${esc(tv.m.name)}</b><select data-src="${i}">${opts}</select><button data-watch="${i}">Sit here</button></div>${eps}<div class="meta">AV: ${esc(cons)}</div></div>`;
  }).join('') + `<p class="meta">TV channels = folders in <b>${esc(helper.status?.config.tvDir || 'Drive/RetroDen/TV')}</b>. Each folder becomes a channel that plays its videos on a loop, starting mid-show like real TV.</p>`;
  $('#tv-list').querySelectorAll('[data-src]').forEach((s) => s.onchange = () => { setTVSource(tvs[+s.dataset.src], s.value); renderTVs(); });
  $('#tv-list').querySelectorAll('[data-ep]').forEach((s) => s.onchange = () => { const tv = tvs[+s.dataset.ep]; playChannel(tv, tv.chIdx, s.value); });
  $('#tv-list').querySelectorAll('[data-watch]').forEach((b) => b.onclick = () => { const tv = tvs[+b.dataset.watch]; $('#menu').hidden = true; const con = consolesFor(tv).find((c) => c.on); enterSit(tv, tv.source === SOURCE_AV && con ? 'play' : 'watch'); });
}

function renderSpawn() {
  const tvBtns = Object.entries(M.TV_MODELS).map(([k, v]) => `<button data-tv="${k}">📺 ${esc(v.name)}</button>`).join('');
  const conBtns = Object.entries(SYSTEMS).map(([k, v]) => `<button data-con="${k}">🎮 ${esc(v.label)} <span class="meta">(${esc(M.CONSOLE_MODELS[v.console].name)})</span></button>`).join('');
  $('#spawn-list').innerHTML = `<h3>TVs</h3>${tvBtns}<h3>Consoles</h3>${conBtns}<h3>Room</h3><button id="reset-room">Reset room layout</button>`;
  $('#spawn-list').querySelectorAll('[data-tv]').forEach((b) => b.onclick = () => { const tv = createTV(b.dataset.tv); setTVSource(tv, channels.length ? 'ch:0' : SOURCE_AV, { force: true }); hold(tv); toggleMenu(false); toast('Click a floor or table to place the TV.'); });
  $('#spawn-list').querySelectorAll('[data-con]').forEach((b) => b.onclick = () => { const c = createConsole(b.dataset.con); hold(c); toggleMenu(false); toast('Place it near a TV. It connects to the closest one.'); });
  $('#reset-room').onclick = async () => { if (!confirm('Reset every object to its default position?')) return; localStorage.removeItem('retroden.room'); if (helper.ok) await helper.post('/api/state', {}); location.reload(); };
}

// --- records menu
const queue = [];
function renderRecords() {
  const logged = SP.isLoggedIn();
  $('#sp-main').hidden = !logged;
  const st = SP.spotifyState;
  $('#sp-login').innerHTML = logged
    ? `<div class="queuebar"><span>Connected${st.user ? ' as ' + esc(st.user.display_name) : ''} · ${st.ready ? 'turntable ready' : 'connecting player…'}${st.error ? ' · <b style="color:#f88">' + esc(st.error) + '</b>' : ''}</span><button id="sp-out">Disconnect</button></div>`
    : `<div class="set"><p>Connect Spotify to press records. Needs Spotify Premium and a free Spotify developer app. See <b>Settings → Spotify</b> for the 1-minute setup.</p><button class="pri" id="sp-in">Connect Spotify</button></div>`;
  $('#sp-in')?.addEventListener('click', () => SP.login().catch((e) => toast(e.message, true)));
  $('#sp-out')?.addEventListener('click', () => { SP.logout(); renderRecords(); });
  $('#sp-queue-info').textContent = queue.length ? `Queue: ${queue.length} songs · ${queue.slice(0, 3).map((t) => t.name).join(', ')}${queue.length > 3 ? '…' : ''}` : 'Queue: empty. Add songs with +Q';
}
$('#sp-go').onclick = doSearch; $('#sp-search').onkeydown = (e) => { if (e.key === 'Enter') doSearch(); };
async function doSearch() {
  const q = $('#sp-search').value.trim(); if (!q) return;
  try {
    const r = await SP.search(q);
    const row = (x) => `<div class="item"><img src="${esc(x.cover || '')}"><div class="grow"><div class="name">${esc(x.name)}</div><div class="meta">${esc(x.kind)} · ${esc(x.artist)}</div></div>${x.kind === 'track' ? `<button data-q='${esc(JSON.stringify(x))}'>+Q</button>` : ''}<button class="pri" data-press='${esc(JSON.stringify(x))}'>Press record</button></div>`;
    $('#sp-results').innerHTML = [...r.tracks, ...r.albums, ...r.playlists].map(row).join('');
    $('#sp-results').querySelectorAll('[data-q]').forEach((b) => b.onclick = () => { queue.push(JSON.parse(b.dataset.q)); renderRecords(); });
    $('#sp-results').querySelectorAll('[data-press]').forEach((b) => b.onclick = () => pressRecord(JSON.parse(b.dataset.press)));
  } catch (e) { toast(e.message, true); }
}
async function pressRecord(x) {
  const shuffle = $('#sp-shuffle').checked;
  const rec = x.kind === 'track'
    ? { kind: 'single', name: x.name, artist: x.artist, uris: [x.uri], covers: [x.cover], shuffle: false }
    : { kind: x.kind, name: x.name, artist: x.artist, contextUri: x.uri, covers: [x.cover], shuffle };
  const s = await createSleeve(rec); hold(s); toggleMenu(false);
  toast(`Pressed “${rec.name}”. Press E to slide the record out.`);
}
$('#sp-press-queue').onclick = async () => {
  if (!queue.length) return toast('Add songs to the queue first (+Q).');
  const rec = { kind: 'queue', name: 'Mixtape', artist: '', uris: queue.map((t) => t.uri), covers: queue.map((t) => t.cover), names: queue.map((t) => t.name), shuffle: $('#sp-shuffle').checked };
  queue.length = 0;
  const s = await createSleeve(rec); hold(s); toggleMenu(false);
  toast('Mixtape pressed. The cover shows every song in it. Press E to slide the record out.');
};
$('#sp-clear').onclick = () => { queue.length = 0; renderRecords(); };
SP.onSpotify(() => { updateChips(); if (!$('#menu').hidden && activeTab() === 'records') renderRecords(); });

// --- settings
function renderSettings() {
  const c = helper.status?.config || {};
  const redirect = location.origin + location.pathname;
  $('#settings').innerHTML = `<div class="set">
    <h3>Local helper</h3>
    <p>${helper.ok ? `Connected · v${esc(helper.status.version)} · Drive ${helper.status.driveDetected ? 'detected' : '<b>not detected</b> (install Google Drive for desktop)'} · RetroArch ${helper.status.retroarch ? 'found' : 'missing'}` : '<b>Not running.</b> Install it once with this command in Terminal:'}</p>
    ${helper.ok ? '' : `<code>curl -fsSL ${esc(INSTALL_URL)} | bash</code>`}
    <label>Helper address<input id="s-helper" value="${esc(helper.base)}"></label>
    <label>Games folder (one subfolder per system, same as EmuVR)<input id="s-games" value="${esc(c.gamesDir || '')}"></label>
    <label>TV folder (each subfolder is a channel)<input id="s-tv" value="${esc(c.tvDir || '')}"></label>
    <label>Custom folder (Labels/&lt;System&gt;/&lt;rom&gt;.png, Posters/, Misc/wallpaper.png, floor.png)<input id="s-custom" value="${esc(c.customDir || '')}"></label>
    <button class="pri" id="s-save">Save folders &amp; reload</button>
    <h3>Emulation</h3>
    <label>Run games with<select id="s-mode"><option value="browser">RetroArch cores in the browser (every TV live at once)</option><option value="native">Native RetroArch app (window captured onto the TV)</option></select></label>
    <p>Native mode launches /Applications/RetroArch.app with your installed cores (Online Updater → Core Downloader). Only one native game runs at a time.</p>
    <h3>Spotify</h3>
    <p>1) Open developer.spotify.com/dashboard → Create app. 2) Add Redirect URI <b>${esc(redirect)}</b>. 3) Tick “Web API” and “Web Playback SDK”. 4) Paste the Client ID here. Premium is required for playback.</p>
    <label>Spotify Client ID<input id="s-spid" value="${esc(SP.getClientId())}"></label>
    <h3>Controls</h3>
    <label>Mouse sensitivity<input id="s-sens" type="range" min="0.3" max="2.5" step="0.1" value="${settings.sens}"></label>
    <label>Field of view<input id="s-fov" type="range" min="55" max="95" step="1" value="${settings.fov}"></label>
    <p class="meta">RetroDen v${VERSION}. The web app updates itself whenever it's republished. The helper pulls updates every 30 minutes.</p>
  </div>`;
  $('#s-mode').value = settings.emuMode;
  $('#s-mode').onchange = (e) => { settings.emuMode = e.target.value; saveSettings(); updateChips(); };
  $('#s-spid').onchange = (e) => SP.setClientId(e.target.value);
  $('#s-sens').oninput = (e) => { settings.sens = +e.target.value; controls.pointerSpeed = settings.sens; saveSettings(); };
  $('#s-fov').oninput = (e) => { settings.fov = +e.target.value; camera.fov = settings.fov; camera.updateProjectionMatrix(); saveSettings(); };
  $('#s-save').onclick = async () => {
    const base = $('#s-helper').value.trim().replace(/\/$/, '');
    localStorage.setItem('retroden.helper', base); helper.base = base;
    try { await helper.post('/api/config', { gamesDir: $('#s-games').value, tvDir: $('#s-tv').value, customDir: $('#s-custom').value }); } catch {}
    location.reload();
  };
}

const REPO = 'satanicgoomba-cloud/retroden';
const INSTALL_URL = `https://raw.githubusercontent.com/${REPO}/main/helper/install.sh`;

function updateChips() {
  const h = $('#st-helper');
  h.textContent = helper.ok ? `Drive · ${games.length} games · ${channels.length} channels` : 'Helper offline';
  h.className = 'chip' + (helper.ok ? '' : ' bad');
  const s = $('#st-spotify');
  s.textContent = SP.isLoggedIn() ? (SP.spotifyState.ready ? 'Spotify ✓' : 'Spotify…') : 'Spotify off';
  s.className = 'chip' + (SP.isLoggedIn() && SP.spotifyState.ready ? '' : ' off');
  $('#st-mode').textContent = settings.emuMode === 'native' ? 'Native RetroArch' : 'Browser cores';
}

// ============================================================ loop
const clock = new THREE.Clock();
let labelTick = 0;
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const now = performance.now();
  move(dt); updateSit(dt);
  if (controls.isLocked && !sit) target = pick(); else target = null;
  if (held) {
    const base = held.kind === 'record' ? 1.1 : 0.12;
    held.group.rotation.set(base, heldRot, 0);
  }
  for (const tv of tvs) updateTV(tv, now, camera.position);
  updateTurntable(dt);
  renderHint();
  // lazy cartridge labels near the player
  if ((labelTick += dt) > 0.2) {
    labelTick = 0;
    let started = 0;
    for (const c of games) {
      if (c.labelState || labelLoads > 6 || started > 3) continue;
      const p = c.group.getWorldPosition(_v1);
      if (c.group.visible && p.distanceTo(camera.position) < 2.4) { loadLabel(c); started++; }
    }
    if (labelsLoaded > 180) {
      const far = games.filter((c) => c.labelState === 'done' && !c.held && !c.inConsole).sort((a, b) => b.group.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position) - a.group.getWorldPosition(_v1).distanceTo(camera.position));
      far.slice(0, 30).forEach(unloadLabel);
    }
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ============================================================ boot
(async function boot() {
  try { await SP.handleRedirect(); } catch (e) { toast('Spotify login failed: ' + e.message, true); }
  try {
    helper.status = await helper.get('/api/status');
    helper.ok = helper.status.app === 'retroden-helper';
  } catch { helper.ok = false; }
  if (helper.ok) {
    [library, { channels }, customAssets] = await Promise.all([
      helper.get('/api/library').catch(() => ({ systems: [] })),
      helper.get('/api/channels').catch(() => ({ channels: [] })),
      helper.get('/api/custom').catch(() => ({ posters: [], misc: [] })),
    ]);
  } else {
    const w = $('#helper-warning'); w.hidden = false;
    w.innerHTML = `<b>Local helper not running.</b> It connects your Google Drive (ROMs, TV shows, labels) and native RetroArch. Install it once with this command in Terminal:<code>curl -fsSL ${esc(INSTALL_URL)} | bash</code>Until then you can still drag ROM files onto this window.`;
  }
  await buildRoom();
  await buildWorld();
  updateChips();
  if (SP.isLoggedIn()) SP.initPlayer();
  frame();
  if (location.hash === '#debug') window.RD = { scene, camera, items, tvs, games, helper, turntable, enterSit, exitSit, powerConsole, quickPlay, controls, hold, loadLabel, createSleeve, takeRecordOut, putOnTurntable, toggleNeedle, toggleTurntable, actionsFor, pick, toggleMenu, get held() { return held; } };
})();
