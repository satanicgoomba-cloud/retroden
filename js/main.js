import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import * as M from './models.js';
import * as HW from './hardware.js';
import { createBake } from './bake.js';
import { SYSTEMS, systemForFolder, systemForExt, consoleAccepts } from './systems.js';
import { EmuInstance, captureWindowTexture, driveEmus, tickEmus } from './emu.js';
import { StreamedGame } from './streamed.js';
import { controlsFor } from './controls.js';
import { PeerGame, createSender } from './share.js';
import { createTogether, joinedRoom, deviceName, COLORS } from './together.js';
import { createVoice } from './voice.js';
import { createGamepads } from './gamepads.js';
import * as SP from './spotify.js';
import { IA_PRESETS, resolveSources, forgetSource, liveSlot, fmtTime } from './live.js';
import { setupXR } from './xr.js';
import * as GD from './gdrive.js';
import { createShelf, spineMesh } from './shelf.js';
import * as LG from './lightgun.js';
import * as ARC from './arcade.js';
import { seats, isSeat, addSeat, seatOf, spotOn } from './seats.js';
import { makeRemote } from './remote.js';
import { layoutFor } from './layouts.js';
import { createWebTV, playDialup, DEFAULT_BOOKMARKS, HOME as WEB_HOME } from './web.js';

const $ = (s) => document.querySelector(s);
const VERSION = '1.4.0';

// ============================================================ helper (local Drive bridge)
const helper = {
  // Opened from the helper itself (Quest over Wi-Fi): it is the page's own origin
  // Opened from the helper on this Mac (http://127.0.0.1:7777): same origin too, nothing for the browser to block
  base: window.RETRODEN_HELPER || window.RETRODEN_LOCAL || localStorage.getItem('retroden.helper') || 'http://127.0.0.1:7777',
  viaWifi: !!window.RETRODEN_HELPER,
  ok: false, status: null,
  drive: false, // no Mac helper: the library comes from your Google Drive (js/gdrive.js)
  get mac() { return this.ok && !this.drive; }, // things only the Mac helper does: archive.org relay, native RetroArch, room sync
  async get(p) {
    if (this.drive) return p.startsWith('/api/state') ? null : GD.get(p);
    const r = await fetch(this.base + p); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json();
  },
  async post(p, b) {
    if (this.drive) return p.startsWith('/api/state') ? { ok: true } : { error: 'Change this on the Mac' };
    const r = await fetch(this.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return r.json();
  },
  file(root, path) { return this.drive ? GD.fileUrl(root, path) : `${this.base}/file?root=${root}&path=${encodeURIComponent(path)}`; },
};
const settings = Object.assign({ emuMode: 'browser', fov: 70, sens: 1, tvFilter: 'auto', tvAudio: 'spatial', tvRadius: 7, dustyCarts: true, vinylAudio: 'proximity', vinylRadius: 6, autoCacheRoms: true }, JSON.parse(localStorage.getItem('retroden.settings') || '{}'));
const saveSettings = () => localStorage.setItem('retroden.settings', JSON.stringify(settings));

// ============================================================ toasts / hint
let toastHook = null; // VR mirrors toasts into the headset
const problems = [];
function toast(msg, err, ms = 3800) {
  toastHook?.(msg, err);
  if (err) { problems.push({ msg: String(msg), at: Date.now() }); if (problems.length > 4) problems.shift(); } // for the Status page
  const d = document.createElement('div'); d.className = 'toast' + (err ? ' err' : ''); d.textContent = msg;
  $('#toasts').appendChild(d); setTimeout(() => d.remove(), ms);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ============================================================ renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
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
// (none of these shine by themselves: js/bake.js works out what they do to the room)
const shelfLight2 = new THREE.PointLight(0xfff0d8, 3, 5, 1.3); shelfLight2.position.set(2.6, 2.4, 2.4); scene.add(shelfLight2);
const ceilLight = new THREE.PointLight(0xffe2b8, 7, 9, 1.4); ceilLight.position.set(0.5, 2.6, 0); scene.add(ceilLight); ceilLight.userData.main = true; ceilLight.userData.rad = 0.28;
const fixture = M.cyl(0.25, 0.3, 0.06, M.mat(0xfff4e0, { emissive: 0xffe8c0, emissiveIntensity: 1.2 }), 0.5, 2.77, 0, scene, 32);

fixture.userData.noBake = true;

// ============================================================ world registries
const items = [];          // interactive things
const surfaces = [];       // static meshes you can place onto
let rayTargets = [];
const shelf = createShelf(scene); // the shelved library, drawn in batches (js/shelf.js)
const rebuildTargets = () => { rayTargets = [...surfaces, ...seats.map((s) => s.obj).filter((o) => !surfaces.includes(o)), ...items.filter((i) => i.group.parent && !i.held && !shelf.isParked(i)).map((i) => i.group)]; };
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

let room, turntable, nowPlayingSpot, bookcases = [], sky = 'night'; // sky: the time of day in the window
// Room styles come from packages ("rooms"); settings.roomStyle is '<package id>:<room key>', '' = Classic.
const HIDEABLE = ['couch', 'lamp', 'rug', 'posters', 'coffeeTable'];
let hiddenTops = [];
let L = layoutFor(null); // this room's floor plan (js/layouts.js)
const rad = THREE.MathUtils.degToRad;
const bootRoom = joinedRoom(); // as a guest: the other player's room. Fixed for as long as this page shows it.
const activeRoomStyle = () => { const id = bootRoom ?? settings.roomStyle; return (id && HW.PKG.rooms.find((r) => r.id === id)) || null; };
async function buildRoom() {
  const custom = {};
  for (const f of customAssets.misc) {
    const n = f.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
    if (n === 'wallpaper' || n === 'floor') custom[n] = await loadTex(helper.file('custom', f));
  }
  const style = activeRoomStyle();
  const hide = new Set((style?.hide || []).filter((k) => HIDEABLE.includes(k)));
  L = layoutFor(style);
  let rs = null;
  if (style) {
    rs = { ...style, hide: [...hide], window: L.window };
    await Promise.all(['floor', 'wall', 'wainscot', 'ceiling', 'baseboard', 'rug'].map(async (k) => {
      const o = style[k]; if (!o?._url) return;
      const map = await loadTex(o._url);
      if (!map) toast(`Room style: couldn't load ${o.texture}`, true, 6000);
      rs[k] = { ...o, map };
    }));
  }
  room = M.makeRoom(custom, rs);
  sky = settings.realSky === false ? 'night' : M.skyPhase(); M.setSky(room, sky);
  scene.add(room.group);
  room.group.traverse((o) => { if (o.name === 'floor') surfaces.push(o); });

  for (const [x, z, r, w, h, d] of L.stands) addStatic(at(M.makeLowStand(w, h, d), x, 0, z, rad(r)));
  // where hidden furniture would have been: things saved on top of it get put down on whatever is there now
  hiddenTops = [hide.has('couch') && [-1.15, 1.15, 1.25, 2.25], hide.has('coffeeTable') && [-0.6, 0.6, 0.22, 0.88]].filter(Boolean);
  if (L !== layoutFor(null)) hiddenTops = []; // (only the classic plan has them there)
  if (L.couch && !hide.has('couch')) addSeat(addStatic(at(M.makeCouch(), L.couch[0], 0, L.couch[1], rad(L.couch[2]))), 'Couch', rad(L.couch[2] + 180));
  if (L.coffee && !hide.has('coffeeTable')) addStatic(at(M.makeTable(1.1, 0.42, 0.55, 'coffee', '#4a2e18'), L.coffee[0], 0, L.coffee[1], rad(L.coffee[2])));
  for (const [x, z, r, w, h, d, c] of L.tables) addStatic(at(M.makeTable(w, h, d, 'table' + c, c), x, 0, z, rad(r)));
  if (L.lamp && !hide.has('lamp')) { const lamp = M.makeLamp(); at(lamp, L.lamp[0], 0, L.lamp[1]); scene.add(lamp); }

  // bookcases for your game library
  for (const [x, z, r] of L.shelves) {
    const bc = M.makeBookcase(1.45, 2.2, 0.32, 6);
    at(bc.group, x, 0, z, rad(r));
    addStatic(bc.group); bookcases.push(bc);
  }
  shelfLight.position.set(L.shelfLights[0][0], 2.45, L.shelfLights[0][1]); shelfLight2.position.set(L.shelfLights[1][0], 2.4, L.shelfLights[1][1]);
  camera.position.set(L.spawn[0], 1.62, L.spawn[1]); camera.rotation.set(0, rad(L.spawn[2] - 180), 0, 'YXZ');
  // posters
  const posterTexs = [];
  for (const p of hide.has('posters') ? [] : customAssets.posters.slice(0, 7)) { const t = await loadTex(helper.file('custom', p)); if (t) posterTexs.push(t); }
  const spots = L.posters;
  // only your own posters (Custom/Posters); no built-in ones
  posterTexs.slice(0, spots.length).forEach((t, i) => {
    const [x, y, z, r] = spots[i];
    const ar = t.image ? t.image.width / t.image.height : 400 / 560;
    const h = 0.7, w = h * ar;
    scene.add(at(M.makePoster(t, w, h), x, y, z, rad(r)));
  });

  // turntable + speakers on the credenza (positions are relative to the credenza, which faces into the room)
  const cred = new THREE.Object3D(); at(cred, L.turntable[0], 0, L.turntable[1], rad(L.turntable[2])); cred.updateMatrixWorld(true);
  const onCred = (x, y, z) => cred.localToWorld(new THREE.Vector3(x, y, z)), credR = cred.rotation.y;
  const put = (o, x, y, z) => { o.position.copy(onCred(x, y, z)); o.rotation.y = credR; return o; };
  addStatic(put(M.makeLowStand(1.6, 0.62, 0.5), 0, 0, 0));
  const tt = M.makeTurntable();
  turntable = { kind: 'turntable', key: 'turntable', group: tt.group, parts: tt, record: null, needle: false, on: false, playing: false };
  put(tt.group, 0.1, 0.62, 0.02);
  registerItem(turntable);
  for (const x of [-1.1, 1.1]) { const sp = M.makeSpeaker(); sp.scale.setScalar(2.2); addStatic(put(sp, x, 0, 0.02)); }
  nowPlayingSpot = { pos: onCred(-0.42, 0.62, -0.15), rotY: credR };
  scene.add(put(M.box(0.32, 0.015, 0.06, M.mat(0x222222), 0, 0, 0), -0.42, 0.627, -0.11));
  if (style) await buildRoomStyle(style);
  if (inRange()) LG.buildRange(scene, (g) => { addStatic(g); });
}
// Package room style extras: decor models, posters and the fill-light tint.
async function buildRoomStyle(style) {
  const deg = THREE.MathUtils.degToRad;
  await HW.preloadDecor(style);
  for (const err of HW.PKG.errors.filter((e) => e.startsWith('rooms: '))) toast('Room style: ' + err.slice(7), true, 6000);
  const name = (p) => String(p || '').split('/').pop().replace(/\.[^.]+$/, '');
  for (const d0 of style.decor || []) {
    const move = L.decor?.[name(d0.model)]; if (move === false) continue; // this floor plan leaves it out or stands it elsewhere
    const d = move ? { ...d0, position: move.slice(0, 3), rotation: move[3] } : d0;
    const g = HW.instanceDecor(d); if (!g) continue;
    const root = g.children[0];
    const s0 = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
    const k = d.height ? d.height / s0.y : d.width ? d.width / s0.x : d.length ? d.length / Math.max(s0.x, s0.z) : null;
    if (k && isFinite(k)) root.scale.multiplyScalar(k);
    else if (Array.isArray(d.scale)) root.scale.multiply(new THREE.Vector3().fromArray(d.scale));
    else if (d.scale) root.scale.multiplyScalar(d.scale);
    const bb = new THREE.Box3().setFromObject(g), c = bb.getCenter(new THREE.Vector3());
    root.position.x -= c.x; root.position.z -= c.z; root.position.y -= bb.min.y; // bottom centre at the origin
    const [x = 0, y = 0, z = 0] = d.position || [];
    at(g, x, y, z, deg(+d.rotation || 0));
    if (d.light) { g.userData.noBake = true; // (it would stand in its own light)
      const L = d.light, l = new THREE.PointLight(L.color || 0xffffff, L.intensity ?? 1, L.distance ?? 3, L.decay ?? 1.6);
      l.position.set(0, L.y ?? (bb.max.y - bb.min.y) * 0.6, 0); g.add(l);
    }
    if (d.surface) addStatic(g); else scene.add(g);
    if (isSeat(name(d0.model))) addSeat(g, name(d0.model).replace(/^\d+s-/, '').replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), deg(+d.rotation || 0)); // models face +z
  }
  for (const p0 of style.posters || []) {
    const move = L.decorPosters?.[name(p0.image)], p = move ? { ...p0, position: move.slice(0, 3), rotation: move[3] } : p0;
    const t = await loadTex(p._url); if (!t) { toast(`Room style: couldn't load ${p.image}`, true, 6000); continue; }
    const h = p.height || 0.7, w = p.width || h * (t.image ? t.image.width / t.image.height : 400 / 560);
    const [x = 0, y = 1.6, z = 0] = p.position || [];
    scene.add(at(M.makePoster(t, w, h), x, y, z, deg(+p.rotation || 0)));
  }
  if (style.light) scene.traverse((o) => { if (o.isAmbientLight || o.isHemisphereLight) { if (style.light.color) o.color.set(style.light.color); o.intensity *= style.light.intensity ?? 1; } });
}

// ============================================================ TVs, Live TV, on-demand shows
const tvs = [];
const SOURCE_AV = 'av:0', SOURCE_OFF = 'off', SOURCE_CAPTURE = 'capture', SOURCE_WEB = 'web';
const isAV = (s) => s === 'av' || (s || '').startsWith('av:');
const avIdx = (s) => ((s || '').startsWith('av:') ? +s.slice(3) : 0);
let shows = [];      // { name, kind: 'drive'|'ia', items: [{ title, url, duration, source }] }
let lastTV = null;   // the TV you last looked at (menu "Watch" buttons tune this one)
const progress = JSON.parse(localStorage.getItem('retroden.progress') || '{}');
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
const baseName = (p) => p.split('/').pop().replace(/\.[^.]+$/, '');
const extOf = (p) => (p.split('?')[0].split('.').pop() || '').toLowerCase();
const NEEDS_TRANSCODE = new Set(['mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', '3gp']);

function itemUrl(item, startAt = 0) {
  if (item.source === 'ia') return helper.mac ? `${helper.base}/proxy?url=${encodeURIComponent(item.url)}` : item.url;
  if (NEEDS_TRANSCODE.has(item.ext) && startAt > 1) return item.url + '&t=' + Math.floor(startAt);
  return item.url;
}

function createTV(model, key) {
  const builtin = M.TV_MODELS[model]?.name || model;
  const m = HW.makePackageTV(model, builtin) || M.makeTV(model);
  if (!m.custom) m.name = HW.nameFor('tvs', model, m.name);
  m.group.updateMatrixWorld(true);
  const tv = { kind: 'tv', jacks: null, inputs: null, key: key || `tv:${model}:${Date.now()}`, model, group: m.group, m, source: SOURCE_AV, filter: 'default', video: null, videoTex: null, staticUntil: 0, capture: null, osd: M.makeOSD(), osdUntil: 0 };
  m.screen.material.uniforms.osdMap.value = tv.osd.texture;
  applyTVFilter(tv);
  tv.jacks = HW.addJacks(tv, model); tv.inputs = tv.jacks.map(() => null);
  tv.scale = 1; { const b = new THREE.Box3().setFromObject(m.group); tv.baseSize = b.getSize(new THREE.Vector3()); tv.baseMax = b.max.clone(); }
  tvs.push(tv);
  return registerItem(tv);
}
// Any TV can be made bigger or smaller (in VR: hold it and push the right stick up/down), up to what fits in the room.
const TV_MIN = 0.4, TV_MAX = 6;
function tvMaxScale(tv, floorY = 0) {
  const r = room, b = tv.baseSize;
  return Math.max(TV_MIN, Math.min(TV_MAX, (r.H - 0.08 - floorY) / b.y, (Math.min(r.W, r.D) - 0.3) / b.x)); // the 8 cm leaves room for a modem on top
}
function setTVScale(tv, s, floorY = 0) {
  s = Math.max(TV_MIN, Math.min(tvMaxScale(tv, floorY), +s || 1));
  tv.scale = s; tv.group.scale.setScalar(s);
  for (const c of tv.group.children) if (c.userData.item?.kind === 'modem') c.scale.setScalar(1 / s); // what rides on it keeps its own size
  tv.inputs.forEach((con) => con?.plugItem?.group.scale.setScalar(1 / s));
  tv.group.updateMatrixWorld(true);
  return s;
}
function filterFor(tv) {
  const f = tv.filter && tv.filter !== 'default' ? tv.filter : settings.tvFilter;
  return f === 'auto' ? M.AUTO_FILTER[tv.model] : f;
}
function applyTVFilter(tv) { M.applyFilter(tv.m.screen, filterFor(tv)); }

const chNum = (i) => String(i + 2).padStart(2, '0'); // channels start at 02, like old sets
function tvSources(tv) { return [SOURCE_OFF, ...(tv?.inputs || [null]).map((_, i) => 'av:' + i), ...(tv?.web ? [SOURCE_WEB] : []), ...channels.map((c, i) => 'ch:' + i)]; }
function sourceLabel(src) {
  if (src === SOURCE_OFF) return 'Off';
  if (isAV(src)) return `AV ${avIdx(src) + 1}`;
  if (src === SOURCE_CAPTURE) return 'Window capture';
  if (src === SOURCE_WEB) return 'Internet';
  if (src.startsWith('show:')) { const s = shows[+src.slice(5)]; return s ? 'On demand · ' + s.name : 'Show'; }
  const i = +src.slice(3), c = channels[i];
  return c ? `CH ${chNum(i)} · ${c.name}` : 'No channel';
}
function showOSD(tv, big, small) { tv.osd.draw(big, small); tv.osdUntil = performance.now() + 3200; }

function setTVSource(tv, src, opts = {}) {
  if (tv.source === src && !opts.force) return;
  if (tv.capture && src !== SOURCE_CAPTURE) { tv.capture.stop(); tv.capture = null; }
  saveShowProgress(tv);
  if (src !== SOURCE_OFF && src !== SOURCE_WEB && src !== SOURCE_CAPTURE) tv.resume = src; // what it comes back on with
  tv.source = src; tv.staticUntil = performance.now() + 350; tv.waiting = false;
  if (src.startsWith('ch:')) { tuneLive(tv); const c = channels[+src.slice(3)]; showOSD(tv, 'CH ' + chNum(+src.slice(3)), c?.name); }
  else if (src.startsWith('show:')) playShow(tv, +src.slice(5), opts.episode);
  else {
    if (tv.video) { tv.video.pause(); tv.video.removeAttribute('src'); tv.video.load(); }
    if (isAV(src)) { const c = tv.inputs?.[avIdx(src)]; showOSD(tv, 'AV' + (avIdx(src) + 1), c ? c.m.name : 'nothing plugged in'); }
    if (src === SOURCE_WEB) showOSD(tv, 'ONLINE', tv.web?.title || 'Connected at 56k');
  }
  if (src === SOURCE_CAPTURE && !tv.capture) {
    captureWindowTexture().then((c) => { tv.capture = c; c.stream.getVideoTracks()[0].onended = () => { if (tv.capture === c) tv.capture = null; }; })
      .catch(() => toast('Window capture cancelled', true));
  }
  markDirty();
}
function cycleChannel(tv, dir, skipOff = false) {
  const list = tvSources(tv).filter((s) => !skipOff || s !== SOURCE_OFF);
  let i = list.indexOf(tv.source === 'av' ? 'av:0' : tv.source); if (i < 0) i = skipOff ? 0 : 1;
  setTVSource(tv, list[(i + dir + list.length) % list.length]);
}

function ensureVideo(tv) {
  if (tv.video) return tv.video;
  const v = document.createElement('video');
  v.crossOrigin = 'anonymous'; v.playsInline = true; v.preload = 'auto';
  v.addEventListener('ended', () => onVideoEnded(tv, false));
  v.addEventListener('error', () => { const it = tv.currentItem; if (v.getAttribute('src')) setTimeout(() => { if (tv.currentItem === it) onVideoEnded(tv, true); }, 1200); });
  tv.video = v;
  tv.videoTex = new THREE.VideoTexture(v); tv.videoTex.colorSpace = THREE.SRGBColorSpace;
  return v;
}
function connectAudio(tv) {
  if (tv.audio || !tv.video || !userInteracted) return;
  try {
    const ctx = ensureAudio();
    const src = ctx.createMediaElementSource(tv.video);
    const gain = ctx.createGain(), pan = ctx.createStereoPanner();
    src.connect(gain).connect(pan).connect(ctx.destination);
    tv.audio = { gain, pan };
  } catch (e) { tv.audio = null; }
}
function setVideo(tv, item, startAt) {
  const v = ensureVideo(tv);
  const url = itemUrl(item, startAt);
  const seek = url.includes('&t=') ? 0 : startAt;
  tv.currentItem = item; tv.nowPlaying = item.title;
  v.src = url;
  v.onloadedmetadata = () => {
    if (seek > 1 && isFinite(v.duration) && seek >= v.duration - 1 && tv.source.startsWith('ch:') && item.duration !== v.duration) { // real length is shorter than the slot we guessed
      item.duration = v.duration; if (v.duration <= 5) item.bad = true;
      return tuneLive(tv);
    }
    if (seek > 1 && isFinite(v.duration)) v.currentTime = Math.min(seek, Math.max(0, v.duration - 3));
    v.play().catch(() => {});
  };
}

// ---- live channels: position comes from the clock, so no server has to keep "broadcasting"
function tuneLive(tv) {
  const ci = +tv.source.slice(3), ch = channels[ci];
  if (!ch) return;
  const ok = ch.items.filter((i) => !i.bad);
  if (ch.kind === 'ia' && !helper.mac) { tv.waiting = true; return; }
  if (!ok.length) {
    tv.waiting = true;
    if (tv.video) tv.video.pause();
    if (ch.kind === 'ia' && !ch.loading) loadIAChannel(ch);
    return;
  }
  tv.waiting = false;
  const slot = liveSlot({ name: ch.name, items: ok });
  setVideo(tv, slot.item, slot.offset);
}
function onVideoEnded(tv, error) {
  if (error && tv.currentItem) tv.currentItem.bad = true;
  if (tv.source.startsWith('ch:')) tuneLive(tv);
  else if (tv.source.startsWith('show:')) nextEpisode(tv, 1, !error);
}

// ---- on-demand shows (Drive Shows folder + Internet Archive)
async function playShow(tv, si, ep) {
  const sh = shows[si]; if (!sh) return;
  if (!sh.items.length && sh.kind === 'ia') {
    tv.waiting = true; showOSD(tv, '…', 'Loading ' + sh.name);
    if (tv.video) tv.video.pause();
    sh.items = await resolveSources(sh.sources, { perSearch: 60 });
    if (tv.source !== 'show:' + si || shows[si] !== sh) return;
    tv.waiting = false;
  }
  if (!sh.items.length) return;
  if (ep == null) ep = Math.max(0, sh.items.findIndex((i) => i.url === progress['show:' + sh.name]));
  tv.epIdx = Math.min(ep, sh.items.length - 1);
  const item = sh.items[tv.epIdx];
  setVideo(tv, item, progress[item.url] || 0);
  showOSD(tv, '▶', `${sh.name} · ${item.title}`);
}
function nextEpisode(tv, dir, finished) {
  if (!tv.source.startsWith('show:')) return;
  const si = +tv.source.slice(5), sh = shows[si];
  if (!sh?.items.length) return;
  if (finished && tv.currentItem) delete progress[tv.currentItem.url];
  let ep = (tv.epIdx ?? 0) + dir;
  if (ep < 0 || ep >= sh.items.length) ep = (ep + sh.items.length) % sh.items.length;
  if (tv.currentItem) progress[tv.currentItem.url] = finished ? 0 : progress[tv.currentItem.url];
  playShow(tv, si, ep);
}
function saveShowProgress(tv) {
  if (!tv.source?.startsWith('show:') || !tv.video || !tv.currentItem) return;
  const sh = shows[+tv.source.slice(5)];
  progress[tv.currentItem.url] = tv.video.currentTime > 30 && tv.video.currentTime < (tv.video.duration || 1e9) - 60 ? tv.video.currentTime : 0;
  if (sh) progress['show:' + sh.name] = tv.currentItem.url;
  localStorage.setItem('retroden.progress', JSON.stringify(progress));
}
setInterval(() => tvs.forEach(saveShowProgress), 10000);

// ---- channel list
async function loadIAChannel(ch) {
  ch.loading = true;
  try { ch.items = await resolveSources(ch.sources); } catch { ch.items = []; }
  ch.loading = false;
  const ci = channels.indexOf(ch);
  for (const tv of tvs) if (tv.source === 'ch:' + ci && tv.waiting) tuneLive(tv);
  if (!$('#menu').hidden && activeTab() === 'live') renderLive();
}
function buildChannels(driveChannels, driveShows) {
  channels = [];
  for (const c of driveChannels) {
    if (c.files) channels.push({ name: c.name, kind: 'drive', items: c.files.map((f) => { const p = typeof f === 'string' ? f : f.path; return { title: baseName(p), url: helper.file('tv', p), duration: f.duration || null, ext: extOf(p), source: 'drive' }; }) });
    else if (c.sources) channels.push({ name: c.name, kind: 'ia', sources: c.sources, items: [], fromDrive: true });
  }
  if (!Array.isArray(settings.iaChannels)) { settings.iaChannels = IA_PRESETS.map((p) => ({ ...p })); saveSettings(); }
  for (const c of settings.iaChannels) channels.push({ name: c.name, kind: 'ia', sources: c.sources, items: [], custom: true });
  shows = driveShows.map((s) => ({ name: s.name, kind: 'drive', items: s.episodes.map((p) => ({ title: baseName(p), url: helper.file('shows', p), ext: extOf(p), source: 'drive' })) }));
  for (const s of settings.iaShows || []) shows.push({ name: s.name, kind: 'ia', sources: s.sources, items: [], custom: true });
}
async function loadAllIA() { for (const ch of channels) if (ch.kind === 'ia' && !ch.items.length && !ch.loading) await loadIAChannel(ch); }

// ---- AV inputs, cables and controllers (EmuVR-style: everything is physical)
function consolesFor(tv) { return (tv.inputs || []).filter(Boolean); }
function activeConsole(tv) { return isAV(tv.source) ? tv.inputs?.[avIdx(tv.source)] || null : null; }
function onConsole(tv) { const c = activeConsole(tv); return c && c.on ? c : null; }
const _down = new THREE.Raycaster(); _down.far = 3;
function groundAt(p) { // top of whatever surface is under p (furniture or floor)
  _down.set(new THREE.Vector3(p.x, p.y + 0.6, p.z), new THREE.Vector3(0, -1, 0));
  const h = _down.intersectObjects(surfaces, true)[0];
  return h ? h.point.y : 0;
}
function plugIn(con, tv, input) {
  if (!con.plugItem) return false;
  if (con.plug) unplug(con, true);
  if (input == null || input < 0) input = tv.inputs.findIndex((x) => !x);
  if (input < 0) input = 0;
  if (tv.inputs[input]) unplug(tv.inputs[input]);
  tv.inputs[input] = con; con.plug = { tv, input }; con.linkedTV = tv;
  const p = con.plugItem.group;
  tv.jacks[input].add(p); p.position.set(0.02, 0, 0); p.rotation.set(0, Math.PI / 2, 0); p.scale.setScalar(1 / (tv.scale || 1));
  con.plugItem.held = false; if (held === con.plugItem) held = null;
  if (con.on && !sit) setTVSource(tv, 'av:' + input);
  rebuildTargets(); markDirty();
  return true;
}
function unplug(con, keepPlug) {
  if (!con.plug) return;
  const { tv, input } = con.plug;
  if (tv.inputs[input] === con) tv.inputs[input] = null;
  con.plug = null; con.linkedTV = null; con.plugItem.group.scale.setScalar(1);
  if (!keepPlug) dropPlug(con);
  markDirty();
}
function dropPlug(con) { // lay the plug down behind its console
  const p = con.plugItem.group; scene.add(p); con.plugItem.held = false;
  const w = con.group.localToWorld(new THREE.Vector3(con.m.size[0] * 0.25, 0, -con.m.size[2] / 2 - 0.07));
  w.y = groundAt(w) + 0.007;
  p.position.copy(w); p.rotation.set(0, con.group.rotation.y, 0);
}
function freeTVNear(con, maxDist) {
  const p = con.group.getWorldPosition(new THREE.Vector3());
  return tvs.map((tv) => ({ tv, d: tv.group.getWorldPosition(new THREE.Vector3()).distanceTo(p) }))
    .filter((x) => x.d < maxDist && x.tv.inputs.some((i) => !i)).sort((a, b) => a.d - b.d)[0]?.tv || null;
}
function autoPlug(con, maxDist = 3) {
  if (!con.plugItem || con.plug || con.plugItem.held) return;
  const tv = freeTVNear(con, maxDist);
  if (tv) plugIn(con, tv);
}
function plugAnywhere(con, replace) { // the room's main TV first; replace: take over the input of a console that's switched off
  if (!con.plugItem || con.plug || con.plugItem.held) return;
  const p = con.group.getWorldPosition(new THREE.Vector3()), near = tvs.filter((tv) => !tv.held && tv.group.getWorldPosition(_v1).distanceTo(p) < 5.5);
  const free = near.find((tv) => tv.inputs.some((i) => !i)); if (free) return plugIn(con, free);
  if (replace) for (const tv of near) for (let i = tv.inputs.length - 1; i >= 0; i--) if (!tv.inputs[i].on) return plugIn(con, tv, i);
}
function homePads(con, force) { // controllers rest in front of their console
  const [w, , d] = con.m.size, n = con.pads.length;
  con.pads.forEach((pad, i) => {
    if (pad.held) return;
    const cp = con.group.getWorldPosition(new THREE.Vector3());
    if (!force && pad.placed && pad.group.position.distanceTo(cp) < 1.6) return;
    scene.add(pad.group);
    // beside the console (left, right, then in front), on whatever it's sitting on
    // ports run left to right, so the first half go left (port 1 outermost) and the rest right: cords never cross
    const half = Math.ceil(n / 2), side = i < half ? -1 : 1, row = side < 0 ? half - 1 - i : i - half;
    if (!pad.width) { const s = new THREE.Box3().setFromObject(pad.group).getSize(_v1); pad.width = Math.max(0.08, Math.min(0.25, Math.max(s.x, s.z))); }
    const lp = new THREE.Vector3(side * (w / 2 + 0.03 + pad.width * (row + 0.5) + row * 0.03), 0.3, d * 0.1);
    const wp = con.group.localToWorld(lp);
    const top = groundAt(wp), conY = con.group.getWorldPosition(_v1).y;
    if (Math.abs(top - conY) > 0.05) { lp.set(side * (0.03 + pad.width * (row + 0.5) + row * 0.03), 0.3, d / 2 + 0.1); con.group.localToWorld(wp.copy(lp)); }
    wp.y = groundAt(wp);
    pad.group.position.copy(wp); pad.group.rotation.set(0, con.group.rotation.y + side * 0.2, 0);
    pad.placed = true; pad.homeAt = wp.clone();
  });
}
// The console whose game is getting keyboard/gamepad input while you stand in the room:
// you're holding its controller, or holding the handheld itself.
function playingWith() {
  if (!held || sit) return null;
  const con = held.kind === 'pad' ? held.console : held.kind === 'console' && held.m.kind === 'handheld' ? held : null;
  return con && con.on && con.emu ? con : null;
}
const PAD_KEYS = { ArrowUp: 4, ArrowDown: 5, ArrowLeft: 6, ArrowRight: 7, KeyX: 8, KeyZ: 0, KeyS: 9, KeyA: 1, KeyQ: 10, KeyW: 11, Enter: 3, ShiftRight: 2, Backspace: 2 };
const STICK_KEYS = { ArrowRight: 16, ArrowLeft: 17, ArrowDown: 18, ArrowUp: 19 };
const padDown = new Map(); // code -> [emu, index]
function padKey(con, code) { return con.system === 'n64' && code in STICK_KEYS ? [STICK_KEYS[code], 0x7fff] : code in PAD_KEYS ? [PAD_KEYS[code], 1] : null; }
function releasePadKeys() { for (const [, [emu, idx]] of padDown) emu.input(idx, 0); padDown.clear(); }
let ctlEmu = null;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _lidQ = new THREE.Quaternion();
function updateHardware(now) {
  const pw = playingWith();
  const want = pw?.emu || null;
  if (want !== ctlEmu) { if (ctlEmu && !(sit && sit.console?.emu === ctlEmu)) ctlEmu.setGamepad(false); releasePadKeys(); ctlEmu = want; if (want) { want.setGamepad(true); want.resumeAudio(); } }
  for (const con of items) {
    if (con.kind !== 'console') continue;
    const lid = con.m.lid;
    if (lid && lid.t !== lid.target) {
      lid.t = lid.target > lid.t ? Math.min(lid.target, lid.t + 0.06) : Math.max(lid.target, lid.t - 0.05);
      const e = lid.t * lid.t * (3 - 2 * lid.t);
      lid.node.quaternion.copy(lid.rest).multiply(_lidQ.setFromAxisAngle(lid.axis, lid.angle * e));
    }
    if (con.m.screen) updateSelfScreen(con, now);
    else if (con.emu && !tvs.some((tv) => tv.inputs?.includes(con))) emuSelfVolume(con); // unplugged: heard from the console itself
    if (con.cable) {
      con.m.avOut.getWorldPosition(_a);
      con.plugItem.group.localToWorld(_b.set(0, 0, 0.02));
      con.cable.update(_a, _b);
      if (con.plug && !held && _a.distanceTo(_b) > 6) { unplug(con); toast(`${con.m.name}'s AV cable came out — it's too far from the TV.`); }
    }
    for (const pad of con.pads) if (pad.cord) { con.m.padPorts[pad.index].getWorldPosition(_a); pad.group.localToWorld(_b.copy(pad.cordAt)); pad.cord.update(_a, _b, Math.min(con.group.position.y, pad.group.getWorldPosition(_v1).y)); }
  }
}
function updateSelfScreen(con, now) {
  const u = con.m.screen.material.uniforms;
  if (!u) return;
  u.time.value = now / 1000;
  let mode = 0, tex = null, aspect = 4 / 3;
  if (con.on) {
    if (con.glitch) { tex = con.glitch; mode = 2; aspect = 8 / 7; }
    else if (con.native) { tex = con.native.texture; mode = 2; aspect = con.native.video.videoWidth / con.native.video.videoHeight || 4 / 3; }
    else if (con.emu?.texture) { tex = con.emu.texture; mode = 2; aspect = con.emu.updateAspect(); }
    else mode = 1;
  }
  u.mode.value = mode; u.osd.value = 0;
  if (tex) { u.map.value = tex; u.texAspect.value.set(aspect, 1); }
  if (con.emu) emuSelfVolume(con);
}
function emuSelfVolume(con) {
  const d = con.group.getWorldPosition(_v1).distanceTo(camera.position);
  const mine = held === con || (sit && sit.console === con);
  con.emu.setVolume(loud() * (mine || settings.tvAudio === 'room' ? 1 : sit ? 0.2 * falloff(d, settings.tvRadius) : falloff(d, settings.tvRadius)));
}

const _camInv = new THREE.Quaternion(), _rel = new THREE.Vector3();
function falloff(d, radius) { return Math.pow(Math.max(0, Math.min(1, 1 - (d - 1) / Math.max(0.5, radius - 1))), 1.4); }

const loud = () => settings.tvVol ?? 1; // everything that comes out of a TV, a cabinet or a handheld
function updateTV(tv, now, camPos) {
  const u = tv.m.screen.material.uniforms;
  u.time.value = now / 1000;
  let mode = 0, tex = null, aspect = 4 / 3;
  const isVideo = tv.source.startsWith('ch:') || tv.source.startsWith('show:');
  if (tv.source === SOURCE_OFF) mode = 0;
  else if (now < tv.staticUntil) mode = 1;
  else if (isAV(tv.source)) {
    const c = onConsole(tv);
    if (c && c.glitch) { tex = c.glitch; mode = 2; aspect = 8 / 7; }
    else if (c && c.native) { tex = c.native.texture; mode = 2; aspect = c.native.video.videoWidth / c.native.video.videoHeight || 4 / 3; }
    else if (c && c.emu && c.emu.texture) { tex = c.emu.texture; mode = 2; aspect = c.emu.updateAspect(); }
    else if (c) mode = 1;
    else mode = activeConsole(tv) ? 3 : tv.m.crt && tv.model !== 'silver03' ? 1 : 3;
  } else if (tv.source === SOURCE_WEB) {
    if (webTV.ready(tv)) { tex = tv.web.texture; mode = 2; aspect = tv.web.video.videoWidth / tv.web.video.videoHeight || 4 / 3; } else mode = tv.web ? 1 : 3;
  } else if (tv.source === SOURCE_CAPTURE) {
    if (tv.capture) { tex = tv.capture.texture; mode = 2; aspect = tv.capture.video.videoWidth / tv.capture.video.videoHeight || 16 / 9; } else mode = 3;
  } else if (tv.video && !tv.waiting && tv.video.readyState >= 2) { tex = tv.videoTex; mode = 2; aspect = tv.video.videoWidth / tv.video.videoHeight || 4 / 3; }
  else mode = 1;
  u.mode.value = mode;
  if (tex) { u.map.value = tex; u.texAspect.value.set(aspect, 1); }
  // web pages get finer scanlines (same look, readable text)
  if (!tv._baseRes) tv._baseRes = u.res.value.clone();
  const wantRes = tv.source === SOURCE_WEB ? Math.max(tv._baseRes.y, 480) : tv._baseRes.y;
  if (u.res.value.y !== wantRes) u.res.value.set(wantRes * tv._baseRes.x / tv._baseRes.y, wantRes);
  u.osd.value = now < tv.osdUntil && tv.source !== SOURCE_OFF ? 1 : 0;

  // sound: spatial (falloff + left/right), proximity (falloff), or whole room
  const pos = tv.group.getWorldPosition(_v1);
  const d = pos.distanceTo(camPos);
  let vol = settings.tvAudio === 'room' ? 1 : falloff(d, settings.tvRadius);
  if (sit) vol = sit.tv === tv ? 1 : vol * 0.2;
  vol *= loud();
  let pan = 0;
  if (settings.tvAudio === 'spatial' && !(sit && sit.tv === tv)) {
    _rel.copy(pos).sub(camPos).applyQuaternion(_camInv.copy(camera.quaternion).invert());
    pan = Math.max(-1, Math.min(1, _rel.x / Math.max(0.6, _rel.length()))) * 0.85;
  }
  if (tv.video && isVideo) {
    connectAudio(tv);
    if (tv.audio) {
      tv.video.muted = false; tv.video.volume = 1;
      tv.audio.gain.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.08);
      tv.audio.pan.pan.setTargetAtTime(pan, audioCtx.currentTime, 0.08);
    } else { tv.video.volume = vol; tv.video.muted = !userInteracted; }
  }
  for (const c of consolesFor(tv)) if (c.emu) c.emu.setVolume(c === activeConsole(tv) ? vol : 0);
  if (tv.web && userInteracted) webTV.updateAudio(tv, vol, pan, tv.source === SOURCE_WEB);
}

// ============================================================ light guns (js/lightgun.js)
// Aim at a TV that shows a running light gun game and pull the trigger. Sitting down to one puts the gun in your hand.
const pads = createGamepads({
  remote: (emu) => xr.on || emu instanceof StreamedGame,
  target() { // the game you're playing, or the nearest one that's running: a controller needs no hand in the room
    const con = playingWith() || (sit?.kind === 'play' && sit.console?.emu ? sit.console : null);
    if (con) return { emu: con.emu, system: con.system };
    if (!xr.on || sit || held?.kind === 'pad') return null;
    let best = null, bd = 5;
    for (const tv of tvs) { const c = onConsole(tv); if (!c?.emu) continue; const d = tv.group.position.distanceTo(camera.position); if (d < bd) { bd = d; best = c; } }
    return best && { emu: best.emu, system: best.system };
  },
  onConnect: (name) => toast(`${name} connected. Start a game and play.`, false, 5000),
  onStandUp: () => { if (sit) exitSit(); },
});
let padDot = null; // where a controller aims, in games that draw no crosshair
// every screen with a game on it: the TVs, and arcade cabinets with their own (a cabinet stands in for its "tv")
const gunScreens = () => [...tvs.filter((tv) => !tv.held).map((tv) => ({ tv, con: onConsole(tv) })), ...items.filter((i) => i.kind === 'console' && i.m.kind === 'cabinet' && i.on && !i.held).map((i) => ({ tv: i, con: i }))].filter((s) => s.con?.emu?.gun);
function showPadAim() {
  let at_ = null, tv = null;
  for (const { tv: t, con } of gunScreens()) { const e = con.emu, a = e?.gun && e.gun !== 'wii' && pads.aimOf(e); if (a && !a.off) { at_ = a; tv = t; break; } }
  if (!at_) { if (padDot) padDot.visible = false; return; }
  const uv = { x: at_.x, y: 1 - at_.y }; // undo the curved glass and the black bars
  for (let i = 0; i < 6; i++) { const p = webTV.pagePoint(tv, uv); if (!p) { uv.x = (uv.x - 0.5) * 0.93 + 0.5; uv.y = (uv.y - 0.5) * 0.93 + 0.5; continue; } uv.x += (at_.x - p.x) * 0.8; uv.y -= (at_.y - p.y) * 0.8; }
  if (!padDot) { padDot = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.02, 24), new THREE.MeshBasicMaterial({ color: 0xff5030, transparent: true, depthTest: false, side: THREE.DoubleSide })); padDot.renderOrder = 9; }
  if (padDot.parent !== tv.m.screen) tv.m.screen.add(padDot);
  padDot.visible = true; padDot.position.set((uv.x - 0.5) * tv.m.sw, (uv.y - 0.5) * tv.m.sh, 0.01);
}
const inRange = () => activeRoomStyle()?.id === LG.RANGE_ID;
const guns = [];
function createGun(key) {
  const m = LG.makeLightGun(guns.length % 2 ? 0x8a8f98 : 0xff6a1a); LG.poseGun(m, false);
  const gun = { kind: 'gun', key, group: m.group, m };
  guns.push(gun); return registerItem(gun);
}
const _gray = new THREE.Raycaster(), _gp = new THREE.Vector3();
let gunCon = null, gunPull = false, gunSpot = null; // the game being shot at; where the last aim was on its picture
function aimGun(origin, dir, pull) {
  _gray.set(origin, dir);
  let best = null;
  for (const { tv, con } of gunScreens()) {
    const hit = _gray.intersectObject(tv.m.screen, false)[0];
    if (hit && (!best || hit.distance < best.hit.distance)) best = { tv, con, hit };
  }
  const at_ = best && webTV.hitToPage(best.tv, best.hit);
  if (gunCon && (!at_ || best.con !== gunCon)) releaseGun(); // swung off the screen
  if (!at_) return null;
  if (pads.aimOf(best.con.emu)) { if (!pull) return null; pads.dropAim(best.con.emu); } // a controller has the aim until you shoot with the gun
  gunCon = best.con; gunSpot = at_;
  const fired = pull && !gunPull; gunPull = pull;
  gunCon.emu.aim(at_.x, at_.y, pull);
  return { point: best.hit.point, con: gunCon, fired };
}
function releaseGun() { if (gunCon?.emu && pads.aimOf(gunCon.emu)) { gunCon = null; gunPull = false; return; } gunCon?.emu?.aimOff?.(); if (gunCon?.emu?.aimOff) gunPull = false; if (gunCon?.emu && gunPull && gunSpot) gunCon.emu.aim(gunSpot.x, gunSpot.y, false); gunCon = null; gunPull = false; }
let mouseGun = { x: 0, y: 0, down: false };
function updateGuns() {
  for (const g of guns) if (g._inHand !== !!g.held) { g._inHand = !!g.held; LG.poseGun(g.m, g._inHand); }
  if (xr.on) return; // the headset aims with the hand (js/xr.js)
  const seated = sit?.kind === 'play' && !sit.back && sit.t >= 1 && sit.console?.emu?.gun;
  renderer.domElement.style.cursor = seated ? 'crosshair' : '';
  if (seated) _gray.setFromCamera(_ndc.set(mouseGun.x, mouseGun.y), camera);
  else if (held?.kind === 'gun' && controls.isLocked) _gray.setFromCamera(_ndc.set(0, 0), camera);
  else { if (gunCon) releaseGun(); return; }
  aimGun(_gray.ray.origin.clone(), _gray.ray.direction.clone(), mouseGun.down);
}
addEventListener('mousemove', (e) => { const r = renderer.domElement.getBoundingClientRect(); mouseGun.x = ((e.clientX - r.left) / r.width) * 2 - 1; mouseGun.y = -((e.clientY - r.top) / r.height) * 2 + 1; });
addEventListener('mousedown', (e) => { if (e.button === 0 && e.target === renderer.domElement) mouseGun.down = true; });
addEventListener('mouseup', (e) => { if (e.button === 0) mouseGun.down = false; });
function tapPad(emu, index) { emu.input(index, 1); setTimeout(() => emu.input(index, 0), 120); }

// ============================================================ dial-up modems → TV micro browsers (helper/web.js on the Mac)
const webTV = createWebTV({ helper, ensureAudio, toast });
const modems = [];
const bookmarks = () => { try { const b = JSON.parse(localStorage.getItem('retroden.bookmarks')); if (Array.isArray(b) && b.length) return b; } catch {} return DEFAULT_BOOKMARKS; };
function createModem(key) {
  const m = M.makeModem();
  const modem = { kind: 'modem', key: key || `modem:${Date.now()}`, group: m.group, m, state: 'idle', tv: null, audio: null };
  modems.push(modem);
  return registerItem(modem);
}
const _mb = new THREE.Box3(), _mp = new THREE.Vector3();
function tvUnder(modem) { // the TV this modem is sitting on
  if (modem.held || modem.group.parent !== scene) return null;
  modem.group.getWorldPosition(_mp);
  let best = null, bestD = 0.12;
  for (const tv of tvs) {
    if (tv.held) continue;
    _mb.setFromObject(tv.group);
    if (_mp.x < _mb.min.x - 0.04 || _mp.x > _mb.max.x + 0.04 || _mp.z < _mb.min.z - 0.04 || _mp.z > _mb.max.z + 0.04) continue;
    const d = Math.abs(_mp.y - _mb.max.y);
    if (d < bestD) { best = tv; bestD = d; }
  }
  return best;
}
function putOnTV(modem, tv) {
  tv.group.updateMatrixWorld(true); _mb.setFromObject(tv.group);
  const c = _mb.getCenter(new THREE.Vector3());
  at(modem.group, c.x, _mb.max.y, c.z, tv.group.rotation.y); modem.group.updateMatrixWorld(true);
}
// On a TV taller than about chest height a modem in the middle of the top is out of sight behind the front edge,
// so there it stands right at the front, over the screen.
const _md = new THREE.Vector3(), _mr = new THREE.Raycaster();
function modemToFront(modem, tv) {
  const s = tv.scale, top = tv.baseMax.y * s + tv.group.position.y;
  if (top < 1.3) return;
  tv.group.updateMatrixWorld(true);
  const body = []; tv.group.traverse((o) => { if (o.isMesh && o.visible) body.push(o); });
  const p = tv.group.worldToLocal(modem.group.getWorldPosition(new THREE.Vector3()));
  const lim = Math.max(0, tv.baseSize.x / 2 - 0.14 / s); p.x = Math.max(-lim, Math.min(lim, p.x));
  const spots = [];
  for (let z = tv.baseMax.z; z > -tv.baseMax.z; z -= 0.01 / s) {
    _mr.set(_md.set(p.x, tv.baseMax.y + 0.1, z).applyMatrix4(tv.group.matrixWorld), new THREE.Vector3(0, -1, 0));
    const hit = _mr.intersectObjects(body, false)[0];
    if (hit) spots.push([z, hit.point.y]);
  }
  const high = Math.max(...spots.map((q) => q[1]));
  const spot = spots.find((q) => q[1] > high - 0.006); // the first spot behind any rounded edge
  if (!spot || high < top - 0.1 * s) return;
  const c = tv.group.localToWorld(new THREE.Vector3(p.x, 0, spot[0] - 0.085 / s));
  at(modem.group, c.x, high, c.z, tv.group.rotation.y); modem.group.updateMatrixWorld(true);
}
function webAvailable() {
  if (!helper.mac) {
    if (GD.inApp() || /OculusBrowser|Quest|Android/i.test(navigator.userAgent))
      return 'On the Quest, the TV browsers run on your Mac. On the Mac: open RetroDen → Settings → Quest over Wi-Fi, turn it on, then open the address it shows in the Quest Browser and enter the code.';
    return `Can't reach the RetroDen helper on this Mac. Open the room from the helper instead: ${LOCAL_URL}`;
  }
  if (!(helper.status?.features || []).includes('web')) return 'Your helper is updating to support TV browsers. It refreshes itself within 30 minutes.';
  if (helper.status.web && !helper.status.web.chrome) return 'The TV browsers need Google Chrome installed on the Mac.';
  return null;
}
async function dialUp(modem) {
  const tv = tvUnder(modem);
  if (!tv) return toast('Put the modem on top of a TV first.', true);
  const why = webAvailable(); if (why) return toast(why, true, 8000);
  if (tv.web?.guest) return toast('The other player already has that TV online.', true);
  if (tv.webModem && tv.webModem !== modem && tv.webModem.state !== 'idle') return toast('That TV is already online.', true);
  modem.state = 'dialing'; modem.tv = tv; tv.webModem = modem;
  if (tv.source !== SOURCE_WEB) tv._preWeb = tv.source;
  showOSD(tv, 'DIALING', '555-0199');
  let secs = 9;
  if (userInteracted) {
    const ctx = ensureAudio();
    const gain = ctx.createGain(), pan = ctx.createStereoPanner(); gain.connect(pan).connect(ctx.destination);
    modem.audio = { gain, pan };
    secs = playDialup(ctx, gain);
  }
  const sound = new Promise((ok) => setTimeout(ok, secs * 1000));
  try {
    await Promise.all([webTV.online(tv, modem.lastUrl || WEB_HOME), sound]);
    if (modem.state !== 'dialing') return; // hung up while dialing
    modem.state = 'online';
    tv.web.onState = () => { modem.lastUrl = tv.web?.url || modem.lastUrl; xr.webFocus(tv, !!tv.web?.editable, sit?.tv === tv || (lastWebClick.tv === tv && performance.now() - lastWebClick.at < 4000)); if (sit?.tv === tv && sit.kind === 'browse') renderWebBar(); };
    setTVSource(tv, SOURCE_WEB, { force: true });
    toast(`${tv.m.name} is online. Click the screen to use it, or E to sit and browse.`);
  } catch (e) {
    await sound;
    modem.state = 'idle'; if (tv.webModem === modem) tv.webModem = null;
    await webTV.offline(tv).catch(() => {});
    showOSD(tv, 'NO CARRIER', ''); toast('Dial-up failed: ' + e.message, true, 8000);
  }
}
async function hangUp(modem) {
  const tv = modem.tv; modem.state = 'idle'; modem.tv = null;
  try { modem.audio?.gain.disconnect(); } catch {} modem.audio = null;
  if (!tv) return;
  if (tv.webModem === modem) tv.webModem = null;
  if (sit?.tv === tv && sit.kind === 'browse') exitSit();
  together.send({ t: 'hungup', key: tv.key });
  await webTV.offline(tv);
  if (tv.source === SOURCE_WEB) setTVSource(tv, tv._preWeb && tv._preWeb !== SOURCE_WEB ? tv._preWeb : SOURCE_AV, { force: true });
  showOSD(tv, 'NO CARRIER', 'Disconnected');
}
function updateModems(now, camPos) {
  for (const md of modems) {
    const ride = tvs.find((tv) => md.group.parent === tv.group);
    if (ride) { if (ride.held) continue; scene.attach(md.group); md.group.rotation.set(0, md.group.rotation.y, 0); modemToFront(md, ride); rebuildTargets(); markDirty(); } // its TV was put down
    // a modem that's moved off its TV hangs up
    if (md.state !== 'idle' && !md.held && tvUnder(md) !== md.tv) hangUp(md);
    const blink = (hz) => Math.sin(now / 1000 * hz * 6.283) > 0;
    const busy = md.state === 'online' && md.tv?.web && md.tv.source === SOURCE_WEB;
    const on = { HS: true, MR: true, AA: md.state === 'idle', OH: md.state !== 'idle', CD: md.state === 'online', TR: md.state !== 'idle',
      RD: md.state === 'dialing' ? blink(9) : busy && Math.random() < 0.5, SD: md.state === 'dialing' ? blink(7) : busy && Math.random() < 0.25 };
    for (const l of md.m.leds) { l.mat.emissiveIntensity = on[l.name] ? 2.2 : 0; l.mesh.visible = !!on[l.name]; }
    if (md.audio && audioCtx) {
      const pos = md.group.getWorldPosition(_v1), d = pos.distanceTo(camPos);
      _rel.copy(pos).sub(camPos).applyQuaternion(_camInv.copy(camera.quaternion).invert());
      md.audio.gain.gain.setTargetAtTime(falloff(d, settings.tvRadius), audioCtx.currentTime, 0.05);
      md.audio.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, _rel.x / Math.max(0.6, _rel.length()))) * 0.85, audioCtx.currentTime, 0.05);
    }
  }
}
// pointing at a web TV: clicks from the crosshair (desktop) or a laser (VR)
const lastWebClick = { tv: null, at: 0 };
function webClickAt(tv, hit) {
  const p = webTV.hitToPage(tv, hit); if (!p) return false;
  lastWebClick.tv = tv; lastWebClick.at = performance.now();
  webTV.send(tv, { t: 'move', ...p }); webTV.send(tv, { t: 'down', ...p }); webTV.send(tv, { t: 'up', ...p });
  return true;
}
// desktop: the browser bar while sitting at a web TV
function renderWebBar() {
  const bar = $('#web-bar'), tv = sit?.tv;
  if (!tv || sit.kind !== 'browse' || !tv.web) { bar.hidden = true; return; }
  bar.hidden = false;
  const w = tv.web;
  if (!bar.dataset.built) {
    bar.dataset.built = '1';
    bar.innerHTML = `<button data-a="back" title="Back">◀</button><button data-a="forward" title="Forward">▶</button><button data-a="reload" title="Reload">⟳</button><button data-a="home" title="Home">⌂</button>
      <input id="web-url" spellcheck="false" autocomplete="off" placeholder="Type an address or search"><select id="web-marks"></select>
      <button data-a="hangup" class="hang">Hang up</button><button data-a="stand">Stand up (Esc)</button>`;
    bar.onclick = (e) => {
      const a = e.target.dataset?.a, t = sit?.tv; if (!a || !t?.web) return;
      if (a === 'home') webTV.nav(t, 'go', WEB_HOME);
      else if (a === 'hangup') hangUpTV(t);
      else if (a === 'stand') exitSit();
      else webTV.nav(t, a);
    };
    $('#web-url').onkeydown = (e) => { if (e.key === 'Enter' && sit?.tv?.web) { webTV.nav(sit.tv, 'go', e.target.value); e.target.blur(); } };
    $('#web-marks').onchange = (e) => { if (e.target.value && sit?.tv?.web) webTV.nav(sit.tv, 'go', e.target.value); e.target.selectedIndex = 0; };
  }
  $('#web-marks').innerHTML = '<option value="">Bookmarks…</option>' + bookmarks().map((b) => `<option value="${esc(b.url)}">${esc(b.name)}</option>`).join('');
  if (document.activeElement !== $('#web-url')) $('#web-url').value = w.url || '';
  bar.querySelector('[data-a=back]').disabled = !w.back; bar.querySelector('[data-a=forward]').disabled = !w.forward;
}
const _ndc = new THREE.Vector2(), _wray = new THREE.Raycaster();
function webPointFromMouse(e) {
  const tv = sit?.tv; if (!tv?.web) return null;
  const r = renderer.domElement.getBoundingClientRect();
  _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  _wray.setFromCamera(_ndc, camera);
  const hit = _wray.intersectObject(tv.m.screen, false)[0];
  return hit ? webTV.hitToPage(tv, hit) : null;
}
let webMoveT = 0;
renderer.domElement.addEventListener('mousemove', (e) => {
  if (sit?.kind !== 'browse' || sit.t < 1) return;
  const now = performance.now(); if (now - webMoveT < 33) return; webMoveT = now;
  const p = webPointFromMouse(e); if (p) webTV.send(sit.tv, { t: 'move', b: e.buttons & 1, ...p });
});
renderer.domElement.addEventListener('mouseup', (e) => { if (sit?.kind === 'browse' && e.button === 0) { const p = webPointFromMouse(e); if (p) webTV.send(sit.tv, { t: 'up', ...p }); } });
renderer.domElement.addEventListener('wheel', (e) => { if (sit?.kind === 'browse') { const p = webPointFromMouse(e) || { x: 0.5, y: 0.5 }; webTV.send(sit.tv, { t: 'wheel', ...p, dx: e.deltaX, dy: e.deltaY }); } }, { passive: true });

// ============================================================ consoles
let consoleSeq = 0;
function createConsole(system, key) {
  const sys = SYSTEMS[system];
  const m = HW.makeHardware(key && key.endsWith(':tv') ? 'supergun' : system, sys.label); // arcade games: a cabinet, or the box that plugs into a TV
  const c = { kind: 'console', key: key || `console:${system}:${++consoleSeq}:${Date.now() % 100000}`, system, group: m.group, m, cart: null, on: false, emu: null, native: null, linkedTV: null, plug: null, pads: [], plugItem: null };
  if (m.screen) M.applyFilter(m.screen, m.kind === 'cabinet' ? 'arcade' : 'clean');
  registerItem(c);
  if (m.kind === 'console') {
    c.plugItem = registerItem({ kind: 'plug', key: c.key + ':av', console: c, group: HW.makePlug() });
    c.cable = new HW.Cord(scene, 0.0035);
    m.padPorts.forEach((_, i) => {
      const ctl = HW.makeController(system, m.padType, HW.HARDWARE[system]?.kind === 'cabinet' ? 0x23252e : HW.HARDWARE[system]?.color);
      const pad = registerItem({ kind: 'pad', key: `${c.key}:pad${i + 1}`, console: c, index: i, group: ctl.group, cordAt: ctl.cordAt, placed: false });
      if (!ctl.wireless) pad.cord = new HW.Cord(scene, ctl.cordRadius || 0.0025, ctl.cordColor);
      c.pads.push(pad);
    });
  }
  return c;
}

function insertCart(con, cart, animate = false) {
  if (con.cart) ejectCart(con, false);
  con.cart = cart; cart.inConsole = con;
  const sys = SYSTEMS[cart.system];
  if (con.m.slotType === 'disc' || con.m.slotType === 'lid') {
    cart.group.visible = false;
    scene.add(cart.group);
    const disc = cart.discMesh = M.makeDiscInTray(cart.labelMesh.material);
    loadLabel(cart); // hidden carts are skipped by the lazy loader; this fills in the disc's label
    if (con.m.lid && animate) { // lift the lid, drop the disc in, close it
      con.m.lid.target = 1;
      setTimeout(() => { if (cart.discMesh === disc) { con.m.slot.add(disc); con.m.lid.target = 0; } }, 450);
    } else { con.m.slot.add(disc); if (con.m.lid) con.m.lid.target = 0; }
  } else if (con.m.slotType === 'case') { // the case lies flat on top of the console, cover up, top edge toward the back
    con.m.slot.add(cart.group);
    cart.group.rotation.set(-Math.PI / 2, 0, 0);
    cart.group.position.set(0, cart.dims[2] / 2, cart.dims[1] / 2);
    cart.group.visible = true;
  } else {
    con.m.slot.add(cart.group);
    cart.group.position.set(0, -cart.dims[1] * (con.m.slotType === 'front' ? 0.25 : 0.45), 0);
    cart.group.rotation.set(0, 0, 0);
    cart.group.visible = true;
  }
  cart.held = false;
  rebuildTargets(); markDirty();
}
function ejectCart(con, toHand = true) {
  const cart = con.cart; if (!cart) return null;
  con.wantGun = false;
  if (con.on) powerConsole(con, false);
  con.cart = null; cart.inConsole = null;
  if (cart.discMesh) { cart.discMesh.removeFromParent(); cart.discMesh = null; if (con.m.lid) { const wasOpen = con.m.lid.target; con.m.lid.target = 1; if (!wasOpen) setTimeout(() => { if (!con.cart) con.m.lid.target = 0; }, 600); } }
  cart.group.visible = true;
  scene.add(cart.group);
  if (toHand) hold(cart); else returnHome(cart);
  rebuildTargets(); markDirty();
  return cart;
}

const arcadeZips = new Map(); // every zip in the Arcade folder, BIOS files included: rom id → game
async function powerConsole(con, on) {
  if (on === con.on) return;
  con.theirs = null; // (switching off a game the other player started switches it off for them too: js/together.js)
  if (on && !con.cart) { toast('No game inserted — put a cartridge or disc in first.'); return; }
  con.on = on;
  if (on) noteGame(con);
  con.m.led.material.emissiveIntensity = on ? 3 : 0;
  if (on) {
    if (con.m.kind === 'console') {
      if (con.plug) setTVSource(con.plug.tv, 'av:' + con.plug.input);
      else toast(`${con.m.name} isn't plugged into a TV. Grab the AV plug behind it and click a TV.`, false, 6000);
    }
    const g = con.cart.game, sys = SYSTEMS[con.cart.system];
    // Old cartridges: 1 in 5 won't boot the first time until you blow in them
    const cart = con.cart;
    if (settings.dustyCarts && ['cart', 'smallcart'].includes(sys.media) && !cart.checked) { cart.checked = true; if (Math.random() < 0.2) cart.dusty = true; }
    if (cart.dusty) {
      con.glitch = glitchTexture();
      toast('The game won’t start! Take the cartridge out and blow in it (hold it, press E).', false, 7000);
      markDirty(); return;
    }
    const api = cart.gun?.gun === 'wii' && helper.mac && g.file ? 'wii' : g.rom && settings.emuMode !== 'native' && (ARC.needsMac(g.rom) || twoGuns(cart)) ? 'arcade' : null;
    const off = (why) => { toast(why, true, 9000); con.on = false; con.m.led.material.emissiveIntensity = 0; markDirty(); };
    if (api) { // the Mac runs it and sends the picture here
      const title = g.name.replace(/\s*[([].*$/, '');
      if (!helper.mac || !g.file) return off(`${title} runs on your Mac and is sent here: it needs the RetroDen helper, and the zip in your library's Arcade folder.`);
      if (g.ext === '7z') return off('Arcade games have to be .zip files; this one is a .7z.');
      if (!(helper.status?.features || []).includes(api)) return off('Your helper is updating to support this game. It refreshes itself within 30 minutes; then reload the room.');
      if (api === 'arcade') { const { warn } = ARC.problem(g.rom, arcadeZips); if (warn) toast(warn, true, 9000); }
      for (const o of items) if (o !== con && o.kind === 'console' && o.emu instanceof StreamedGame && !o.emu.peer) await powerConsole(o, false); // one at a time
      if (!con.on) return;
      toast(`Starting ${title} on the Mac…`, false, 5000);
      const gun = cart.gun, opts = api === 'wii' ? {} : { api, gun: gun?.gun || null, reload: gun?.reload ? 8 : null,
        tip: gun ? `Trigger shoots${gun.reload ? ' · point off the screen to reload' : ''} · right stick click: coins and Start` : 'Right stick click: coins and Start' };
      const emu = con.emu = new StreamedGame({ helper, file: g.file, ...opts, onNote: gameNote, onEnd: (why) => { if (con.emu === emu) { toast(why, true, 8000); powerConsole(con, false); } } });
    } else if (settings.emuMode === 'native' || sys.nativeOnly) {
      if (!g.file || !helper.mac) { toast(`${sys.label} games run in native ${sys.nativeOnly ? 'Dolphin / RetroArch' : 'RetroArch'} through the Mac helper, which isn't connected.`, true, 7000); con.on = false; con.m.led.material.emissiveIntensity = 0; return; }
      const r = await helper.post('/api/launch', { system: con.cart.system, file: g.file }).catch((e) => ({ ok: false, error: e.message }));
      if (!r.ok) { toast(r.error || 'Could not launch RetroArch', true, 8000); con.on = false; con.m.led.material.emissiveIntensity = 0; return; }
      con.nativeLaunched = r.pid || true;
      if (!con.on) { helper.post('/api/stop-native', { pid: r.pid }).catch(() => {}); con.nativeLaunched = false; return; } // switched off (case picked up) while it was starting
      toast(`${r.core ? 'RetroArch (' + r.core + ')' : 'Emulator'} started. Choose its window to show it on the screen.`, false, 7000);
      try { const nat = await captureWindowTexture(); if (con.on) con.native = nat; else nat.stop(); } catch { toast('No window selected. The game is still running in its own window.', true); }
    } else {
      let extra = [];
      if (g.rom) { // the arcade board's BIOS and the game this one is a variant of go in next to it
        const { stop, warn } = g.ext === '7z' ? { stop: 'Arcade games have to be .zip files; this one is a .7z.' } : ARC.problem(g.rom, arcadeZips);
        if (warn) toast(warn, true, 9000);
        if (stop) { toast(stop, true, 9000); con.on = false; con.m.led.material.emissiveIntensity = 0; markDirty(); return; }
        const { need, also } = ARC.companions(g.rom);
        extra = await Promise.all([...need, ...also].filter((id) => arcadeZips.has(id)).map(async (id) => [id + '.' + arcadeZips.get(id).ext, await romSource(arcadeZips.get(id))]));
      }
      const romUrl = await romSource(g);
      if (!con.on) return;
      const gun = cart.gun?.gun && (!cart.gun.pad || con.wantGun || inRange()) ? cart.gun : null;
      con.emu = new EmuInstance({
        core: gun ? gun.core : sys.core, gun: gun?.gun, ext: g.ext || extOf(g.file || ''), romUrl, reload: gun?.reload, rom: g.rom && `${g.rom}.${g.ext || 'zip'}`, extra, name: `${con.cart.system}-${g.name}`, oldSave: oldSaves.has(g.file) || sys.media === 'disc',
        onExit: () => exitSit(),
        onToast: (t) => toast(t, false, 2000),
        onStart: () => { if ((sit && sit.console === con) || playingWith() === con) con.emu.setGamepad(true); if (sit && sit.console === con) con.emu.setActive(true); if (settings.autoCacheRoms) { autoCache(g); if (g.rom) for (const [n] of extra) { const z = arcadeZips.get(ARC.romId(n)); if (z) autoCache(z); } } },
      });
    }
  } else {
    con.glitch = null;
    if (sit && sit.console === con) exitSit();
    const e = con.emu; con.emu = null;
    if (e) e.flush().then(() => e.destroy()); // write in-game saves first
    if (con.native) { con.native.stop(); con.native = null; }
    if (con.nativeLaunched) { const pid = con.nativeLaunched; con.nativeLaunched = false; await helper.post('/api/stop-native', { pid: pid === true ? undefined : pid }).catch(() => {}); } // only stops this console's game // even if no window was captured
  }
  markDirty();
}
function glitchTexture() { // garbled tiles + the classic complaint
  const c = document.createElement('canvas'); c.width = 256; c.height = 224;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 224);
  const pal = ['#f0f', '#0ff', '#ff0', '#f40', '#08f', '#fff', '#4f4', '#800', '#048'];
  for (let y = 0; y < 120; y += 8) for (let x = 0; x < 256; x += 8) if (Math.random() < 0.55) {
    g.fillStyle = pal[(Math.random() * pal.length) | 0];
    for (let i = 0; i < 6; i++) g.fillRect(x + ((Math.random() * 8) | 0), y + ((Math.random() * 8) | 0), 1 + ((Math.random() * 4) | 0), 1);
  }
  for (let i = 0; i < 8; i++) { g.fillStyle = pal[(Math.random() * pal.length) | 0]; g.fillRect(0, (Math.random() * 120) | 0, 256, 1); }
  g.fillStyle = '#fff'; g.font = 'bold 15px "Courier New", monospace'; g.textAlign = 'center';
  g.fillText('You must blow in', 128, 160); g.fillText('the cartridge!', 128, 180);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  return t;
}
// Blow into the mic (or hold B) while holding a cartridge to clean it.
let blowing = null;
async function blowCart(cart) {
  if (blowing) return;
  blowing = { cart, amt: 0, t: 0, mic: null };
  showBlow('Blow into your microphone…', 0);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    ensureAudio();
    const src = audioCtx.createMediaStreamSource(stream), an = audioCtx.createAnalyser(); an.fftSize = 1024; src.connect(an);
    if (blowing) blowing.mic = { stream, src, an, buf: new Float32Array(1024) }; else stream.getTracks().forEach((t) => t.stop());
  } catch { if (blowing) { blowing.keyOnly = true; showBlow('No microphone. Hold B to blow…', 0); } }
}
function stopBlow() {
  if (!blowing) return;
  if (blowing.mic) { blowing.mic.src.disconnect(); blowing.mic.stream.getTracks().forEach((t) => t.stop()); }
  blowing = null; $('#blow').hidden = true;
}
function showBlow(text, amt) { const el = $('#blow'); el.hidden = false; el.innerHTML = `<div>${esc(text)}</div><div class="bar"><i style="width:${Math.round(amt * 100)}%"></i></div>`; }
function updateBlow(dt) {
  if (!blowing) return;
  const b = blowing;
  if (held !== b.cart) return stopBlow();
  b.t += dt;
  let level = keys.KeyB ? 1 : 0;
  if (b.mic) { b.mic.an.getFloatTimeDomainData(b.mic.buf); let sum = 0; for (const v of b.mic.buf) sum += v * v; level = Math.max(level, Math.sqrt(sum / b.mic.buf.length) / 0.12); }
  if (level >= 1) b.amt += dt / 0.7;
  if (!xr.on) b.cart.group.position.x = 0.08 + (level >= 1 ? (Math.random() - 0.5) * 0.006 : 0); // shake while you blow
  showBlow(level >= 1 ? 'Pfffff…' : b.mic ? 'Blow into your microphone… (or hold B)' : 'Hold B to blow…', Math.min(1, b.amt));
  if (b.amt >= 1) {
    b.cart.dusty = false; b.cart.checked = true; stopBlow();
    toast('Pfff! All clean. Put it back in and power on.', false, 4000);
  } else if (b.t > 15) { stopBlow(); toast('Didn’t hear anything. Press E to try again.'); }
}

function resetConsole(con) {
  if (!con.on) return toast('It’s off.');
  if (con.emu) con.emu.reset(); else toast('Reset the game from the emulator window.');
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
// libretro-thumbnails stores some art as git symlinks; raw.githubusercontent serves those as a text file holding the target's name
async function loadThumb(sys, name) {
  const url = thumbUrl(sys, name);
  const img = await loadImg(url);
  if (img) return img;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const target = (await r.text()).trim();
    if (target.length > 300 || !/\.png$/i.test(target) || target.includes('\n')) return null;
    return await loadImg(new URL(target.split('/').map(encodeURIComponent).join('/'), url).href);
  } catch { return null; }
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
    if (!img && navigator.onLine) img = await loadThumb(sys, g.name);
    const t = new THREE.CanvasTexture(M.labelCanvas(g.name, sys, img, sys.label, cart.group.userData.labelAspect));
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
  const { group, labelMesh } = HW.makePackageMedia(system, genericLabelMat(system)) || M.makeMediaObject(sys, genericLabelMat(system));
  let key = 'cart:' + (game.file || game.name);
  for (let n = 2; items.some((x) => x.key === key); n++) key = `cart:${game.file || game.name}#${n}`; // e.g. the same ROM dropped twice
  const cart = { kind: 'cart', key, system, game, group, labelMesh, dims: group.userData.dims, home: null, gun: game.rom ? ARC.arcadeGun(game.rom) : LG.gunFor(system, game.name) };
  return registerItem(cart);
}

function returnHome(cart) {
  if (cart.inConsole) return;
  cart.held = false;
  if (!cart.home) scene.add(cart.group);
  if (cart.home) { cart.group.position.copy(cart.home.pos); cart.group.rotation.set(0, cart.home.rotY, 0); if (!shelf.park(cart)) scene.add(cart.group); }
  else { const p = camera.position.clone(); p.y = 0; cart.group.position.copy(p); }
  rebuildTargets(); markDirty();
}

// The light gun room: only light gun games, covers facing you.
function shelveGunGames() {
  const ORDER = [3, 2, 4, 1]; let bi = 0, si = 0, x = null;
  for (const c of [...games].sort((a, b) => a.system.localeCompare(b.system) || a.game.name.localeCompare(b.game.name))) {
    const w = c.dims[0] + 0.035;
    if (c.gun && bi < bookcases.length) {
      let slot = bookcases[bi].slots[ORDER[si]]; if (x === null) x = slot.x0;
      if (x + w > slot.x1) { x = null; if (++si >= ORDER.length) { si = 0; bi++; } if (bi < bookcases.length) { slot = bookcases[bi].slots[ORDER[si]]; x = slot.x0; } }
      if (bi < bookcases.length) {
        const g = bookcases[bi].group, pos = g.localToWorld(new THREE.Vector3(x + w / 2, slot.y, 0.07));
        c.home = { pos, rotY: g.rotation.y, bay: bi }; c.faceOut = true;
        c.group.position.copy(pos); c.group.rotation.set(0, g.rotation.y, 0); x += w; continue;
      }
    }
    c.group.visible = false; c.home = null; c.offShelf = true; // the rest of the library is in the Games menu
  }
}
function shelveLibrary() {
  if (inRange()) return shelveGunGames();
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
    cart.home = { pos: world, rotY, bay: bi };
    cart.group.position.copy(world); cart.group.rotation.set(0, rotY, 0);
    x += slotWidth;
  }
  if (overflow) toast(`${overflow} games didn't fit on the shelves. Spawn them from the Games menu (Tab).`, false, 6000);
}

// Spines: cart front label faces the side; add a spine label so you can read titles on the shelf.
function addSpine(cart) {
  const [w, h, d] = cart.dims;
  const name = cart.game.name.replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
  const sys = SYSTEMS[cart.system];
  const sp = spineMesh(h * 0.92, Math.max(0.006, d * 0.85), (g, W, H) => {
    g.fillStyle = '#' + new THREE.Color(sys.cartColor ?? 0x222222).getHexString(); g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff'; g.font = 'bold 24px Helvetica, Arial, sans-serif'; g.textBaseline = 'middle';
    g.fillText(name.slice(0, 30), 8, H / 2 + 1);
  });
  sp.rotation.set(0, Math.PI / 2, Math.PI / 2);
  sp.position.set(w / 2 + 0.0008, h / 2, 0);
  sp.userData.item = cart;
  cart.group.add(sp);
}

// ============================================================ offline ROM cache (browser storage)
const ROMCACHE = 'retroden-roms-v1';
const offline = new Set(JSON.parse(localStorage.getItem('retroden.offline') || '[]'));
const saveOfflineList = () => localStorage.setItem('retroden.offline', JSON.stringify([...offline]));
// games played before each had its own save file (emu.html)
if (!localStorage.getItem('retroden.oldsaves')) localStorage.setItem('retroden.oldsaves', JSON.stringify([...offline]));
const oldSaves = new Set(JSON.parse(localStorage.getItem('retroden.oldsaves')));
const romKey = (g) => 'https://retroden.invalid/rom/' + encodeURIComponent(g.file);
async function romSource(g) {
  if (!g.file || !('caches' in window)) return g.url;
  try { const r = await (await caches.open(ROMCACHE)).match(romKey(g)); if (r) return URL.createObjectURL(await r.blob()); } catch {}
  return g.url;
}
const downloading = new Map();
async function saveOffline(g, quiet) {
  if (!g.file || offline.has(g.file) || downloading.has(g.file)) return;
  downloading.set(g.file, 0);
  try {
    const r = await fetch(g.url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const total = +r.headers.get('content-length') || 0;
    const reader = r.body.getReader(); const chunks = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; downloading.set(g.file, total ? got / total : 0); if (!quiet && activeTab() === 'library' && !$('#menu').hidden) renderLibraryProgress(); }
    await (await caches.open(ROMCACHE)).put(romKey(g), new Response(new Blob(chunks), { headers: { 'Content-Type': 'application/octet-stream' } }));
    offline.add(g.file); saveOfflineList();
    navigator.storage?.persist?.();
    if (!quiet) toast(`${g.name} saved for offline play.`);
  } catch (e) { if (!quiet) toast(`Couldn't save ${g.name}: ${e.message}`, true); }
  downloading.delete(g.file);
  if (!$('#menu').hidden && activeTab() === 'library') renderLibrary();
}
async function removeOffline(g) {
  try { await (await caches.open(ROMCACHE)).delete(romKey(g)); } catch {}
  offline.delete(g.file); saveOfflineList();
}
async function autoCache(g) {
  if (!g.file || offline.has(g.file)) return;
  try { const h = await fetch(g.url, { method: 'HEAD' }); if (+h.headers.get('content-length') <= 128 * 1024 * 1024) saveOffline(g, true); } catch {}
}
function renderLibraryProgress() {
  for (const [file, p] of downloading) { const el = document.querySelector(`[data-prog="${CSS.escape(file)}"]`); if (el) el.textContent = Math.round(p * 100) + '%'; }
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
  markDirty();
  return registerItem(s);
}
function createRecord(rec) {
  const r = { kind: 'record', key: 'record:' + rec.id, rec, group: M.makeRecord(recordLabelTex(rec)) };
  markDirty();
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
// which Spotify account this is, as a number that doesn't give the name away
const mySp = () => { const id = SP.spotifyState.user?.id; if (!id) return 0; let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h || 1; };
function toggleNeedle() { turntable.mine = true; turntable.needle = !turntable.needle; SP.activate(); }
function toggleTurntable() { turntable.mine = true; turntable.on = !turntable.on; SP.activate(); }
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
      if (together.paired && !t.mine && (!SP.isLoggedIn() || !t.theirSp || t.theirSp === mySp())) { t.silent = true; toast(`${together.peer?.name || 'The other player'} put a record on. It plays on their side: Spotify only plays in one place per account.`, false, 7000); return; }
      t.silent = false;
      if (!SP.isLoggedIn()) { toast('Connect Spotify in the Records menu (Tab) to hear records.', true); return; }
      const fresh = t.lastRec !== t.record.rec.id; t.lastRec = t.record.rec.id;
      SP.playRecord(t.record.rec, fresh).catch((e) => toast('Spotify: ' + e.message, true, 6000));
    } else if (!t.silent) SP.pause();
  }
  if (t.playing && !t.silent) { const d = t.group.getWorldPosition(_v1).distanceTo(camera.position); SP.setVolume(settings.vinylAudio === 'room' ? 1 : falloff(d, settings.vinylRadius)); }
}

// ============================================================ holding / placing
let held = null, heldRot = 0;
function hold(item) {
  if (held && held !== item) { if (xr.on) xr.drop(held); else returnOrDrop(held); }
  if (!item.byPeer) remember(item);
  const riders = item.kind === 'tv' ? modems.filter((md) => tvUnder(md) === item) : [];
  for (const md of riders) item.group.attach(md.group); // a modem on top goes along with its TV (attached before the TV tilts in your hands)
  held = item; item.held = true; heldRot = 0; together.touch(item.key);
  if (!xr.attach(item)) poseHeld(item); // in VR the item goes into the hand that grabbed it
  if (item.kind === 'plug' && item.console.plug) unplug(item.console, true);
  rebuildTargets();
}
// ---- undo: where things were before you picked them up
const moves = [];
function remember(item) {
  const of = (it) => { const r = liveItem(it); if (r === undefined) return null; const { game, source, ep, name, on, needle, ...rest } = r || { key: it.key, kind: it.kind, home: 1 }; return rest; };
  const recs = (item.kind === 'plug' ? [item.console] : item.kind === 'tv' ? [item, ...modems.filter((m) => tvUnder(m) === item)] : [item]).map(of).filter(Boolean);
  if (recs.length) { moves.push({ recs, name: item.kind === 'plug' ? 'the AV plug' : item.kind === 'cart' ? item.game.name.replace(/\s*[([].*$/, '') : item.name || item.m?.name || item.rec?.name || 'it' }); if (moves.length > 20) moves.shift(); }
}
function tidyUp() { // loose games back to the shelves, controllers back to their consoles; one Undo brings it all back
  const loose = items.filter((i) => !i.held && !i.byPeer && ((i.kind === 'cart' && i.home && !i.inConsole && liveItem(i)) || (i.kind === 'pad' && i.group.parent === scene && i.console && !i.console.held && (i.homeAt ? i.group.position.distanceTo(i.homeAt) > 0.3 : i.group.position.distanceTo(i.console.group.position) > 1.2))));
  if (!loose.length) return toast('Everything is already in its place.');
  const before = moves.slice(-19), recs = loose.flatMap((i) => { remember(i); return moves.pop()?.recs || []; });
  for (const i of loose) { together.touch(i.key); if (i.kind === 'cart') returnHome(i); else homePads(i.console, true); }
  moves.length = 0; moves.push(...before, { recs, name: loose.length === 1 ? 'it' : `${loose.length} things` }); rebuildTargets(); markDirty();
  toast(`Put ${loose.length} thing${loose.length === 1 ? '' : 's'} away.`);
}
async function undo() {
  for (;;) {
    const m = moves[moves.length - 1]; if (!m) return toast('Nothing to undo.');
    const its = m.recs.map((r) => items.find((i) => i.key === r.key));
    if (its.some((i) => i?.byPeer)) return toast('The other player is holding that.', true);
    if (its.some((i) => i?.kind === 'cart' && i.inConsole?.on)) return toast('Switch the game off first.', true);
    moves.pop(); if (!its[0]) continue;
    for (const i of its) if (i && i === held) { if (xr.on) xr.drop(held, true); held = null; i.held = false; }
    if (its.every((i, k) => i && !i.held && same(i, m.recs[k]))) continue; // it never really moved
    await applyLive(m.recs); markDirty(); return toast(`Put ${m.name} back.`, false, 2500);
  }
}
function same(it, r) { const now = liveItem(it); if (!now) return !!r.home; return !r.home && ['in', 'tt', 'scale', 'cart'].every((k) => (now[k] ?? null) === (r[k] ?? null)) && JSON.stringify(now.plug ?? null) === JSON.stringify(r.plug ?? null) && (!r.pos || (!!now.pos && Math.hypot(...r.pos.map((v, i) => v - now.pos[i])) < 0.01 && Math.abs(r.rotY - now.rotY) < 0.02)); }
// ---- the room's lights: normal, low, or only what the TVs give off
const LIGHTS = [['Normal', 1], ['Low', 0.3], ['Dark', 0.06]];
let lightLevel = 0;
function applyLights() { const f = LIGHTS[lightLevel][1]; light.gain = f; scene.traverse((o) => { const m = o.material; if ((o === fixture || o.userData.lamp) && m) { m.userData.glow ??= m.emissiveIntensity; m.emissiveIntensity = m.userData.glow * (0.05 + 0.95 * f); } }); }
function setLights(n, quiet) { n = LIGHTS[n] ? n : 0; if (n === lightLevel) return; lightLevel = n; applyLights(); if (!quiet) { together.send({ t: 'lights', n }); toast('Lights: ' + LIGHTS[n][0].toLowerCase(), false, 1500); } }
const cycleLights = () => setLights((lightLevel + 1) % LIGHTS.length);
function poseHeld(item) {
  camera.add(item.group);
  const cab = item.kind === 'console' && item.m.kind === 'cabinet', hh = item.kind === 'console' && item.m.kind === 'handheld';
  const big = item.kind === 'tv' || item.kind === 'turntable' || cab;
  const dist = cab ? 1.7 : item.kind === 'tv' ? 1.3 : hh ? 0.26 : item.kind === 'console' ? 0.55 : item.kind === 'pad' ? 0.34 : item.kind === 'sleeve' || item.kind === 'record' ? 0.5 : 0.32;
  item.group.position.set(big || hh ? 0 : 0.08, cab ? -1.5 : big ? -0.6 : hh ? -0.075 : item.kind === 'pad' ? -0.16 : -0.1, -dist);
  item.group.rotation.set(item.kind === 'record' ? 1.1 : 0.12, item.kind === 'cart' && item.dims ? 0 : 0, 0);
}
function placeAt(item, pos, rotY) {
  scene.add(item.group); item.held = false;
  item.group.position.copy(pos); item.group.rotation.set(0, rotY, 0);
  if (item.kind === 'console' && item.m.kind === 'console') { autoPlug(item, 1.6); homePads(item); if (!item.plug && !item.plugItem.held && item.plugItem.group.parent === scene && item.plugItem.group.position.distanceTo(pos) > 1.2) dropPlug(item); }
  if (item.kind === 'pad') item.placed = true;
  if (held === item) held = null;
  rebuildTargets(); markDirty();
}
function returnOrDrop(item) {
  held = null; item.held = false;
  if (item.kind === 'cart' && item.home) return returnHome(item);
  if (item.kind === 'pad') { homePads(item.console, true); rebuildTargets(); return; }
  if (item.kind === 'plug') { dropPlug(item.console); rebuildTargets(); return; }
  if (item.kind === 'remote' && item.home) return placeAt(item, item.home.pos, item.home.rotY);
  const p = new THREE.Vector3(camera.position.x, 0, camera.position.z);
  placeAt(item, p, yaw());
}
// ============================================================ TV remote (js/remote.js) and seats (js/seats.js)
function createRemote(key) { const m = makeRemote(); return registerItem({ kind: 'remote', key, group: m.group, m, tv: null, home: null }); }
const _rd = new THREE.Vector3(), _ro = new THREE.Vector3(), _rs = new THREE.Vector3();
function remoteTV() { // the TV it points at (it doesn't have to be exact), else the last one, else the one you're sitting at
  const r = xr.on ? xr.pointing(held) : null;
  if (r) { _ro.copy(r.origin); _rd.copy(r.direction); } else { camera.getWorldPosition(_ro); camera.getWorldDirection(_rd); }
  let best = null, ba = 0.35;
  for (const tv of tvs) {
    if (tv.held) continue;
    tv.m.screen.getWorldPosition(_rs).sub(_ro); const d = _rs.length();
    const a = Math.max(0, _rs.angleTo(_rd) - Math.atan(Math.max(tv.m.sw, tv.m.sh) * (tv.scale || 1) / 2 / d));
    const score = a + d * 0.002; if (score < ba) { ba = score; best = tv; }
  }
  return best || held?.tv || sit?.tv || null;
}
let seated = null; // where you're sitting (spotOn), or null when you stand
function takeSeat(seat, point) {
  const k = (t) => { _rs.subVectors(t.group.position, seat.obj.position).setY(0); const d = _rs.length(); return (_rs.x * Math.sin(seat.front) + _rs.z * Math.cos(seat.front)) / d > 0.6 ? t.m.sw * (t.scale || 1) / (1 + d) : 0; };
  const tv = tvs.reduce((b, t) => (k(t) > (b ? k(b) : 0) ? t : b), null); // the TV in front of it that looks biggest
  const first = !seated;
  seated = spotOn(seat, point, tv?.m.screen.getWorldPosition(new THREE.Vector3()));
  if (!xr.on) { camera.position.copy(seated.eye); camera.rotation.set(0, seated.yaw, 0, 'YXZ'); }
  if (first) toast(xr.on ? 'You’re sitting. Point at a TV to play or watch, grip picks things up from here. Push the left stick to stand up.' : 'You’re sitting. Click a TV to play or watch. Walk (W A S D) to stand up.', false, 5000);
}
function standUp() { const s = seated; seated = null; if (s && !xr.on) { camera.position.x = s.stand.x; camera.position.z = s.stand.z; } return s; }
const yaw = () => { const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); return e.y; };

// ============================================================ interaction
const ray = new THREE.Raycaster(); const REACH = 3.6; ray.far = REACH;
const _v1 = new THREE.Vector3(), _n = new THREE.Vector3();
let target = null; // { item, hit, normal }

function pick(origin, dir) { // screen centre, or a ray (a VR controller)
  if (origin) ray.set(origin, dir); else ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  ray.far = seated ? 7 : REACH; // from a seat you can reach things across the room
  const hits = ray.intersectObjects(rayTargets, true), sh = shelf.raycast(ray.ray, ray.far);
  for (const h of hits) {
    if (!h.object.visible || h.object.name === 'glass') continue;
    let o = h.object, vis = true; while (o) { if (!o.visible) vis = false; o = o.parent; } if (!vis) continue;
    const item = itemOf(h.object);
    if (item && item.held) continue;
    if (sh && sh.distance < h.distance) return shelfTarget(sh);
    const normal = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    return { item, hit: h, normal, part: h.object.name, seat: item ? null : seatOf(h.object) };
  }
  return sh ? shelfTarget(sh) : null;
}
const shelfTarget = (sh) => ({ item: sh.cart, hit: { object: sh.cart.labelMesh, point: sh.point, distance: sh.distance }, normal: new THREE.Vector3(-1, 0, 0), part: 'spine' });

function actionsFor(t) {
  const A = {}; // click, e, g
  const it = t?.item;
  if (held) {
    if (held.kind === 'cart' && it && (it.kind === 'console' || (it.kind === 'cart' && it.inConsole))) {
      const con = it.kind === 'console' ? it : it.inConsole;
      // a console with a "case" slot loads the game as soon as the case is set on top of it
      if (consoleAccepts(con.system, held.system)) A.click = con.m.slotType === 'case'
        ? [`Set on ${con.m.name} to play`, async () => { const c = held; held = null; if (con.on) await powerConsole(con, false); insertCart(con, c); powerConsole(con, true); }]
        : [`Insert into ${con.m.name}`, () => { const c = held; held = null; insertCart(con, c, true); }];
      else A.click = [`Doesn’t fit this console (${SYSTEMS[con.system].label})`, null];
    } else if (held.kind === 'record' && it && (it === turntable || it.onTurntable)) {
      A.click = turntable.record ? ['Turntable already has a record', null] : ['Put record on turntable', () => putOnTurntable(held)];
    } else if (held.kind === 'record' && it && it.kind === 'sleeve' && it.rec.id === held.rec.id && !it.hasRecord) {
      A.click = ['Slide back into sleeve', () => { const r = held; held = null; removeItem(r); it.hasRecord = true; markDirty(); }];
    } else if (held.kind === 'plug' && it && it.kind === 'tv') {
      const n = it.inputs.findIndex((x) => !x), input = n < 0 ? 0 : n;
      A.click = [`Plug into ${it.m.name} · AV ${input + 1}${n < 0 ? ' (replaces ' + it.inputs[0].m.name + ')' : ''}`, () => plugIn(held.console, it, input)];
    } else if (held.kind === 'plug') {
      A.click = ['Point at a TV to plug in', null];
    } else if (t && t.normal.y > 0.55) {
      A.click = ['Place', () => placeAt(held, t.hit.point, yaw() + heldRot)];
    }
    if (held.kind === 'gun') {
      const con = gunCon || tvs.map(onConsole).find((c) => c?.emu?.gun);
      A.title = 'Light gun' + (con ? ' · ' + con.cart.game.name : ' · start a light gun game, then aim at its TV');
      if (A.click?.[0] !== 'Place' || gunCon) A.click = gunCon ? ['Shoot', () => {}] : null;
      if (con) A.e = ['Start button', () => tapPad(con.emu, 3)];
      A.q = ['Put down (F)', () => returnOrDrop(held)];
      return A;
    }
    if (held.kind === 'remote') {
      const tv = remoteTV();
      A.title = 'TV remote' + (tv ? ` · ${tv.m.name} · ${sourceLabel(tv.source)}` : ' · point it at a TV');
      const press = (f) => () => { if (tv) { held.m.led.material.emissiveIntensity = 3; clearTimeout(held.blink); const m = held.m; held.blink = setTimeout(() => { m.led.material.emissiveIntensity = 0; }, 160); held.tv = lastTV = tv; f(tv); } };
      const step = (d) => press((x) => (x.source === SOURCE_OFF ? setTVSource(x, x.resume || SOURCE_AV) : cycleChannel(x, d, true)));
      A.click = ['Channel up', step(1)]; A.e = ['Channel down', step(-1)];
      A.g = [tv && tv.source === SOURCE_OFF ? 'TV on' : 'TV off', press((x) => setTVSource(x, x.source === SOURCE_OFF ? x.resume || SOURCE_AV : SOURCE_OFF))];
      A.q = ['Put back on the table', () => returnOrDrop(held)];
      return A;
    }
    if (held.kind === 'pad') {
      const con = held.console;
      A.title = `${con.m.name} · controller ${held.index + 1}` + (playingWith() ? ` · playing ${con.cart.game.name}` : con.on ? '' : ' · console is off');
      if (playingWith()) A.play = true;
      A.q = ['Put down (F)', () => returnOrDrop(held)];
      return A;
    }
    if (held.kind === 'console' && held.m.kind === 'handheld') {
      A.title = held.m.name + (held.cart ? ' · ' + held.cart.game.name : ' · no game');
      A.e = [held.on ? 'Power off' : 'Power on', () => powerConsole(held, !held.on)];
      if (playingWith()) A.play = true;
    }
    if (held.kind === 'plug') { A.title = `AV cable · ${held.console.m.name}`; A.q = ['Drop the plug', () => returnOrDrop(held)]; return A; }
    if (held.kind === 'cart' && ['cart', 'smallcart'].includes(SYSTEMS[held.system].media)) A.e = [blowing ? 'Blowing…' : 'Blow into the cartridge', blowing ? null : () => blowCart(held)];
    if (held.kind === 'sleeve' && held.hasRecord) A.e = ['Slide record out', () => takeRecordOut(held)];
    A.q = [held.kind === 'cart' && held.home ? 'Put back on shelf' : 'Drop', () => returnOrDrop(held)];
    return A;
  }
  if (!it) {
    if (t?.seat && seated?.seat !== t.seat) { A.title = t.seat.name; A.e = A.click = ['Sit here', () => takeSeat(t.seat, t.hit.point)]; }
    return A;
  }
  if (it.kind === 'remote') { A.title = 'TV remote'; A.click = ['Pick up remote', () => hold(it)]; return A; }
  if (it.kind === 'cart') {
    if (it.inConsole) { A.click = [(it.inConsole.m.slotType === 'case' ? 'Pick up ' : 'Eject ') + it.game.name, () => ejectCart(it.inConsole)]; A.e = [it.inConsole.on ? 'Power off' : 'Power on', () => powerConsole(it.inConsole, !it.inConsole.on)]; }
    else A.click = ['Pick up ' + it.game.name, () => { if (!it.labelState) loadLabel(it); hold(it); }];
  } else if (it.kind === 'console') {
    const kind = it.m.kind;
    const name = it.m.name + (it.cart ? ' · ' + it.cart.game.name : ' · empty');
    const power = ['Power ' + (it.on ? 'off' : 'on'), () => powerConsole(it, !it.on)];
    A.e = power;
    const lid = it.m.lid;
    if (t.part === 'power') A.click = power;
    else if (lid && (t.part === 'lid' || /open/i.test(t.part || ''))) { // hinged lid (Dreamcast): open/close by hand; opening it stops the game
      A.click = [lid.target ? 'Close lid' : 'Open lid', () => { if (!lid.target && it.on) powerConsole(it, false); lid.target = lid.target ? 0 : 1; }];
      if (lid.target && it.cart) A.e = ['Take disc out', () => ejectCart(it)];
    }
    else if (t.part === 'reset') A.click = ['Reset', () => resetConsole(it)];
    else if (kind === 'handheld') A.click = [it.on ? 'Pick up and play' : 'Pick up', () => hold(it)];
    else if (kind === 'cabinet') A.click = it.on ? ['Play', () => enterSit(it, 'play')] : power;
    else A.click = it.on && it.plug ? [seated ? 'Play' : 'Sit and play', () => enterSit(it.plug.tv, 'play')] : !it.on ? power : null;
    A.g = ['Move ' + (kind === 'handheld' ? 'handheld' : kind === 'cabinet' ? 'cabinet' : 'console'), () => hold(it)];
    A.title = name + (kind !== 'console' ? '' : it.plug ? ` → ${it.plug.tv.m.name} AV ${it.plug.input + 1}` : ' · not plugged in');
  } else if (it.kind === 'plug') {
    A.title = `AV cable · ${it.console.m.name}` + (it.console.plug ? ` (in ${it.console.plug.tv.m.name} AV ${it.console.plug.input + 1})` : '');
    A.click = [it.console.plug ? 'Unplug' : 'Pick up plug', () => hold(it)];
  } else if (it.kind === 'pad') {
    const con = it.console;
    A.title = `${con.m.name} · controller ${it.index + 1}` + (con.on && con.emu ? ' · pick up to play' : '');
    A.click = ['Pick up controller', () => hold(it)];
  } else if (it.kind === 'gun') {
    A.title = 'Light gun';
    A.click = ['Pick up light gun', () => hold(it)];
  } else if (it.kind === 'modem') {
    const tv = it.state === 'idle' ? tvUnder(it) : it.tv;
    A.title = 'Dial-up modem' + (tv ? ' · on ' + tv.m.name : ' · put it on top of a TV') + (it.state === 'dialing' ? ' · dialing…' : it.state === 'online' ? ' · connected' : '');
    A.e = A.click = it.state === 'online' ? ['Hang up', () => hangUp(it)] : it.state === 'dialing' ? ['Cancel dialing', () => hangUp(it)] : tv ? ['Dial up: put ' + tv.m.name + ' online', () => dialUp(it)] : ['Put it on top of a TV to go online', null];
    A.g = ['Move modem', () => hold(it)];
  } else if (it.kind === 'tv' && it.source === SOURCE_WEB && it.web) {
    lastTV = it;
    A.title = it.m.name + ' · Internet' + (it.web.title ? ' · ' + it.web.title : '');
    const p = t.hit && webTV.hitToPage(it, t.hit);
    A.click = p ? ['Click', () => webClickAt(it, t.hit)] : ['Sit and browse', () => enterSit(it, 'browse')];
    A.e = ['Sit and browse (mouse and keyboard)', () => enterSit(it, 'browse')];
    A.ch = true;
    A.g = ['Move TV', () => hold(it)];
  } else if (it.kind === 'tv') {
    lastTV = it;
    A.title = it.m.name + ' · ' + sourceLabel(it.source) + ((it.source.startsWith('ch:') || it.source.startsWith('show:')) && it.nowPlaying && !it.waiting ? ' · ' + it.nowPlaying : '');
    const con = onConsole(it);
    if (isAV(it.source) && con) A.e = A.click = [(seated ? 'Play ' : 'Sit and play ') + (con.cart?.game.name || ''), () => enterSit(it, 'play')];
    else if (it.source !== SOURCE_OFF) A.e = A.click = [seated ? 'Watch' : 'Sit and watch', () => enterSit(it, 'watch')];
    else A.e = A.click = ['Turn on', () => setTVSource(it, it.resume || SOURCE_AV)];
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
function actionsFree(t) { const h = held; held = null; try { return actionsFor(t); } finally { held = h; } } // what an empty hand can do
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
  if (A.play) parts.push(`<span class="k"><b>Arrows</b> move · <b>Z X A S</b> buttons · <b>Q W</b> shoulders · <b>Enter</b> start · <b>⇧</b> select · <b>F2/F4</b> save/load state · <b>F</b> put down</span>`);
  else if (held) parts.push(`<span class="k"><b>R</b> rotate</span>`);
  const html = parts.join(' ');
  if (h._last !== html) { h.innerHTML = html; h._last = html; }
  $('#crosshair').classList.toggle('hot', !!(A.click && A.click[1]));
}

// ============================================================ sit (play / watch)
let sit = null;
function enterSit(tv, kind) {
  if (held && (held === tv || held.kind === 'pad')) returnOrDrop(held);
  const scr = tv.m.screen;
  const center = scr.getWorldPosition(new THREE.Vector3());
  const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(scr.getWorldQuaternion(new THREE.Quaternion()));
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const h = Math.max(tv.m.sh, tv.m.sw / camera.aspect) * (tv.scale || 1);
  const dist = (h / 2) / Math.tan(fov / 2) * 1.18;
  const to = center.clone().addScaledVector(nrm, dist);
  const look = new THREE.Matrix4().lookAt(to, center, new THREE.Vector3(0, 1, 0));
  const q = new THREE.Quaternion().setFromRotationMatrix(look);
  const con = tv.kind === 'console' ? tv : onConsole(tv);
  if (seated && tv.kind === 'console') standUp(); // cabinets and handhelds aren't played from the couch
  else if (seated && !xr.on) { to.copy(seated.eye); q.setFromRotationMatrix(look.lookAt(to, center, new THREE.Vector3(0, 1, 0))); } // stay on the couch
  sit = { tv, kind, console: kind === 'play' ? con : null, from: camera.position.clone(), fromQ: camera.quaternion.clone(), to, toQ: q, t: 0 };
  controls.unlock();
  if (kind === 'play' && con?.emu) { con.emu.setGamepad(true); con.emu.setActive(true); }
  if (kind === 'play' && con?.native) toast('Click the RetroArch window to control the game. Press Esc here to stand up.');
  const hud = $('#sit-hud'); hud.hidden = false;
  if (kind === 'browse') { hud.textContent = 'Browsing on the TV · your mouse and keyboard go to the page · Esc to stand up'; renderWebBar(); webTV.refreshState(tv); return; }
  hud.textContent = kind === 'play'
    ? `Playing ${con?.cart?.game.name || ''} · ${con?.emu?.gun ? 'mouse aims, click shoots · ' : ''}keyboard or gamepad · ${con?.emu instanceof StreamedGame ? (con.emu.gun ? 'point off the screen to reload' + (con.emu.api === 'arcade' ? ' · Enter: coins and start' : '') : 'Enter: coins and start') : 'F2 save state · F4 load'} · Esc / F1 / Select+Start to stand up`
    : tv.source.startsWith('show:') ? `Watching ${sourceLabel(tv.source)} · Space pause · ←/→ seek · N/P next/prev episode · Esc stand up` : `Watching ${sourceLabel(tv.source)} · ↑/↓ or [ ] flip channels · Esc stand up`;
}
function exitSit() {
  if (!sit) return;
  if (sit.console?.emu) { sit.console.emu.setActive(false); sit.console.emu.setGamepad(false); }
  sit.back = true; sit.t = 0; $('#web-bar').hidden = true;
  [sit.to, sit.from] = [sit.from, sit.to]; [sit.toQ, sit.fromQ] = [sit.fromQ, sit.toQ];
  $('#sit-hud').hidden = true;
  renderer.domElement.focus();
}
function updateSit(dt) {
  if (!sit) return;
  if (xr.on) { if (sit.back) sit = null; return; } // in VR the head is yours: xr.js moves the room around you instead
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
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) { if (e.code === 'Escape') e.target.blur(); return; }
  if (e.code === 'Tab' && !(sit?.kind === 'browse')) { e.preventDefault(); toggleMenu(); return; }
  const pc = controls.isLocked ? playingWith() : null;
  if (pc) {
    if (e.code === 'F2') { e.preventDefault(); pc.emu.saveState(); return; }
    if (e.code === 'F4') { e.preventDefault(); pc.emu.loadState(); return; }
    if (e.code === 'KeyF') { if (held.kind === 'pad') returnOrDrop(held); else { const h = held; returnOrDrop(h); } return; }
    if (e.code === 'KeyE' && held.kind === 'console') { powerConsole(held, false); return; }
    const k = padKey(pc, e.code);
    if (k) { e.preventDefault(); if (!e.repeat) { pc.emu.input(k[0], k[1]); padDown.set(e.code, [pc.emu, k[0]]); } return; }
  }
  if (sit) {
    if (e.code === 'Escape') { exitSit(); return; }
    if (sit.kind === 'browse' && sit.tv.web) {
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'PageUp', 'PageDown'].includes(e.code)) e.preventDefault();
      webTV.send(sit.tv, { t: 'key', key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
      return;
    }
    if (sit.kind === 'watch') {
      const v = sit.tv.video;
      if (e.code === 'BracketRight') cycleChannel(sit.tv, 1);
      if (e.code === 'BracketLeft') cycleChannel(sit.tv, -1);
      if (v && sit.tv.source.startsWith('show:')) {
        if (e.code === 'Space') { v.paused ? v.play() : v.pause(); e.preventDefault(); }
        if (e.code === 'ArrowRight') v.currentTime += 15;
        if (e.code === 'ArrowLeft') v.currentTime -= 15;
      }
      if (sit.tv.source.startsWith('show:')) { if (e.code === 'KeyN') nextEpisode(sit.tv, 1); if (e.code === 'KeyP') nextEpisode(sit.tv, -1); }
      if (e.code === 'ArrowUp') cycleChannel(sit.tv, 1);
      if (e.code === 'ArrowDown') cycleChannel(sit.tv, -1);
    }
    return;
  }
  keys[e.code] = true;
  if (!controls.isLocked) return;
  const A = actionsFor(target);
  if (e.code === 'KeyE' && A.e?.[1] && !e.repeat) A.e[1]();
  if (e.code === 'KeyG' && A.g?.[1]) A.g[1]();
  if (e.code === 'KeyQ' && A.q?.[1]) A.q[1]();
  if (e.code === 'KeyR' && held) heldRot += Math.PI / 4;
  if (e.code === 'KeyC') crouch = !crouch;
  if (e.code === 'KeyL' && !e.repeat) cycleLights();
  if (e.code === 'KeyZ' && !e.repeat) undo();
  if (target?.item?.kind === 'tv' && !held) {
    if (e.code === 'BracketRight') cycleChannel(target.item, 1);
    if (e.code === 'BracketLeft') cycleChannel(target.item, -1);
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; const d = padDown.get(e.code); if (d) { d[0].input(d[1], 0); padDown.delete(e.code); } });
addEventListener('wheel', (e) => { if (held && controls.isLocked) heldRot += Math.sign(e.deltaY) * 0.2; }, { passive: true });
renderer.domElement.addEventListener('mousedown', (e) => {
  userInteracted = true;
  if (sit?.kind === 'browse') { if (e.button === 0 && sit.t >= 1) { const p = webPointFromMouse(e); if (p) { webTV.send(sit.tv, { t: 'move', ...p }); webTV.send(sit.tv, { t: 'down', ...p }); } } return; }
  if (sit) { if (sit.console?.emu) sit.console.emu.setActive(true); return; }
  if (!controls.isLocked) { if ($('#menu').hidden) controls.lock(); return; }
  if (e.button !== 0) return;
  const A = actionsFor(target);
  if (A.click?.[1]) A.click[1]();
});
controls.addEventListener('unlock', () => { if (!sit && $('#menu').hidden) showStart(true); });
controls.addEventListener('lock', () => { $('#start').hidden = true; userInteracted = true; together.enter({ inside: true }); doContinue(); });
function showStart(v) { $('#start').hidden = !v; if (v) { renderContinue(); renderQuick(); $('#enter').textContent = 'Resume'; } }
$('#enter').addEventListener('click', () => { userInteracted = true; controls.lock(); });

// ============================================================ movement
const vel = new THREE.Vector3();
function move(dt) {
  if (!controls.isLocked || sit) return;
  if (playingWith()) { vel.set(0, 0, 0); return; }
  if (seated) { // look around; walking gets you up
    if (!['KeyW', 'KeyA', 'KeyS', 'KeyD'].some((k) => keys[k])) return;
    standUp();
  }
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
  const out = { v: 1, savedAt: Date.now(), items: [] };
  for (const it of items) {
    if (it.held && it !== held) continue;
    const o = { key: it.key, kind: it.kind };
    const g = it.group;
    if (!it.inConsole && !it.onTurntable && g.parent === scene && !it.held) { o.pos = g.position.toArray().map((n) => +n.toFixed(4)); o.rotY = +g.rotation.y.toFixed(4); }
    else if (it === held && !sit && !(it.kind === 'cart' && it.home)) { o.pos = [+camera.position.x.toFixed(4), +groundAt(camera.position).toFixed(4), +camera.position.z.toFixed(4)]; o.rotY = 0; } // in hand: drop it where you stand (shelved carts just go back to their shelf)
    if (it.kind === 'modem' && !o.pos && g.parent?.userData.item?.kind === 'tv') { o.pos = g.getWorldPosition(new THREE.Vector3()).toArray().map((n) => +n.toFixed(4)); o.rotY = 0; } // on a TV that's being carried
    if (it.kind === 'cart' && it.offShelf && !it.home && !g.visible && !it.inConsole) continue; // didn't fit on the shelves and never taken out
    if (it.kind === 'tv') { const s = it.source === SOURCE_OFF ? it.resume || SOURCE_OFF : it.source; o.model = it.model; if (it.scale !== 1) o.scale = +it.scale.toFixed(3); o.source = s; o.filter = it.filter; o.sourceName = s.startsWith('ch:') ? channels[+s.slice(3)]?.name : s.startsWith('show:') ? shows[+s.slice(5)]?.name : null; }
    if (it.kind === 'console') { o.system = it.system; o.cart = it.cart?.key || null; o.plug = it.plug ? { tv: it.plug.tv.key, input: it.plug.input } : null; }
    if (it.kind === 'plug' && it.console.plug) continue;
    if (it.kind === 'sleeve') { o.rec = { ...it.rec, _started: undefined }; o.hasRecord = it.hasRecord; }
    if (it.kind === 'record') { o.rec = it.rec; o.onTurntable = !!it.onTurntable; }
    if (it.kind === 'cart' && !o.pos && !it.inConsole) continue;
    if (it.kind === 'cart' && it.home && o.pos && it.home.pos.distanceTo(g.position) < 0.001) continue;
    out.items.push(o);
  }
  return out;
}
// Every room keeps its own arrangement: the classic one under the original name, each era under its id.
const roomId = () => activeRoomStyle()?.id || '';
const localKey = () => 'retroden.room' + (roomId() ? ':' + roomId() : '');
const stateUrl = () => '/api/state' + (roomId() ? '?room=' + encodeURIComponent(roomId()) : '');
const helperRooms = () => helper.ok && (!roomId() || (helper.status?.features || []).includes('rooms')); // an older helper only knows one room
async function save() {
  dirty = false; if (together.visited) return; // the room belongs to the player you joined: they save it
  const s = serialize();
  localStorage.setItem(localKey(), JSON.stringify(s));
  if (helperRooms()) helper.post(stateUrl(), s).then((r) => { if (!r?.ok) markDirty(); }, markDirty); // retry next tick
}
setInterval(() => { if (dirty) save(); }, 4000);
addEventListener('beforeunload', () => {
  if (!dirty || together.visited) return;
  const s = JSON.stringify(serialize());
  localStorage.setItem(localKey(), s);
  if (helper.mac && helperRooms() && navigator.sendBeacon) navigator.sendBeacon(helper.base + stateUrl(), new Blob([s], { type: 'text/plain' })); // text/plain: no preflight
});

async function loadState() { // newest of the helper's copy and this browser's
  const h = helperRooms() ? await helper.get(stateUrl()).catch(() => null) : null;
  let l = null; try { l = JSON.parse(localStorage.getItem(localKey()) || 'null'); } catch {}
  const ok = (x) => x && Array.isArray(x.items);
  const st = ok(h) && ok(l) ? ((l.savedAt || 0) > (h.savedAt || 0) ? l : h) : ok(h) ? h : ok(l) ? l : null;
  if (st) for (const o of st.items) for (const k of ['key', 'cart', 'in']) if (typeof o[k] === 'string') o[k] = renamedKey(o[k]);
  return st;
}
/** A game renamed in the library since (helper's .renamed.json): its old key in rooms, recents and play time → the new one. */
function renamedKey(k) {
  const map = library?.renamed, m = map && /^cart:(.*?)(#\d+)?$/.exec(k);
  return m && map[m[1]] ? 'cart:' + map[m[1]] + (m[2] || '') : k;
}
function followRenames() {
  if (!library?.renamed || !Object.keys(library.renamed).length) return;
  const was = JSON.stringify([recent, [...favs], lastGame, times]);
  recent = [...new Set(recent.map(renamedKey))]; favs = new Set([...favs].map(renamedKey)); if (lastGame?.key) lastGame.key = renamedKey(lastGame.key);
  for (const k of Object.keys(times)) { const n = renamedKey(k); if (n !== k) { times[n] = (times[n] || 0) + times[k]; delete times[k]; } }
  if (JSON.stringify([recent, [...favs], lastGame, times]) !== was) { keep('recent', recent); keep('favs', [...favs]); keep('last', lastGame); keep('time', times); }
}

// ============================================================ default layout
// the coffee table, seen from the seat in front of it: which way that side faces, and a spot on it (right, towards you)
const coffeeTurn = () => { const a = rad(L.coffee[2]), s = seats[0]?.obj.position; return s && (s.x - L.coffee[0]) * Math.sin(a) + (s.z - L.coffee[1]) * Math.cos(a) < 0 ? a + Math.PI : a; };
const onCoffee = (r, f) => { const a = coffeeTurn(); return [L.coffee[0] + Math.cos(a) * r + Math.sin(a) * f, L.coffee[1] - Math.sin(a) * r + Math.cos(a) * f]; };
async function buildWorld() {
  scene.updateMatrixWorld(true); // furniture positions, for placing controllers and plugs
  const state = await loadState();
  const saved = new Map((state?.items || []).map((o) => [o.key, o]));

  const CONSOLE_SPOTS = L.consoles.map(([x, y, z, r]) => [x, y, z, rad(r)]);
  L.tvs.forEach(([model, x, y, z, r]) => { const tv = createTV(model, `tv:${model}:default`); at(tv.group, x, y, z, rad(r)); });

  // library -> carts
  for (const s of library.systems) {
    const system = systemForFolder(s.folder, s.games[0]?.ext);
    if (!system) { toast(`Unknown system folder "${s.folder}" — rename it (e.g. NES, SNES, N64, Genesis, PS1).`, true, 7000); continue; }
    let list = s.games;
    if (system === 'arcade') { // short zip names → titles; BIOS zips aren't games
      await ARC.loadArcade(); const a = ARC.sortArcade(list); list = a.games;
      for (const [id, g] of a.zips) { g.url = helper.file('games', g.file); arcadeZips.set(id, g); }
    }
    for (const g of list) {
      g.url = helper.file('games', g.file);
      const c = createCart(g, system);
      addSpine(c);
      games.push(c);
    }
  }
  shelveLibrary();
  if (games.some((c) => c.gun?.gun)) { // a gun to pick up (the light gun room has two on its counter)
    const spots = L.guns || [[L.coffee[0] + 0.08, 0.42, L.coffee[1] + 0.05, 25]];
    spots.forEach(([x, y, z, r], i) => { const g = createGun('gun:' + (i + 1)); at(g.group, x, groundAt(_v1.set(x, y, z)), z, rad(r)); });
  }

  { // the TV remote, on the coffee table
    const [x, z, t] = L.remote ? [L.remote[0], L.remote[1], rad(L.remote[2])] : [...onCoffee(0.36, 0.1), coffeeTurn() + 0.3], p = new THREE.Vector3(x, 0.42, z);
    const r = createRemote('remote:1'); p.y = groundAt(p); at(r.group, p.x, p.y, p.z, t); r.home = { pos: p, rotY: t };
  }

  // consoles: one per system you own (most games first), next to the TVs
  const counts = {};
  for (const c of games) if (!inRange() || c.gun) counts[c.system] = (counts[c.system] || 0) + 1;
  const sysOrder = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (!sysOrder.length) sysOrder.push('nes', 'snes', 'genesis');
  const extraSpots = [];
  for (let i = 0; i < 10; i++) extraSpots.push([L.coffee[0] - 0.8 + (i % 5) * 0.4 - (L === layoutFor(null) ? 0.8 : 0), 0.42, L.coffee[1] - 0.1 + Math.floor(i / 5) * 0.2, 0]);
  const kindOf = (s) => HW.HARDWARE[s]?.kind || 'console';
  let ci = 0, hi = 0, oi = 0, ai = 0;
  const takenPos = (state?.items || []).filter((o) => o.kind === 'console' && o.pos).map((o) => o.pos);
  const wanted = sysOrder.flatMap((s) => (s === 'arcade' ? [[s, `console:${s}:tv`], [s, `console:${s}:default`]] : [[s, `console:${s}:default`]])); // arcade: a box for a TV and a cabinet
  for (const [system, key] of wanted) {
    const kind = key.endsWith(':tv') ? 'console' : kindOf(system), fresh = !saved.has(key);
    // a new console skips spots saved consoles occupy; if every spot is taken it still gets the first one it skipped
    const pick = (next) => { let s, first; do { s = next(); first = first || s; } while (s && fresh && takenPos.some((p) => Math.hypot(p[0] - s[0], p[2] - s[2]) < 0.4)); return s || first; };
    const spot = kind === 'handheld' ? pick(() => (hi < 5 ? extraSpots[hi++] : extraSpots[5 + oi++])) : key.endsWith(':tv') && ci >= CONSOLE_SPOTS.length ? [onCoffee(-0.36, 0)[0], 0.42, onCoffee(-0.36, 0)[1], coffeeTurn()] : kind === 'cabinet' && !L.cabinets.length ? null : kind === 'cabinet' ? (([x, z, r]) => [x, 0, z, rad(r)])(L.cabinets[ai % L.cabinets.length]) : pick(() => (ci < CONSOLE_SPOTS.length ? CONSOLE_SPOTS[ci++] : extraSpots[5 + oi++]));
    if (kind === 'cabinet') ai++;
    if (!spot) continue;
    const con = createConsole(system, key);
    at(con.group, spot[0], groundAt(_v1.set(spot[0], spot[1], spot[2])), spot[2], spot[3]); // sit on whatever is really there
    con.group.updateMatrixWorld(true);
    if (con.plugItem) { dropPlug(con); homePads(con, true); }
  }

  // apply saved state
  if (state) {
    for (const o of state.items) {
      let it = items.find((x) => x.key === o.key);
      if (!it) {
        if (o.kind === 'tv') it = createTV(o.model, o.key);
        else if (o.kind === 'console') { it = createConsole(o.system, o.key); it.group.position.fromArray(o.pos || [0, 0, 0]); it.group.updateMatrixWorld(true); if (it.plugItem) { dropPlug(it); homePads(it, true); } }
        else if (o.kind === 'sleeve') { it = await createSleeve(o.rec, o.key); it.hasRecord = o.hasRecord; }
        else if (o.kind === 'record') it = createRecord(o.rec);
        else if (o.kind === 'modem') it = createModem(o.key);
        else continue;
      }
      if (it.kind === 'tv' && o.scale) setTVScale(it, o.scale);
      if (o.pos) {
        it.group.position.fromArray(o.pos); it.group.rotation.set(0, o.rotY || 0, 0); it.group.visible = true;
        const [px, py, pz] = o.pos;
        if (py > 0.05 && hiddenTops.some(([x0, x1, z0, z1]) => px > x0 && px < x1 && pz > z0 && pz < z1)) it.group.position.y = groundAt(it.group.position);
        it.group.updateMatrixWorld(true);
      }
      if (it.kind === 'pad') it.placed = true;
      if (it.kind === 'tv' && o.source) { it._savedSource = o.source; it._savedName = o.sourceName; if (o.filter) { it.filter = o.filter; applyTVFilter(it); } }
      if (it.kind === 'record' && o.onTurntable) putOnTurntable(it);
    }
    for (const o of state.items) if (o.kind === 'console' && o.cart) {
      const con = items.find((x) => x.key === o.key), cart = items.find((x) => x.key === o.cart);
      if (con && cart && !cart.inConsole) insertCart(con, cart);
    }
  }
  // auto-insert a game into each empty default console (EmuVR-style ready-to-play)
  for (const con of items.filter((i) => i.kind === 'console' && !i.cart && !saved.has(i.key))) {
    const cart = games.find((g) => g.system === con.system && !g.inConsole && !saved.has(g.key) && (!inRange() || g.gun));
    if (cart) insertCart(con, cart);
  }
  // cables: restore saved plugs, plug default consoles into the nearest free input
  for (const con of items.filter((i) => i.kind === 'console' && i.plugItem)) {
    const o = saved.get(con.key);
    if (o && o.plug) { const tv = tvs.find((x) => x.key === o.plug.tv); if (tv && tv.inputs[o.plug.input] === null) plugIn(con, tv, o.plug.input); else autoPlug(con); }
    else if (!o || o.plug === undefined) con.key.endsWith(':tv') ? plugAnywhere(con) : autoPlug(con);
    // a controller the saved room doesn't know (e.g. a package added ports): lay them all out again so they don't overlap
    if (o) { homePads(con, con.pads.some((p) => !saved.has(p.key))); if (!con.plug && !saved.has(con.plugItem.key)) dropPlug(con); }
  }
  // a dial-up modem on top of each built-in TV (except the flat panel)
  for (const tv of tvs.filter((t) => /:default$/.test(t.key) && t.model !== 'panel16')) {
    const key = 'modem:' + tv.key;
    // left floating (its TV was moved before modems went along with them): back on top of its TV
    const old = modems.find((m) => m.key === key);
    if (old && !tvUnder(old) && (!saved.get(key)?.pos || old.group.position.y - groundAt(old.group.position) > 0.05)) putOnTV(old, tv);
    if (items.some((i) => i.key === key) || saved.has(key)) continue;
    putOnTV(createModem(key), tv);
  }
  for (const md of modems) { const tv = tvUnder(md); if (tv) modemToFront(md, tv); }
  for (const tv of tvs) {
    let src = tv._savedSource;
    if (src && tv._savedName) {
      if (src.startsWith('ch:')) { const i = channels.findIndex((c) => c.name === tv._savedName); src = i >= 0 ? 'ch:' + i : null; }
      else if (src.startsWith('show:')) { const i = shows.findIndex((c) => c.name === tv._savedName); src = i >= 0 ? 'show:' + i : null; }
    }
    if (src === 'av') src = SOURCE_AV;
    if (isAV(src) && avIdx(src) >= tv.inputs.length) src = SOURCE_AV;
    const hasConsole = consolesFor(tv).some((c) => c.cart);
    if (!src && hasConsole) src = 'av:' + tv.inputs.findIndex((c) => c && c.cart);
    // every TV starts switched off; this is what it comes on with when you turn it on
    if (src && (isAV(src) || src.startsWith('ch:') || src.startsWith('show:'))) tv.resume = src;
    else if (!hasConsole && channels.length) tv.resume = 'ch:' + (tvs.indexOf(tv) % channels.length);
    else tv.resume = SOURCE_AV;
    setTVSource(tv, SOURCE_OFF, { force: true });
  }
  // the library on the shelves: batched. Games that didn't fit wait outside the scene.
  const atHome = (c) => c.home && !c.faceOut && !c.inConsole && !c.held && c.group.parent === scene && c.group.position.distanceTo(c.home.pos) < 0.001;
  shelf.build(games.filter(atHome), (c) => c.home.bay);
  for (const c of games) if (c.offShelf && !c.inConsole && !c.group.visible) shelf.stash(c);
  rebuildTargets();
}

// ============================================================ drag & drop ROMs (no helper needed)
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  if (files.some((f) => /\.(zip|7z)$/i.test(f.name))) await ARC.loadArcade();
  for (const f of files) {
    const ext = f.name.split('.').pop().toLowerCase();
    const system = systemForExt(ext);
    if (!system) { toast(`Don’t know which system “${f.name}” is for.`, true); continue; }
    const g = { name: f.name.replace(/\.[^.]+$/, ''), ext, url: URL.createObjectURL(f), file: null };
    if (system === 'arcade') {
      g.rom = ARC.romId(f.name); arcadeZips.set(g.rom, g); g.name = ARC.title(g.rom) || g.name;
      if (ARC.isBoard(g.rom)) { toast(`${f.name} is ready for the arcade games that need it (this session only).`); continue; }
    }
    const c = createCart(g, system); addSpine(c); games.push(c);
    const dp = new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.42, 0.55); dp.y = groundAt(dp);
    placeAt(c, dp, Math.PI);
    loadLabel(c);
    toast(`${g.name} added to the room, in the middle (this session only).`);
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
  if (tab === 'live') renderLive();
  if (tab === 'records') renderRecords();
  if (tab === 'spawn') renderSpawn();
  if (tab === 'settings') renderSettings();
}

// ---- recently played, favourites, and the game to carry on with. Kept on this device.
const kept = (k, d) => { try { return JSON.parse(localStorage.getItem('retroden.' + k)) ?? d; } catch { return d; } }, keep = (k, v) => localStorage.setItem('retroden.' + k, JSON.stringify(v));
let recent = kept('recent', []), favs = new Set(kept('favs', [])), lastGame = kept('last', null);
function noteGame(con) {
  const c = con.cart; recent = [c.key, ...recent.filter((k) => k !== c.key)].slice(0, 30); keep('recent', recent);
  lastGame = { key: c.key, con: con.key, gun: !!con.wantGun, room: roomId() }; keep('last', lastGame);
}
const recentGames = () => recent.map((k) => games.find((g) => g.key === k)).filter(Boolean);
const isFav = (c) => favs.has(c.key);
function toggleFav(c) { favs.has(c.key) ? favs.delete(c.key) : favs.add(c.key); keep('favs', [...favs]); }
// ---- how long each game has been played, on this device
const times = kept('time', {}); let timeAt = 0;
function countTime(now) {
  if (now - timeAt < 10000) return; const went = Math.min(15, (now - timeAt) / 1000); timeAt = now;
  const con = playingWith() || (sit?.kind === 'play' ? sit.console : null); if (!con?.on || !con.emu || !con.cart) return;
  times[con.cart.key] = Math.round((times[con.cart.key] || 0) + went); keep('time', times);
}
function played(c) { const m = Math.floor((times[c.key] || 0) / 60); return m < 1 ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }
// ---- a random game: something you haven't just played, if there is one
function surprise(list, gun = false) {
  const can = list.filter((c) => !(SYSTEMS[c.system]?.nativeOnly && helper.drive)), fresh = can.filter((c) => !recent.includes(c.key)), from = fresh.length ? fresh : can;
  if (!from.length) return toast('No games to pick from.', true);
  const c = from[Math.floor(Math.random() * from.length)]; toast(`Tonight: ${c.game.name.replace(/\s*[([].*$/, '')} (${SYSTEMS[c.system]?.label || c.system})`); return quickPlay(c, gun);
}
// ---- the saved states of a game (kept by emu.html): slot → when
const stateTimes = new Map();
async function findStates(cart) {
  const base = 'https://retroden.invalid/state/' + encodeURIComponent(`${cart.system}-${cart.game.name}`), out = {};
  try { const c = await caches.open('retroden-saves-v1'); for (const s of [1, 2, 3, 'auto', 'before']) { const r = await c.match(base + (s === 1 ? '' : '/' + s)); if (r) out[s] = +(r.headers.get('x-at') || 0); } } catch {}
  stateTimes.set(cart.key, out); return out;
}
const when = (t) => { if (!t) return 'Saved'; const d = new Date(t), hm = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? hm : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + hm; };
let carryOn = null; // what Continue still has to do once you're in the room
async function renderContinue() {
  const el = $('#continue'), cart = lastGame && games.find((g) => g.key === lastGame.key); if (!el) return;
  el.hidden = !cart || playing_(cart); if (el.hidden) return;
  const name = cart.game.name.replace(/\s*[([].*$/, '');
  const saved = Object.keys(await findStates(cart)).length > 0;
  el.innerHTML = `<button data-c="0">Continue ${esc(name)}</button>${saved ? ' <button data-c="1">…where you left off</button>' : ''}`;
  el.querySelectorAll('button').forEach((b) => { b.onclick = () => { carryOn = { state: b.dataset.c === '1', at: Date.now() }; userInteracted = true; const vr = $('#enter-vr'); if (vr && !vr.hidden) vr.click(); else controls.lock(); }; });
}
const playing_ = (cart) => !!cart.inConsole?.on;
async function doContinue() {
  const c = carryOn; carryOn = null; if (!c || Date.now() - c.at > 30000) return;
  const cart = games.find((g) => g.key === lastGame?.key); if (!cart) return;
  const con = lastGame.room === roomId() && items.find((i) => i.key === lastGame.con && consoleAccepts(i.system, cart.system));
  await quickPlay(cart, lastGame.gun, con || null);
  if (!c.state) return;
  for (let i = 0; i < 80; i++) { const e = cart.inConsole?.emu; if (e?.canvas) { setTimeout(() => e.loadState('last'), 1500); return; } await new Promise((r) => setTimeout(r, 250)); }
}

function renderLibrary() {
  const sel = $('#lib-system');
  const sysIds = [...new Set(games.map((g) => g.system))];
  if (sel.options.length !== sysIds.length + 4) sel.innerHTML = '<option value="">All systems</option><option value="recent">Recently played</option><option value="favs">★ Favourites</option><option value="gun">Light gun games</option>' + sysIds.map((s) => `<option value="${s}">${esc(SYSTEMS[s].label)}</option>`).join('');
  const q = $('#lib-search').value.toLowerCase(), sv = sel.value;
  const lately = !sv && !q ? recentGames().slice(0, 5) : [], first = new Set(lately); // All, not searching: the last 5 you played come first
  const list = (sv === 'recent' ? recentGames() : [...lately, ...games.filter((g) => !first.has(g))]).filter((g) => (!sv || sv === 'recent' || (sv === 'favs' ? isFav(g) : sv === 'gun' ? g.gun : g.system === sv)) && g.game.name.toLowerCase().includes(q)).slice(0, 300);
  const offBtn = (g) => {
    const f = g.game.file; if (!f || SYSTEMS[g.system].nativeOnly) return '';
    if (downloading.has(f)) return `<span class="tag" data-prog="${esc(f)}">${Math.round(downloading.get(f) * 100)}%</span>`;
    return offline.has(f) ? `<button data-unoff="${esc(g.key)}" title="Stored in this browser. Click to remove.">✓ Offline</button>` : `<button data-off="${esc(g.key)}" title="Download into this browser so it loads instantly">Save offline</button>`;
  };
  $('#lib-list').innerHTML = list.length ? list.map((g) => `<div class="item"><div class="grow"><div class="name">${esc(g.game.name)}</div><div class="meta">${esc(g.game.file || 'dropped file')}${SYSTEMS[g.system].nativeOnly ? ' · runs in native Dolphin/RetroArch' : ''}${played(g) ? ` · ${played(g)} played` : ''}</div></div><span class="tag">${esc(SYSTEMS[g.system].label)}</span>${offBtn(g)}<button data-fav="${esc(g.key)}" title="Favourite">${isFav(g) ? '★' : '☆'}</button><button data-hold="${esc(g.key)}">Hold</button><button class="pri" data-play="${esc(g.key)}">Play</button></div>`).join('')
    : `<p class="meta">${helper.ok ? 'No games found. Put ROMs in your Drive folder: <b>' + esc(helper.status?.config.gamesDir) + '</b>/&lt;System&gt;/' : 'Start the helper to load your Drive library, or drag ROM files onto this window.'}</p>`;
  $('#lib-list').querySelectorAll('[data-hold]').forEach((b) => b.onclick = () => { const c = games.find((x) => x.key === b.dataset.hold); if (c.inConsole) ejectCart(c.inConsole, false); c.group.visible = true; loadLabel(c); hold(c); toggleMenu(false); });
  $('#lib-list').querySelectorAll('[data-fav]').forEach((b) => b.onclick = () => { toggleFav(games.find((x) => x.key === b.dataset.fav)); renderLibrary(); });
  $('#lib-list').querySelectorAll('[data-play]').forEach((b) => b.onclick = () => quickPlay(games.find((x) => x.key === b.dataset.play), sv === 'gun'));
  $('#lib-list').querySelectorAll('[data-off]').forEach((b) => b.onclick = () => saveOffline(games.find((x) => x.key === b.dataset.off).game));
  $('#lib-list').querySelectorAll('[data-unoff]').forEach((b) => b.onclick = async () => { await removeOffline(games.find((x) => x.key === b.dataset.unoff).game); renderLibrary(); });
  navigator.storage?.estimate?.().then((e) => { const el = $('#lib-storage'); if (el) el.textContent = `Offline storage: ${(e.usage / 1e6).toFixed(0)} MB used of ${(e.quota / 1e9).toFixed(0)} GB`; });
}
$('#lib-dice').onclick = () => { const q = $('#lib-search').value.toLowerCase(), sv = $('#lib-system').value; surprise((sv === 'recent' ? recentGames() : games).filter((g) => (!sv || sv === 'recent' || (sv === 'favs' ? isFav(g) : sv === 'gun' ? g.gun : g.system === sv)) && g.game.name.toLowerCase().includes(q)), sv === 'gun'); };
$('#lib-search').oninput = renderLibrary; $('#lib-system').onchange = renderLibrary;

async function quickPlay(cart, wantGun = false, where = null) {
  const ok = (i) => i.kind === 'console' && consoleAccepts(i.system, cart.system);
  const big = cart.gun || seated; // arcade: gun games, and anything you play from the couch, go on a TV; the rest on the cabinet
  let con = where || items.find((i) => ok(i) && (i.m.kind === 'cabinet' ? !big : i.plug || i.m.kind !== 'console')) || items.find((i) => ok(i) && (i.plug || i.m.kind !== 'console')) || items.find(ok);
  if (!con) {
    con = createConsole(cart.system);
    const p = camera.position.clone().add(new THREE.Vector3(0, 0, -0.8).applyQuaternion(camera.quaternion)); p.y = groundAt(p);
    placeAt(con, p, yaw());
  }
  if (cart.inConsole && cart.inConsole !== con) ejectCart(cart.inConsole, false);
  if (held === cart) held = null;
  cart.group.visible = true; loadLabel(cart);
  if (con.cart !== cart || (wantGun && con.emu && !con.emu.gun && cart.gun)) { if (con.on) await powerConsole(con, false); if (con.cart !== cart) insertCart(con, cart); }
  con.wantGun = wantGun; if (con.on) noteGame(con);
  if (con.m.kind === 'console') plugAnywhere(con, true);
  $('#menu').hidden = true;
  const go = () => {
    if (con.m.kind === 'handheld' || con.m.kind === 'cabinet') enterSit(con, 'play');
    else if (con.plug) enterSit(con.plug.tv, 'play');
    else toast(`${con.m.name} is on, but its AV cable isn't plugged into a TV.`);
  };
  if (!con.on) powerConsole(con, true).then(go); else go();
}

function watchTarget() { return lastTV || tvs.reduce((b, t) => (!b || t.group.position.distanceTo(camera.position) < b.group.position.distanceTo(camera.position) ? t : b), null); }
function sitAt(tv) { $('#menu').hidden = true; const con = onConsole(tv); enterSit(tv, con ? 'play' : 'watch'); }

function renderTVs() {
  const filt = (tv) => `<select data-filter="${tvs.indexOf(tv)}"><option value="default" ${tv.filter === 'default' ? 'selected' : ''}>Look: room default</option>${Object.entries(M.TV_FILTERS).map(([k, f]) => `<option value="${k}" ${tv.filter === k ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`;
  $('#tv-list').innerHTML = tvs.map((tv, i) => {
    const opts = [...tvSources(tv), ...shows.map((s, k) => 'show:' + k)].map((s) => `<option value="${s}" ${s === tv.source ? 'selected' : ''}>${esc(sourceLabel(s))}</option>`).join('');
    const sh = tv.source.startsWith('show:') ? shows[+tv.source.slice(5)] : null;
    const eps = sh && sh.items.length ? `<select data-ep="${i}">${sh.items.map((it, k) => `<option value="${k}" ${k === tv.epIdx ? 'selected' : ''}>${esc(it.title)}</option>`).join('')}</select>` : '';
    const cons = tv.inputs.map((c, k) => `AV${k + 1}: ${c ? c.m.name + (c.cart ? ' (' + c.cart.game.name + ')' : '') + (c.on ? ' · ON' : '') : 'empty'}`).join(' · ');
    const now = tv.nowPlaying && !isAV(tv.source) && tv.source !== SOURCE_OFF ? ` · now: ${esc(tv.nowPlaying)}` : '';
    return `<div class="tvrow"><div class="top"><b>${esc(tv.m.name)}</b><select data-src="${i}">${opts}</select>${filt(tv)}<button data-watch="${i}">Sit here</button></div>${eps}<div class="meta">${esc(cons)}${now}</div></div>`;
  }).join('');
  $('#tv-list').querySelectorAll('[data-src]').forEach((s) => s.onchange = () => { setTVSource(tvs[+s.dataset.src], s.value); setTimeout(renderTVs, 50); });
  $('#tv-list').querySelectorAll('[data-filter]').forEach((s) => s.onchange = () => { const tv = tvs[+s.dataset.filter]; tv.filter = s.value; applyTVFilter(tv); markDirty(); });
  $('#tv-list').querySelectorAll('[data-ep]').forEach((s) => s.onchange = () => { const tv = tvs[+s.dataset.ep]; saveShowProgress(tv); playShow(tv, +tv.source.slice(5), +s.value); });
  $('#tv-list').querySelectorAll('[data-watch]').forEach((b) => b.onclick = () => sitAt(tvs[+b.dataset.watch]));
}

// ---- Live TV guide + channel / show manager
function renderLive() {
  const tv = watchTarget();
  const now = Date.now();
  const rows = channels.map((ch, i) => {
    const ok = ch.items.filter((x) => !x.bad);
    const slot = ok.length ? liveSlot({ name: ch.name, items: ok }, now) : null;
    const what = ch.loading ? 'Tuning…' : slot ? `${esc(slot.item.title)} <span class="meta">· ${fmtTime(slot.remaining)} left</span>` : ch.kind === 'ia' ? '<span class="meta">No videos found</span>' : '';
    const tag = ch.kind === 'drive' ? 'Drive' : ch.fromDrive ? 'Drive list · Archive' : 'Internet Archive';
    return `<div class="item"><b style="width:44px;color:#4dff6a;font-family:monospace">${chNum(i)}</b><div class="grow"><div class="name">${esc(ch.name)} <span class="tag">${tag}</span></div><div class="meta name">${what}</div></div>${ch.custom ? `<button data-rm="${i}" title="Remove channel">✕</button>` : ''}<button class="pri" data-tune="${i}">Watch</button></div>`;
  }).join('');
  const showRows = shows.map((s, i) => `<div class="item"><div class="grow"><div class="name">${esc(s.name)} <span class="tag">${s.kind === 'drive' ? 'Drive' : 'Internet Archive'}</span></div><div class="meta">${s.items.length ? s.items.length + ' episodes' : s.kind === 'ia' ? 'loads when you watch' : ''}</div></div>${s.custom ? `<button data-rmshow="${i}">✕</button>` : ''}<button class="pri" data-show="${i}">Watch</button></div>`).join('');
  const missing = IA_PRESETS.filter((p) => !(settings.iaChannels || []).some((c) => c.name === p.name));
  $('#live').innerHTML = `
    <p class="meta">Live channels run off the clock: flip to one and you land mid-show, like real TV. Nothing needs to stay running except the helper, which relays Internet Archive video to the TVs.${helper.mac ? '' : ' <b style="color:#f88">The helper isn\'t connected, so Archive channels show static.</b>'} “Watch” tunes <b>${esc(tv ? tv.m.name : 'a TV')}</b>.</p>
    <h3 class="sec">Guide</h3><div class="list">${rows || '<p class="meta">No channels yet.</p>'}</div>
    <h3 class="sec">Add a live channel</h3>
    <div class="set">
      <label>Channel name<input id="ch-name" placeholder="Saturday Morning"></label>
      <label>Internet Archive sources, one per line: an archive.org link, an item id, <code style="display:inline;padding:0 4px">collection:classic_tv</code>, or <code style="display:inline;padding:0 4px">search:popeye</code><textarea id="ch-src" rows="3" placeholder="https://archive.org/details/...\ncollection:classic_cartoons\nsearch:80s commercials"></textarea></label>
      <div class="row"><button class="pri" id="ch-add">Add channel</button>${missing.map((p) => `<button data-preset="${esc(p.name)}">+ ${esc(p.name)}</button>`).join('')}</div>
      <p class="meta">You can also keep channels on Drive: <b>Channels/&lt;Name&gt;/</b> with videos, or <b>Channels/&lt;Name&gt;.txt</b> with Archive links, one per line.</p>
    </div>
    <h3 class="sec">On demand</h3><div class="list">${showRows || '<p class="meta">Put shows in your Drive <b>Shows/&lt;Show Name&gt;/</b> folder, or add one from the Archive below.</p>'}</div>
    <div class="set" style="margin-top:10px">
      <div class="row"><input id="sh-name" placeholder="Show name"><input id="sh-src" placeholder="archive.org link or item id with the episodes"><button id="sh-add">Add show</button></div>
    </div>`;
  const B = (sel, fn) => $('#live').querySelectorAll(sel).forEach((b) => b.onclick = () => fn(b));
  B('[data-tune]', (b) => { const t = watchTarget(); if (!t) return; setTVSource(t, 'ch:' + b.dataset.tune); sitAt(t); });
  B('[data-show]', (b) => { const t = watchTarget(); if (!t) return; setTVSource(t, 'show:' + b.dataset.show); sitAt(t); });
  B('[data-rm]', (b) => { const ch = channels[+b.dataset.rm]; settings.iaChannels = settings.iaChannels.filter((c) => c.name !== ch.name); saveSettings(); rebuildChannelList(); });
  B('[data-rmshow]', (b) => { const s = shows[+b.dataset.rmshow]; settings.iaShows = (settings.iaShows || []).filter((c) => c.name !== s.name); saveSettings(); rebuildChannelList(); });
  B('[data-preset]', (b) => { settings.iaChannels.push({ ...IA_PRESETS.find((p) => p.name === b.dataset.preset) }); saveSettings(); rebuildChannelList(); });
  $('#ch-add').onclick = () => {
    const name = $('#ch-name').value.trim(), sources = $('#ch-src').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!name || !sources.length) return toast('Give the channel a name and at least one source.', true);
    sources.forEach(forgetSource);
    settings.iaChannels.push({ name, sources }); saveSettings(); rebuildChannelList();
  };
  $('#sh-add').onclick = () => {
    const name = $('#sh-name').value.trim(), src = $('#sh-src').value.trim();
    if (!name || !src) return toast('Give the show a name and an archive.org link.', true);
    settings.iaShows = [...(settings.iaShows || []), { name, sources: [src] }]; saveSettings(); rebuildChannelList();
  };
}
let driveChannelData = [], driveShowData = [];
function rebuildChannelList() {
  tvs.forEach(saveShowProgress);
  const pick = (tv) => tv.source.startsWith('ch:') ? ['ch:', channels[+tv.source.slice(3)]] : tv.source.startsWith('show:') ? ['show:', shows[+tv.source.slice(5)]] : null;
  const names = new Map(tvs.map((tv) => [tv, pick(tv)]));
  const old = channels, oldShows = shows;
  buildChannels(driveChannelData, driveShowData);
  for (const ch of channels) { const o = old.find((x) => x.name === ch.name && x.kind === ch.kind); if (o && o.items.length) ch.items = o.items; }
  for (const sh of shows) { const o = oldShows.find((x) => x.name === sh.name && x.kind === sh.kind); if (o && o.items.length) sh.items = o.items; }
  for (const tv of tvs) {
    const n = names.get(tv); if (!n) continue;
    const i = n[1] ? (n[0] === 'ch:' ? channels : shows).findIndex((c) => c.name === n[1].name && c.kind === n[1].kind) : -1;
    if (i < 0) { tv.source = SOURCE_OFF; setTVSource(tv, SOURCE_OFF, { force: true }); continue; } // its channel/show is gone: stop the video too
    tv.source = n[0] + i;
    if (n[0] === 'show:' && tv.waiting) playShow(tv, i, tv.epIdx); // was still loading from the old list
  }
  loadAllIA();
  renderLive();
}

// ---- quick settings (pause screen + Settings tab)
function quickSettingsHTML() {
  const sel = (id, val, opts) => `<select id="${id}">${opts.map(([v, t]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  return `<div class="quick">
    <label>TV look${sel('q-filter', settings.tvFilter, [['auto', 'Auto (by TV era)'], ...Object.entries(M.TV_FILTERS).map(([k, f]) => [k, f.name])])}</label>
    <label>TV sound${sel('q-tvaudio', settings.tvAudio, [['spatial', '3D (distance + left/right)'], ['proximity', 'Proximity (distance only)'], ['room', 'Whole room']])}</label>
    <label>Vinyl sound${sel('q-vinyl', settings.vinylAudio, [['proximity', 'Proximity'], ['room', 'Whole room']])}</label>
    <label>Sound radius <span id="q-rad-v">${settings.vinylRadius} m</span><input id="q-rad" type="range" min="2" max="14" step="0.5" value="${settings.vinylRadius}"></label>
    <label>Your name<input id="q-name" maxlength="24" placeholder="${esc(deviceName())}" value="${esc(settings.playerName || '')}"></label>
    <label>Your colour${sel('q-color', settings.playerColor || 0, COLORS.map(([n], i) => [i, n]))}</label>
  </div>
  <p><button id="q-mic"></button></p>`;
}
function bindQuickSettings(root) {
  const q = (id) => root.querySelector('#' + id);
  q('q-name').onchange = (e) => { settings.playerName = e.target.value.trim().slice(0, 24); saveSettings(); together.rename(); };
  q('q-color').onchange = (e) => { settings.playerColor = +e.target.value; saveSettings(); together.rename(); };
  q('q-mic').onclick = () => setVoice(!voice.on); renderMe();
  q('q-filter').onchange = (e) => { settings.tvFilter = e.target.value; saveSettings(); tvs.forEach(applyTVFilter); };
  q('q-tvaudio').onchange = (e) => { settings.tvAudio = e.target.value; saveSettings(); };
  q('q-vinyl').onchange = (e) => { settings.vinylAudio = e.target.value; saveSettings(); };
  q('q-rad').oninput = (e) => { settings.vinylRadius = settings.tvRadius = +e.target.value; q('q-rad-v').textContent = settings.vinylRadius + ' m'; saveSettings(); };
}
function renderQuick() { const el = $('#quick'); if (!el) return; el.innerHTML = quickSettingsHTML(); bindQuickSettings(el); }

function renderSpawn() {
  const tvBtns = Object.entries(M.TV_MODELS).map(([k, v]) => `<button data-tv="${k}">📺 ${esc(HW.nameFor('tvs', k, v.name))}</button>`).join('');
  const conBtns = Object.entries(SYSTEMS).map(([k, v]) => `<button data-con="${k}">${{ handheld: '🕹', cabinet: '👾' }[HW.HARDWARE[k]?.kind] || '🎮'} ${esc(HW.nameFor('consoles', k, v.label))}</button>`).join('');
  $('#spawn-list').innerHTML = `<h3>TVs</h3>${tvBtns}<h3>Consoles</h3>${conBtns}<h3>Internet</h3><button data-modem="1">📞 Dial-up modem (put it on top of a TV)</button><h3>Room</h3><button id="reset-room">Reset room layout</button>`;
  $('#spawn-list').querySelectorAll('[data-tv]').forEach((b) => b.onclick = () => { const tv = createTV(b.dataset.tv); setTVSource(tv, channels.length ? 'ch:0' : SOURCE_AV, { force: true }); hold(tv); toggleMenu(false); toast('Click a floor or table to place the TV.'); });
  $('#spawn-list').querySelector('[data-modem]').onclick = () => { const m = createModem(); hold(m); toggleMenu(false); toast('Click the top of a TV to set the modem on it, then click the modem to dial up.'); };
  $('#spawn-list').querySelectorAll('[data-con]').forEach((b) => b.onclick = () => { const c = createConsole(b.dataset.con); hold(c); toggleMenu(false); toast('Place it near a TV: its AV cable plugs into the nearest free input. Grab the plug to move it.'); });
  $('#reset-room').onclick = async () => { if (!confirm('Reset every object to its default position?')) return; dirty = false; localStorage.removeItem(localKey()); if (helperRooms()) await helper.post(stateUrl(), {}); location.reload(); };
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
// Quest over Wi-Fi: the helper serves RetroDen on the home network so a headset can play your library without a cable
function wifiHTML() {
  if (!helper.mac) return '<p>Start the helper on the Mac first.</p>';
  const w = helper.status.wifi;
  if (!w) return '<p>Your helper is updating to support this. It refreshes itself within 30 minutes.</p>';
  const box = !w.enabled ? '' : w.error ? `<p><b>Couldn't start:</b> ${esc(w.error)}</p>` : !w.on ? '<p>Starting…</p>' : `
    <ol class="wifi-steps"><li>Put the Quest on the same Wi-Fi as this Mac.</li>
    <li>In the Quest Browser, open <b>${w.urls.map(esc).join('</b> or <b>')}</b></li>
    <li>It warns the connection isn't private (the Mac made its own certificate). Choose Advanced → Proceed.</li>
    <li>Enter the code <b class="wifi-code">${esc(w.code || '')}</b>, then bookmark the page.</li></ol>
    ${w.locked ? '<p><b>Too many wrong codes.</b> Switch this off and on for a new code.</p>' : ''}
    <p class="meta">If the Mac asks whether node may accept incoming connections, choose Allow.</p>`;
  return `<label><span><input type="checkbox" id="s-wifi" ${w.enabled ? 'checked' : ''}> Let a headset on this Wi-Fi play my library (it needs the code below to connect; anyone without it is refused)</span></label>${box}`;
}
function bindWifi() {
  const cb = $('#s-wifi'); if (!cb) return;
  cb.onchange = async () => {
    cb.disabled = true;
    const r = await helper.post('/api/config', { wifi: cb.checked }).catch(() => null);
    if (!r || r.error) toast('Could not change Quest over Wi-Fi' + (r?.error ? ': ' + r.error : ''), true);
    await new Promise((ok) => setTimeout(ok, 700));
    helper.status = await helper.get('/api/status').catch(() => helper.status);
    renderSettings();
  };
}
function renderSettings() {
  const c = helper.status?.config || {};
  const redirect = location.origin + location.pathname;
  $('#settings').innerHTML = `<div class="set">
    <h3>Local helper</h3>
    <p>${helper.drive ? 'Not running on this device, so your library comes from Google Drive (below).' : helper.ok ? `Connected · v${esc(helper.status.version)} · Drive ${helper.status.driveDetected ? 'detected' : '<b>not detected</b> (install Google Drive for desktop)'} · RetroArch ${helper.status.retroarch ? 'found' : 'missing'}` : '<b>Not running.</b> Install it once with this command in Terminal:'}</p>
    ${helper.ok || helper.viaWifi ? '' : `<code>curl -fsSL ${esc(INSTALL_URL)} | bash</code>`}
    ${helper.viaWifi ? `<p>You're connected to the Mac over Wi-Fi. Change folders and settings on the Mac.</p>` : helper.drive ? '' : `
    <label>Helper address<input id="s-helper" value="${esc(helper.base)}"></label>
    <label>Games folder (one subfolder per system, same as EmuVR)<input id="s-games" value="${esc(c.gamesDir || '')}"></label>
    <label>TV folder (each subfolder is a channel)<input id="s-tv" value="${esc(c.tvDir || '')}"></label>
    <label>Custom folder (Labels/&lt;System&gt;/&lt;rom&gt;.png, Posters/, Misc/wallpaper.png, floor.png)<input id="s-custom" value="${esc(c.customDir || '')}"></label>
    <button class="pri" id="s-save">Save folders &amp; reload</button>
    <h3>Quest over Wi-Fi</h3>${wifiHTML()}`}
    ${helper.viaWifi ? '' : `<h3>Google Drive</h3>${driveHTML()}`}
    <h3>Room</h3>
    <label>Room style<select id="s-room">${[['', 'Classic'], ...HW.PKG.rooms.map((r) => [r.id, r.name])].map(([v, t]) => `<option value="${esc(v)}" ${v === (activeRoomStyle()?.id || '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <p class="meta">Room styles come from model packages (a "rooms" section in package.json).</p>
    <h3>Model packages</h3><div id="pkgs"></div>
    <h3>Screens &amp; sound</h3><div id="quick2"></div>
    <h3>Emulation</h3>
    <label><span><input type="checkbox" id="s-dusty" ${settings.dustyCarts ? 'checked' : ''}> Dusty cartridges: 1 in 5 cartridges won't boot the first time until you take them out and blow in them (microphone, or hold B)</span></label>
    <label><span><input type="checkbox" id="s-autocache" ${settings.autoCacheRoms ? 'checked' : ''}> Keep games under 128 MB in browser storage after the first play, so they load instantly next time</span></label>
    <label>Run games with<select id="s-mode"><option value="browser">RetroArch cores in the browser (every TV live at once)</option><option value="native">Native RetroArch app (window captured onto the TV)</option></select></label>
    <p>Native mode launches /Applications/RetroArch.app with your installed cores (Online Updater → Core Downloader). Only one native game runs at a time. Wii and GameCube always run natively: in Dolphin.app if it's installed (real Wii Remotes over Bluetooth), otherwise RetroArch's Dolphin core. ${helper.mac ? `Dolphin.app: ${helper.status.dolphin ? 'found' : 'not installed'} · RetroArch Dolphin core: ${helper.status.dolphinCore ? 'installed' : 'not installed'}` : ''}</p>
    <h3>Spotify</h3>
    <p>1) Open developer.spotify.com/dashboard → Create app. 2) Add Redirect URI <b>${esc(redirect)}</b>. 3) Tick “Web API” and “Web Playback SDK”. 4) Paste the Client ID here. Premium is required for playback.</p>
    <label>Spotify Client ID<input id="s-spid" value="${esc(SP.getClientId())}"></label>
    <h3>Controls</h3>
    <label>Mouse sensitivity<input id="s-sens" type="range" min="0.3" max="2.5" step="0.1" value="${settings.sens}"></label>
    <label>Field of view<input id="s-fov" type="range" min="55" max="95" step="1" value="${settings.fov}"></label>
    <p class="meta">RetroDen v${VERSION}. The web app updates itself whenever it's republished. The helper pulls updates every 30 minutes.</p>
  </div>`;
  $('#s-mode').value = settings.emuMode;
  $('#quick2').innerHTML = quickSettingsHTML(); bindQuickSettings($('#quick2'));
  renderPackages();
  $('#s-room').onchange = (e) => { settings.roomStyle = e.target.value; saveSettings(); location.reload(); };
  $('#s-dusty').onchange = (e) => { settings.dustyCarts = e.target.checked; saveSettings(); };
  $('#s-autocache').onchange = (e) => { settings.autoCacheRoms = e.target.checked; saveSettings(); };
  $('#s-mode').onchange = (e) => { settings.emuMode = e.target.value; saveSettings(); updateChips(); };
  $('#s-spid').onchange = (e) => SP.setClientId(e.target.value);
  $('#s-sens').oninput = (e) => { settings.sens = +e.target.value; controls.pointerSpeed = settings.sens; saveSettings(); };
  $('#s-fov').oninput = (e) => { settings.fov = +e.target.value; camera.fov = settings.fov; camera.updateProjectionMatrix(); saveSettings(); };
  bindWifi(); bindDrive();
  if ($('#s-save')) $('#s-save').onclick = async () => {
    const base = $('#s-helper').value.trim().replace(/\/$/, '');
    localStorage.setItem('retroden.helper', base); helper.base = base;
    const r = await helper.post('/api/config', { gamesDir: $('#s-games').value.trim(), tvDir: $('#s-tv').value.trim(), customDir: $('#s-custom').value.trim() }).catch(() => null);
    if (r?.error) { toast(`Folders not saved: ${r.error} (use full paths, e.g. /Users/you/Games)`, true, 8000); return; }
    location.reload();
  };
}

// ============================================================ local model packages
// Your own models + names, applied on this machine only. Two places they can live:
//  1. Drive/Mac folder via the helper: RetroDen/Packages/<name>/package.json
//  2. Imported into this browser (folder or .zip), kept in browser storage
const PKGCACHE = 'retroden-packages-v1';
const pkgUrl = (id, path) => `https://retroden.invalid/pkg/${encodeURIComponent(id)}/${path.split('/').map(encodeURIComponent).join('/')}`;
let packageSources = [], helperPkgDir = '';
async function loadPackages() {
  const sources = [];
  if (helper.ok && (helper.status.features || []).includes('packages')) {
    const r = await helper.get('/api/packages').catch(() => ({ packages: [] }));
    helperPkgDir = r.dir || '';
    for (const p of r.packages) {
      if (p.error) { toast(`Package “${p.folder}”: ${p.error}`, true, 6000); continue; }
      sources.push({ id: 'drive:' + p.folder, where: 'Packages folder', json: p.json, resolve: async (path) => helper.file('packages', p.folder + '/' + path) });
    }
  }
  const local = JSON.parse(localStorage.getItem('retroden.packages') || '[]');
  if (local.length) {
    const cache = await caches.open(PKGCACHE);
    for (const id of local) {
      const r = await cache.match(pkgUrl(id, 'package.json')); if (!r) continue;
      let json; try { json = await r.json(); } catch { toast(`Package “${id}”: package.json is not valid JSON`, true); continue; }
      sources.push({ id: 'local:' + id, where: 'this browser', json, resolve: async (path) => { const m = await cache.match(pkgUrl(id, path)); if (!m) throw new Error('file not in package'); return URL.createObjectURL(await m.blob()); } });
    }
  }
  const order = settings.packageOrder || [];
  sources.sort((a, b) => (order.indexOf(a.id) + 1 || 999) - (order.indexOf(b.id) + 1 || 999));
  packageSources = sources;
  const off = settings.packagesOff || [];
  await HW.applyPackages(sources.filter((s) => !off.includes(s.id)));
  for (const [id, label] of Object.entries(HW.PKG.names.systems || {})) if (SYSTEMS[id]) SYSTEMS[id].label = label;
  for (const [id, e] of Object.entries(HW.PKG.systems)) if (SYSTEMS[id]) for (const k of ['label', 'cartColor', 'cart', 'media']) if (e[k] !== undefined) SYSTEMS[id][k] = e[k];
  for (const err of HW.PKG.errors) toast('Package: ' + err, true, 8000);
}
async function importPackageFiles(files) { // files: [{ name: 'path/in/package', data: Uint8Array|Blob }]
  let list = files.filter((f) => !/(^|\/)(\.|__MACOSX)/.test(f.name));
  const pj = list.filter((f) => f.name.split('/').pop() === 'package.json').sort((a, b) => a.name.length - b.name.length)[0];
  if (!pj) return toast('No package.json found in that package.', true);
  const prefix = pj.name.slice(0, pj.name.length - 'package.json'.length);
  list = list.filter((f) => f.name.startsWith(prefix)).map((f) => ({ ...f, name: f.name.slice(prefix.length) }));
  let json; try { json = JSON.parse(await new Blob([pj.data]).text()); } catch (e) { return toast('package.json is not valid JSON: ' + e.message, true, 8000); }
  let id = (json.id || json.name || prefix.replace(/\/$/, '') || 'package').toString().replace(/[^\w .-]/g, '').trim().slice(0, 60) || 'package';
  const have = JSON.parse(localStorage.getItem('retroden.packages') || '[]');
  if (have.includes(id) && !confirm(`A package called “${id}” is already imported. Replace it?\n(Cancel keeps both.)`)) { const base = id; for (let n = 2; have.includes(id); n++) id = `${base}-${n}`; }
  const cache = await caches.open(PKGCACHE);
  for (const k of await cache.keys()) if (k.url.startsWith(pkgUrl(id, ''))) await cache.delete(k);
  let bytes = 0;
  for (const f of list) { const b = f.data instanceof Blob ? f.data : new Blob([f.data]); bytes += b.size; await cache.put(pkgUrl(id, f.name), new Response(b)); }
  const local = JSON.parse(localStorage.getItem('retroden.packages') || '[]');
  if (!local.includes(id)) local.push(id);
  localStorage.setItem('retroden.packages', JSON.stringify(local));
  toast(`Imported “${json.name || id}” (${list.length} files, ${(bytes / 1e6).toFixed(1)} MB). Reloading to apply…`, false, 4000);
  setTimeout(() => location.reload(), 1200);
}
function renderPackages() {
  const el = $('#pkgs'); if (!el) return;
  const off = settings.packagesOff || [];
  const rows = packageSources.map((p, i) => `<div class="item"><div class="grow"><div class="name">${esc(p.json.name || p.id)} ${p.json.version ? `<span class="meta">v${esc(p.json.version)}</span>` : ''}</div><div class="meta">${esc(p.where)}${p.json.author ? ' · ' + esc(p.json.author) : ''} · ${['hardware', 'controllers', 'tvs', 'media'].map((k) => Object.values(p.json[k] || {}).filter((e) => e && e.model).length + ' ' + k).join(', ')}</div></div>
    ${i ? `<button data-up="${i}" title="Apply later (wins over packages above)">↑</button>` : ''}
    <label class="row" style="gap:4px"><input type="checkbox" data-on="${esc(p.id)}" ${off.includes(p.id) ? '' : 'checked'}> on</label>
    ${p.id.startsWith('local:') ? `<button data-rm="${esc(p.id)}">Remove</button>` : ''}</div>`).join('');
  el.innerHTML = `<p class="meta">Swap any console, handheld, controller, TV or cartridge for your own <b>.glb</b> model, and rename anything, with a <b>package.json</b>. Packages stay on this machine. Nothing is uploaded or published. Packages lower in the list win.</p>
    <div class="list">${rows || '<p class="meta">No packages yet.</p>'}</div>
    <div class="row" style="margin-top:8px">
      <button id="pk-folder">Import package folder…</button><button id="pk-zip">Import .zip…</button><button id="pk-template">Download template package.json</button><button class="pri" id="pk-reload">Reload to apply changes</button>
    </div>
    <p class="meta">${helper.ok ? `Or keep packages in <b>${esc(helperPkgDir || 'RetroDen/Packages')}</b> (one folder per package). The helper reads them straight from disk.` : 'With the helper running you can also keep packages in your RetroDen/Packages folder.'} How to build one: PACKAGES.md in the RetroDen repo.</p>
    <input type="file" id="pk-folder-in" webkitdirectory hidden><input type="file" id="pk-zip-in" accept=".zip" hidden>`;
  el.querySelectorAll('[data-on]').forEach((c) => c.onchange = () => { const id = c.dataset.on; settings.packagesOff = c.checked ? off.filter((x) => x !== id) : [...off, id]; saveSettings(); });
  el.querySelectorAll('[data-up]').forEach((b) => b.onclick = () => { const i = +b.dataset.up; const ids = packageSources.map((p) => p.id); [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]]; settings.packageOrder = ids; saveSettings(); packageSources.sort((a, c) => ids.indexOf(a.id) - ids.indexOf(c.id)); renderPackages(); });
  el.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.rm.slice(6); if (!confirm(`Remove package “${id}” from this browser?`)) return;
    const cache = await caches.open(PKGCACHE); for (const k of await cache.keys()) if (k.url.startsWith(pkgUrl(id, ''))) await cache.delete(k);
    localStorage.setItem('retroden.packages', JSON.stringify(JSON.parse(localStorage.getItem('retroden.packages') || '[]').filter((x) => x !== id)));
    location.reload();
  });
  $('#pk-folder').onclick = () => $('#pk-folder-in').click();
  $('#pk-zip').onclick = () => $('#pk-zip-in').click();
  $('#pk-folder-in').onchange = (e) => importPackageFiles([...e.target.files].map((f) => ({ name: f.webkitRelativePath || f.name, data: f })));
  $('#pk-zip-in').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { importPackageFiles(await HW.unzip(await f.arrayBuffer())); } catch (err) { toast('Could not read the zip: ' + err.message, true); } };
  $('#pk-template').onclick = () => {
    const blob = new Blob([JSON.stringify(HW.packageTemplate(SYSTEMS, M.TV_MODELS), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'package.json'; a.click();
  };
  $('#pk-reload').onclick = () => location.reload();
}

const REPO = 'satanicgoomba-cloud/retroden';
const INSTALL_URL = `https://raw.githubusercontent.com/${REPO}/main/helper/install.sh`;
// the helper's own address on this Mac (its port, if you changed it in Settings)
const LOCAL_URL = (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(helper.base) ? helper.base : 'http://127.0.0.1:7777') + '/';

function updateChips() {
  const h = $('#st-helper');
  h.textContent = helper.ok ? `Drive · ${games.length} games · ${channels.length} channels` : 'Helper offline';
  h.className = 'chip' + (helper.ok ? '' : ' bad');
  const s = $('#st-spotify');
  s.textContent = SP.isLoggedIn() ? (SP.spotifyState.ready ? 'Spotify ✓' : 'Spotify…') : 'Spotify off';
  s.className = 'chip' + (SP.isLoggedIn() && SP.spotifyState.ready ? '' : ' off');
  $('#st-mode').textContent = settings.emuMode === 'native' ? 'Native RetroArch' : 'Browser cores';
}

// ============================================================ two players in this room (js/together.js, js/share.js)
// Each item as the other player needs to know it: a record, null when it's where it belongs (a game on its shelf),
// or undefined when it's in somebody's hand or goes along with something else.
function liveItem(it) {
  if (it.held) return undefined;
  const g = it.group, o = { key: it.key, kind: it.kind };
  if (it.kind === 'cart') {
    if (it.inConsole) return { ...o, in: it.inConsole.key };
    if (shelf.isParked(it) || (it.offShelf && !g.visible) || (it.home && it.home.pos.distanceToSquared(g.position) < 1e-6)) return null;
  }
  if (it.kind === 'plug' && it.console.plug) return undefined;
  if (it.kind === 'record') { o.rec = it.rec; if (it.onTurntable) return { ...o, tt: 1 }; }
  if (it.kind === 'turntable') Object.assign(o, { on: it.on, needle: it.needle, ...(it.mine && { sp: mySp() }) });
  if (it.kind === 'sleeve') { o.rec = { ...it.rec, _started: undefined }; o.hasRecord = !!it.hasRecord; }
  if (g.parent !== scene) return undefined;
  o.pos = g.position.toArray().map((n) => +n.toFixed(4)); o.rotY = +g.rotation.y.toFixed(4);
  if (it.kind === 'tv') { const s = it.source; Object.assign(o, { model: it.model, scale: +(it.scale || 1).toFixed(3), filter: it.filter, source: s === 'av' ? 'av:0' : s === SOURCE_CAPTURE ? SOURCE_OFF : s, name: s.startsWith('ch:') ? channels[+s.slice(3)]?.name : s.startsWith('show:') ? shows[+s.slice(5)]?.name : null }); if (s.startsWith('show:')) o.ep = it.epIdx ?? null; }
  if (it.kind === 'console') { o.system = it.system; o.cart = it.cart?.key || null; o.plug = it.plug ? { tv: it.plug.tv.key, input: it.plug.input } : null; o.game = it.theirs || ourGame(it); }
  return o;
}
const liveItems = () => items.map((it) => [it.key, liveItem(it)]);
function ourGame(con) { // how the other player gets the game running on this console, or null when it's off
  const e = con.emu; if (!con.on) return null;
  if (con.glitch) return { kind: 'glitch' };
  const sw = e?.swapped ? { swap: 1 } : {};
  if (e instanceof StreamedGame) return e.id ? { kind: 'mac', api: e.api, id: e.id, gun: e.gun || null, reload: e.reload, tip: e.tip, ...sw } : { kind: 'wait' };
  return e?.canvas ? { kind: 'peer', no: sender.number(e), gun: e.gun || null, tip: e.tip, ...sw } : { kind: 'wait' };
}
function theirGame(con, game) { // the other player switched this console on
  const was = con.theirs, plain = (g) => JSON.stringify({ ...g, swap: undefined });
  if (was && plain(was) === plain(game)) { if (!!was.swap !== !!game.swap) { con.emu?.setSwap?.(!!game.swap); tellPlayer(game.swap ? 1 : 2); } con.theirs = game; return; }
  con.theirs = game; con.on = true; con.m.led.material.emissiveIntensity = 3; con.glitch = game.kind === 'glitch' ? glitchTexture() : null;
  con.emu?.destroy(); con.emu = null; const tip = { tip: game.tip || null };
  if (game.kind === 'mac') { const emu = con.emu = new StreamedGame({ helper, file: null, watch: game.id, api: game.api, onNote: gameNote, gun: game.gun, reload: game.reload, ...tip, onEnd: () => { if (con.emu === emu) { con.emu = null; emu.destroy(); } } }); }
  else if (game.kind === 'peer') con.emu = new PeerGame({ no: game.no, send: (o) => together.send(o), gun: game.gun, ...tip });
  con.emu?.setSwap?.(!!game.swap);
  if (sit?.console === con && con.emu) { con.emu.setGamepad(true); con.emu.setActive(true); }
}
const tellPlayer = (n) => toast(`You're player ${n} now.`, false, 3000);
function swapPlayers(con) {
  if (con.theirs) return together.send({ t: 'swap', key: con.key }); // whoever runs the game trades the controllers
  const e = con.emu; if (!e?.setSwap) return; e.setSwap(!e.swapped); tellPlayer(e.swapped ? 2 : 1);
}
function gameNote(t) { toast(t, false, 2500); }
const ORDER = ['tv', 'console', 'sleeve', 'turntable', 'record', 'cart'];
async function applyLive(list) {
  const rank = (o) => { const i = ORDER.indexOf(o.kind); return i < 0 ? 9 : i; };
  for (const o of [...list].sort((a, b) => rank(a) - rank(b))) {
    let it = items.find((x) => x.key === o.key);
    if (!it) {
      if (o.gone || o.home) continue;
      it = await makeItem(o); if (!it) continue;
    }
    if (it.held && !it.byPeer) continue; // it's in my hand
    it.byPeer = false; it.held = false;
    if (o.gone) { if (it.kind === 'record') { if (it.onTurntable) { turntable.record = null; it.onTurntable = false; } removeItem(it); } continue; }
    if (it.kind === 'cart') {
      const con = o.in && items.find((x) => x.key === o.in);
      if (it.inConsole && it.inConsole !== con) ejectCart(it.inConsole, false);
      if (o.home) { if (it.home) returnHome(it); else { it.group.visible = false; shelf.stash(it); } continue; }
      if (con) { if (con.cart !== it) { loadLabel(it); insertCart(con, it); } continue; }
      it.group.visible = true; loadLabel(it);
    }
    if (it.kind === 'record' && o.tt) { if (!it.onTurntable) putOnTurntable(it); continue; }
    if (it.kind === 'sleeve') it.hasRecord = o.hasRecord;
    if (o.pos) {
      if (it.kind === 'record') it.onTurntable = false;
      scene.add(it.group); it.group.scale.setScalar(1); it.group.position.fromArray(o.pos); it.group.rotation.set(0, o.rotY || 0, 0);
      if (it.kind === 'tv') { setTVScale(it, o.scale || 1, o.pos[1]); if (o.filter !== it.filter) { it.filter = o.filter; applyTVFilter(it); } }
      it.group.updateMatrixWorld(true);
    }
    if (it.kind === 'pad') it.placed = true;
    if (it.kind === 'turntable' && o.on !== undefined && (it.on !== o.on || it.needle !== o.needle)) { it.on = o.on; it.needle = o.needle; it.mine = false; it.theirSp = o.sp || 0; }
    if (it.kind === 'console') {
      const tv = o.plug && tvs.find((t) => t.key === o.plug.tv);
      if (tv && (it.plug?.tv !== tv || it.plug.input !== o.plug.input)) plugIn(it, tv, o.plug.input);
      else if (!o.plug && it.plug) unplug(it);
      it._game = o.game; // once the cartridges are in
    }
    if (it.kind === 'tv') {
      let s = o.source; const at_ = (l, p) => { const i = l.findIndex((x) => x.name === o.name); return i < 0 ? it.source : p + i; };
      if (s?.startsWith('ch:')) s = at_(channels, 'ch:'); else if (s?.startsWith('show:')) s = at_(shows, 'show:');
      it._src = [s, o.ep];
    }
  }
  for (const it of items) if (it._game !== undefined) {
    const g = it._game; delete it._game;
    if (!g) { if (it.on) await powerConsole(it, false); }
    else if (it.on && !it.theirs && !together.guest) together.touch(it.key); // both of you switched it on: the host's game counts
    else { if (it.on && !it.theirs) await powerConsole(it, false); theirGame(it, g); }
  }
  for (const tv of tvs) if (tv._src) { const [s, ep] = tv._src; delete tv._src; if (s === SOURCE_WEB && !tv.web) joinWeb(tv); else if (s && s !== (tv.source === 'av' ? 'av:0' : tv.source)) setTVSource(tv, s, { episode: ep ?? undefined }); else if (ep != null && tv.epIdx !== ep && s?.startsWith('show:')) playShow(tv, +s.slice(5), ep); }
  rebuildTargets(); markDirty();
}
async function joinWeb(tv) { // the other player has this TV online: the same page, on your TV too
  if (tv._joining || !helper.status?.features?.includes('states')) return; tv._joining = true; // (an older helper knows one viewer per TV)
  try { if (tv.source !== SOURCE_WEB) tv._preWeb = tv.source; await webTV.join(tv); setTVSource(tv, SOURCE_WEB, { force: true }); }
  catch (e) { toast('Could not show the other player’s web page: ' + e.message, true, 7000); }
  tv._joining = false;
}
async function leaveWeb(tv) { // it was theirs, and it's gone
  if (!tv.web?.guest) return; if (sit?.tv === tv && sit.kind === 'browse') exitSit();
  await webTV.offline(tv); if (tv.source === SOURCE_WEB) setTVSource(tv, tv._preWeb && tv._preWeb !== SOURCE_WEB ? tv._preWeb : SOURCE_AV, { force: true });
}
const hangUpTV = (tv) => { if (tv.webModem) hangUp(tv.webModem); else if (tv.web?.guest) together.send({ t: 'hangup', key: tv.key }); };
async function makeItem(o) { // something this room doesn't have yet
  if (o.kind === 'tv') return createTV(o.model, o.key);
  if (o.kind === 'console') { const c = createConsole(o.system, o.key); c.group.position.fromArray(o.pos || [0, 0, 0]); c.group.updateMatrixWorld(true); if (c.plugItem) { dropPlug(c); homePads(c, true); } return c; }
  if (o.kind === 'sleeve') { const s = await createSleeve(o.rec, o.key); s.hasRecord = o.hasRecord; return s; }
  if (o.kind === 'record') { const r = createRecord(o.rec); r.key = o.key; return r; }
  return o.kind === 'modem' ? createModem(o.key) : null;
}
let peerItem = null; const peerAt = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
function peerHold(key, v) { // what the other player carries follows their hand
  if (peerItem?.key !== key) {
    peerDrop(); const it = items.find((x) => x.key === key); if (!it || (it.held && !it.byPeer)) return;
    if (it.kind === 'plug' && it.console.plug) unplug(it.console, true);
    if (it.kind === 'cart' && it.inConsole) ejectCart(it.inConsole, false);
    if (it.kind === 'cart') loadLabel(it);
    if (it.kind === 'record' && it.onTurntable) { turntable.record = null; it.onTurntable = false; }
    const g = it.group; g.visible = true; scene.attach(g); it.held = it.byPeer = true; peerItem = it; g.position.fromArray(v); g.quaternion.fromArray(v, 3); rebuildTargets();
  }
  peerAt.p.fromArray(v); peerAt.q.fromArray(v, 3);
}
function peerDrop() { // where it ends up comes with the next records; this only covers a player who left with it
  const it = peerItem; peerItem = null; if (!it?.byPeer) return;
  setTimeout(() => { if (!it.byPeer || peerItem === it) return; it.byPeer = it.held = false; if (it.kind === 'cart') returnHome(it); else { const p = it.group.position; p.y = groundAt(p); it.group.rotation.set(0, it.group.rotation.y, 0); rebuildTargets(); } }, 3000);
}
const myself = () => ({ name: (settings.playerName || '').trim() || deviceName(), color: settings.playerColor || 0 });
const voice = createVoice({ send: (o) => together.send(o), audio: ensureAudio, toast, onChange: () => renderMe() });
async function setVoice(on) { const ok = await voice.set(on); if (ok) { settings.voice = !!on; saveSettings(); if (xr.on || !$('#start').hidden) toast(on ? 'Microphone on.' : 'Microphone off.', false, 1800); } renderMe(); }
const together = createTogether({
  helper, toast, me: myself,
  room: { scene, camera, id: () => roomId(), has: (id) => !id || HW.PKG.rooms.some((r) => r.id === id), keys: () => items.map((i) => i.key), itemsNow: liveItems, apply: applyLive, held: () => held, peerHold, peerDrop,
    hands: () => (xr.on ? xr.handPoses(together.pack) : {}), reload: () => { if (xr.on || xrWasOn()) xr.markReenter(); location.reload(); } },
  onChange: ({ peer, guest, was, back }) => {
    if ((peer && !was) || back) { voice.peer(peer, !guest); if (!guest) setTimeout(() => together.send({ t: 'lights', n: lightLevel }), 500); }
    if (was && !peer) { voice.peer(null); for (const tv of tvs) leaveWeb(tv); }
    if (was && !peer) for (const c of items) if (c.kind === 'console' && c.theirs) powerConsole(c, false); // their games go with them
    if (peer && !was) for (const c of items) if (c.kind === 'console' && c.emu instanceof EmuInstance && c.emu.gun) toast(`Start ${c.cart.game.name} again to play it with two guns.`, false, 7000);
    renderPlayers();
  },
  onMessage: (o) => {
    if (o.t === 'in') sender.input(o.no, o.ev, (emu) => gunCon?.emu === emu || !!pads.aimOf(emu));
    else if (o.t === 'cmd') sender.command(o.no, o.what);
    else if (o.t === 'rtc') voice.signal(o);
    else if (o.t === 'lights') setLights(+o.n || 0, true);
    else if (o.t === 'swap') { const c = items.find((i) => i.key === o.key); if (c?.kind === 'console' && !c.theirs) swapPlayers(c); }
    else if (o.t === 'hangup') { const tv = tvs.find((t) => t.key === o.key); if (tv?.webModem) hangUp(tv.webModem); }
    else if (o.t === 'hungup') { const tv = tvs.find((t) => t.key === o.key); if (tv) leaveWeb(tv); }
  },
  onBinary: (b) => { for (const c of items) if (c.emu instanceof PeerGame && c.emu.no === b[1]) return c.emu.feed(b[0], b); },
});
const xrWasOn = () => !!sessionStorage.getItem('retroden.reenterVR');
const sender = createSender({ send: (b) => together.sendBinary(b), fps: () => (/Quest|OculusBrowser/i.test(navigator.userAgent) ? 30 : 60) }); // a headset already draws the room 72 times a second
// two light guns need the Mac: the browser's arcade emulator has one pointer
const twoGuns = (cart) => !!cart.gun && together.paired && helper.mac && !!cart.game.file && cart.game.ext !== '7z' && (helper.status?.features || []).includes('party');
function updateTogether(dt, now) {
  together.update(dt, now); voice.update(camera, together.head);
  if (peerItem?.byPeer) { const k = 1 - Math.exp(-dt * 16); peerItem.group.position.lerp(peerAt.p, k); peerItem.group.quaternion.slerp(peerAt.q, k); }
  sender.update(now, !!together.peer);
}
// ---- who can be joined: on the start screen, and in the headset's Room menu
let openPlayers = [];
const roomName = (id) => (id ? HW.PKG.rooms.find((r) => r.id === id)?.name || 'their own room' : 'Classic');
async function pollPlayers() { if (!together.paired && helper.mac && (helper.status?.features || []).includes('party')) openPlayers = await together.list(); else openPlayers = []; renderPlayers(); }
setInterval(() => { if (!$('#start').hidden || xr.on) pollPlayers(); }, 3000);
function leaveRoom() { if (together.leave()) { // back to your own room, as you left it
    if (xr.on) xr.markReenter(); location.reload(); } else toast('You left the other player’s room.'); }
function playerRows() {
  const p = together.peer;
  if (p) return [{ label: together.guest ? `You're in ${p.name}'s room` : `Player 2: ${p.name}`, sub: together.guest ? 'Leave' : '✓ Here', fn: () => { if (together.guest) leaveRoom(); } }];
  return openPlayers.map((q) => ({ label: `Join ${q.name} · ${roomName(q.room)}`, sub: 'Join', fn: () => together.join(q) }));
}
function renderPlayers() {
  const el = $('#players'); if (!el) return;
  const rows = playerRows(), html = rows.map((r, i) => `<button style="margin:0 4px 6px" data-i="${i}">${esc(r.label)}${r.sub === 'Leave' ? ' · leave' : ''}</button>`).join('');
  if (el._last === html) return; el._last = html; el.innerHTML = html; el.hidden = !rows.length;
  el.querySelectorAll('button').forEach((b) => { b.onclick = () => playerRows()[+b.dataset.i]?.fn(); });
}
function renderMe() { for (const b of document.querySelectorAll('#q-mic')) b.textContent = voice.on ? '🎙 Microphone is on (voice chat with the other player)' : '🎙 Microphone: turn on voice chat'; }
// ---- the headset's Room tab, above the rooms
function roomRows() {
  return [
    { label: 'Undo the last move', sub: moves.length ? moves[moves.length - 1].name.slice(0, 16) : '', fn: () => undo(), close: true },
    { label: 'Tidy up', sub: 'Put away', fn: tidyUp, close: true },
    { label: 'Lights', sub: LIGHTS[lightLevel][0], fn: cycleLights },
    { label: 'TV and game volume', sub: Math.round(loud() * 100) + '%', fn: () => { const n = [1, 0.75, 0.5, 0.25]; settings.tvVol = n[(n.indexOf(loud()) + 1) % n.length]; saveSettings(); } },
    { label: 'Microphone', sub: voice.on ? (voice.state === 'connected' ? 'On · connected' : 'On') : 'Off', fn: () => setVoice(!voice.on) },
    { label: 'Your name', sub: myself().name, type: { get: () => settings.playerName || '', set: (v) => { settings.playerName = v; saveSettings(); clearTimeout(roomRows.t); roomRows.t = setTimeout(() => together.rename(), 700); } } },
    { label: 'Your colour', sub: COLORS[settings.playerColor || 0][0], fn: () => { settings.playerColor = ((settings.playerColor || 0) + 1) % COLORS.length; saveSettings(); together.rename(); } },
  ];
}
// ---- the Status page: is everything there, and if not, what's missing
const NEED_HELPER = '1.11.0';
const older = (a, b) => { const x = String(a).split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== y[i]) return (x[i] || 0) < y[i]; return false; };
const mac = { ok: null, ms: 0, at: 0, st: null };
async function pingMac() {
  if (Date.now() - mac.at < 4000) return; mac.at = Date.now(); const t = performance.now();
  try { mac.st = await Promise.race([helper.get('/api/status'), new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 3500))]); mac.ok = mac.st.app === 'retroden-helper'; mac.ms = Math.round(performance.now() - t); } catch { mac.ok = false; }
}
function statusRows() {
  if (!helper.drive) pingMac();
  const s = mac.st || (helper.drive ? null : helper.status), c = s?.checks, miss = c ? [[c.dolphin, 'Dolphin'], [c.ffmpeg, 'ffmpeg'], [c.arcade, 'the FBNeo core'], [c.chrome, 'Chrome']].filter(([ok]) => !ok).map(([, n]) => n) : null;
  const p = together.peer, last = problems[problems.length - 1];
  return [
    helper.drive ? { label: 'Library', value: 'From Google Drive (no Mac)' } : { label: 'Mac', ok: mac.ok ?? helper.ok, value: mac.ok === false || !helper.ok ? 'Not answering. Is it on, awake and on the same Wi-Fi?' : `Connected${mac.ms ? ` · ${mac.ms} ms` : ''}` },
    ...(s?.version ? [{ label: 'Helper', ok: !older(s.version, NEED_HELPER), value: older(s.version, NEED_HELPER) ? `${s.version}: updates itself to ${NEED_HELPER} within 30 minutes while nobody plays` : s.version }] : []),
    ...(miss ? [{ label: 'Mac games', ok: !miss.length, value: miss.length ? 'Missing on the Mac: ' + miss.join(', ') : 'Wii, arcade and web TVs are ready' }] : []),
    { label: 'Games', ok: games.length > 0, value: `${games.length} in the library, ${offline.size} stored here` },
    { label: 'Frame rate', ok: fps.now ? fps.now > (xr.on ? 65 : 50) : undefined, value: fps.now ? `${fps.now} a second${xr.on ? ' in the headset' : ''}` : 'Measuring…' },
    { label: 'Player 2', value: p ? `${p.name} is here` : together.paired ? 'Reconnecting…' : 'Nobody has joined' },
    { label: 'Voice chat', value: !voice.on ? 'Your microphone is off' : voice.state === 'connected' ? 'Connected' : p ? 'Connecting…' : 'On, waiting for a second player' },
    { label: 'Last problem', ok: last ? false : undefined, value: last ? `${new Date(last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}: ${last.msg}` : 'None' },
  ];
}
// ---- the headset's Save menu, for the game you're playing (or the nearest one that's on)
/** A picture of what's on the TV: into Screenshots beside your games on the Mac, or downloaded without the helper. */
async function screenshot(con) {
  const src = con?.emu?.canvas; if (!src?.width) return toast('No picture to take yet.', true);
  try {
    const im = await createImageBitmap(src), c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    c.getContext('2d').drawImage(im, 0, 0); im.close();
    const png = c.toDataURL('image/png'), name = con.cart?.game.name.replace(/\s*[([].*$/, '') || 'RetroDen';
    if (helper.mac && (helper.status?.features || []).includes('screenshot')) {
      const r = await helper.post('/api/screenshot', { name, png });
      if (!r?.ok) throw new Error(r?.error || 'not saved');
      return toast(`Screenshot saved on your Mac in ${r.folder}.`, false, 4000);
    }
    if (xr.on) return toast('Screenshots in VR need the RetroDen helper on your Mac.', true);
    const a = document.createElement('a'); a.href = png; a.download = `${name}.png`; a.click();
    toast('Screenshot downloaded.', false, 3000);
  } catch (e) { toast('Couldn’t take the screenshot: ' + (e.message || e), true); }
}

function gameMenu() {
  let con = playingWith() || (sit?.kind === 'play' ? sit.console : null);
  if (!con) { let bd = 5; for (const tv of tvs) { const c = onConsole(tv), d = tv.group.position.distanceTo(camera.position); if (c?.emu && d < bd) { bd = d; con = c; } } }
  const emu = con?.emu; if (!emu) return null;
  const name = con.cart?.game.name || con.m.name, mac = emu instanceof StreamedGame && !emu.peer;
  const ctl = [...(xr.on && controlsFor(con.system, emu) ? [{ label: 'Controls', sub: 'Show', fn: () => { xr.menu?.close(); xr.showControls(emu, con.system); } }] : []), { label: 'Screenshot', sub: 'Take', fn: () => screenshot(con) }];
  if (emu.slots) { // runs in this browser: three slots, one kept by itself, and fast-forward
    const known = stateTimes.get(con.cart?.key), st = known || {}, wait = () => toast('One moment: looking for your saved states.', false, 1500), two = together.peer || pads.list().length > 1; if (con.cart && Date.now() - (gameMenu.at || 0) > 900) { gameMenu.at = Date.now(); findStates(con.cart); }
    return { name, note: 'The spot where you switch a game off is kept by itself.', rows: [
      ...ctl,
      { label: 'Fast-forward', sub: emu.fast ? 'On' : 'Off', fn: () => { emu.setFast(!emu.fast); toast(emu.fast ? 'Fast-forward on.' : 'Normal speed.', false, 1500); } },
      ...[1, 2, 3].flatMap((n) => [{ label: `Save in slot ${n}`, sub: !known ? 'Checking…' : n in st ? 'Replaces ' + when(st[n]) : 'Empty', fn: () => (known ? emu.saveState(n) : wait()) }, { label: `Load slot ${n}`, sub: !known ? 'Checking…' : n in st ? when(st[n]) : 'Empty', fn: () => (!known ? wait() : n in st ? emu.loadState(n) : toast(`Slot ${n} is empty.`)) }]),
      ...('auto' in st ? [{ label: 'Go back to where you left off', sub: when(st.auto), fn: () => emu.loadState('auto') }] : []),
      ...('before' in st ? [{ label: '…and the time before', sub: when(st.before), fn: () => emu.loadState('before') }] : []),
      ...(two && emu.setSwap ? [{ label: 'Swap players 1 and 2', sub: 'Swap', fn: () => swapPlayers(con) }] : []),
      { label: 'Reset the game', sub: 'Reset', fn: () => emu.reset() }] };
  }
  const states = !mac || emu.keeps, two = together.peer || pads.list().length > 1;
  return { name, note: states ? 'One saved state per game.' : 'Save states need a newer helper.',
    rows: [...ctl, ...(two && emu.setSwap ? [{ label: 'Swap players 1 and 2', sub: 'Swap', fn: () => swapPlayers(con) }] : []), ...(!states ? [] : [{ label: 'Save state', sub: 'Save', fn: () => emu.saveState() }, { label: 'Load state', sub: 'Load', fn: () => emu.loadState() }]), ...(!states && emu.api !== 'arcade' ? [] : [{ label: 'Reset the game', sub: 'Reset', fn: () => emu.reset() }])] };
}

// ============================================================ VR (WebXR)
const xr = setupXR({
  renderer, scene, camera, settings, saveSettings,
  api: {
    room: () => room, surfaces, items, tvs, turntable: () => turntable, keys,
    isParked: (it) => shelf.isParked(it),
    pick, actionsFor, actionsFree, getHeld: () => held, getSit: () => sit, getSeat: () => seated, standUp, playingWith, setTVScale,
    aimGun, releaseGun, cycleLights, peerHead: () => together.head, makeGun: () => { const m = LG.makeLightGun(); LG.poseGun(m, true); return m; },
    webSend: (tv, ev) => webTV.send(tv, ev), webNav: (tv, action, url) => webTV.nav(tv, action, url),
    webHit: (tv, origin, dir) => { _wray.set(origin, dir); const hit = _wray.intersectObject(tv.m.screen, false)[0]; const page = hit && webTV.hitToPage(tv, hit); return page ? { point: hit.point, page } : null; },
    hold, placeAt, returnOrDrop, ejectCart, takeFromTurntable, loadLabel, plugIn, cycleChannel, nextEpisode, exitSit,
    clearSit: () => { if (sit?.console?.emu) { sit.console.emu.setActive(false); sit.console.emu.setGamepad(false); } sit = null; $('#sit-hud').hidden = true; },
    poseHeldDesktop: (item) => { poseHeld(item); rebuildTargets(); },
    isBlowing: () => !!blowing, helperOk: () => helper.ok, systemLabel: (s) => SYSTEMS[s]?.label || s,
    toast, setToastHook: (fn) => { toastHook = fn; },
    unlockAudio: () => { userInteracted = true; ensureAudio(); },
    onSessionStart: () => {
      seated = null;
      userInteracted = true; ensureAudio();
      driveEmus(true);
      if (controls.isLocked) controls.unlock();
      $('#start').hidden = true; $('#menu').hidden = true; together.enter({ inside: true, vr: true });
      for (const c of items) if (c.kind === 'console' && c.emu) c.emu.resumeAudio();
      setTimeout(doContinue, 700);
    },
    onSessionEnd: () => { for (const c of items) if (c.kind === 'console') c.emu?.autosave?.(); seated = null; together.enter({ vr: false }); driveEmus(false); if (!sit) showStart(true); },
  },
  menuData: {
    games: () => games,
    systemLabel: (s) => SYSTEMS[s]?.label || s,
    takeGame: (c) => { if (c.inConsole) ejectCart(c.inConsole, false); c.group.visible = true; loadLabel(c); hold(c); },
    playGame: (c, gun) => quickPlay(c, gun), isGunGame: (c) => !!c.gun,
    channels: () => [
      ...channels.map((c, i) => ({ label: `CH ${chNum(i)} · ${c.name}`, select: () => { const t = watchTarget(); if (t) { setTVSource(t, 'ch:' + i); sitAt(t); } } })),
      ...shows.map((s, i) => ({ label: `On demand · ${s.name}`, select: () => { const t = watchTarget(); if (t) { setTVSource(t, 'show:' + i); sitAt(t); } } })),
    ],
    roomStyles: () => [['', 'Classic'], ...HW.PKG.rooms.map((r) => [r.id, r.name])].map(([id, name]) => ({ id, name, active: id === (activeRoomStyle()?.id || '') })),
    surprise, played, clock: () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (battery ? ` · headset ${Math.round(battery.level * 100)}%${battery.charging ? ', charging' : ''}` : ''),
    recent: recentGames, isFav, toggleFav, status: statusRows, roomRows,
    players: () => playerRows(), game: () => gameMenu(),
    setRoomStyle: (id) => { if (together.guest) return toast(`${together.peer?.name || 'The other player'} picks the room while you're visiting.`, true); settings.roomStyle = id; saveSettings(); xr.markReenter(); location.reload(); },
    comfort: () => settings,
    setComfort: (k, v) => xr.setComfort(k, v),
    exitVR: () => xr.exit(),
    web: () => { // the web TV you're sitting at or last looked at
      const tv = (sit?.tv?.web && sit.tv) || (lastTV?.web && lastTV) || tvs.find((t) => t.web && t.source === SOURCE_WEB);
      if (!tv) return null;
      const browsing = sit?.tv === tv && sit.kind === 'browse';
      return {
        note: `${tv.m.name} · ${tv.web.title || tv.web.url || 'online'}`,
        controls: [
          ...(browsing ? [] : [{ label: 'Sit and browse this TV', fn: () => enterSit(tv, 'browse'), close: true }]),
          { label: '◀ Back', fn: () => webTV.nav(tv, 'back') }, { label: '▶ Forward', fn: () => webTV.nav(tv, 'forward') },
          { label: '⟳ Reload', fn: () => webTV.nav(tv, 'reload') },
          { label: 'Hang up', sub: 'Disconnect', fn: () => hangUpTV(tv), close: true },
        ],
        bookmarks: bookmarks(),
        open: (url) => { webTV.nav(tv, 'go', url); if (!browsing) enterSit(tv, 'browse'); },
      };
    },
    drive: () => helper.mac ? null : GD.inApp()
      ? { label: GD.tokenValid() ? `Google Drive: ${GD.minutesLeft()} min left · how to renew` : 'How to connect Google Drive', note: 'Sign in from the Quest Browser, then open the app from there.' }
      : { label: GD.tokenValid() ? `Google Drive: ${GD.minutesLeft()} min left · renew` : 'Connect Google Drive', note: 'Google sign-in happens outside VR; you come straight back in afterwards.' },
    driveLogin: () => {
      if (GD.inApp()) return toast('Sign in from the Quest Browser: open ' + GD.redirectUri() + ' → Settings → Connect Google Drive, then tap Open RetroDen VR.', false, 12000);
      xr.markReenter(); xr.exit(); setTimeout(() => GD.login(), 300);
    },
  },
});
xr.boot(); // ?vr=1 / "Back to VR": ask for the session now, while the launch's user activation is fresh (the room loads behind it)

// ============================================================ the window follows the time of day
const WINDOW_LIGHT = { night: { r: 0.16, g: 0.2, b: 0.42 }, dawn: { r: 0.55, g: 0.42, b: 0.45 }, day: { r: 0.85, g: 0.92, b: 1.05 }, dusk: { r: 0.75, g: 0.42, b: 0.3 } };
setInterval(() => { const p = settings.realSky === false ? 'night' : M.skyPhase(); if (p !== sky) { sky = p; M.setSky(room, sky); light.soon(); } }, 60000);

// ============================================================ light (js/bake.js)
const BIG = new Set(['tv', 'console', 'turntable']); // things worth a shadow; small ones are picked up all the time
const light = createBake({
  renderer, scene, room: () => room.mats, windowAt: () => ({ ...(L.window === 'north' ? { s: 2, u0: 4.8, u1: 6.4 } : { s: 3, u0: 1.6, u1: 3.2 }), v0: 1.05, v1: 2.15, ...WINDOW_LIGHT[sky] }),
  skip: (o) => o === room.group || o.name === 'shelf-batch' || o.name === 'vrmenu-panel' || (o.userData.item && (o.userData.item.held || !BIG.has(o.userData.item.kind))),
  boxes: () => [...shelf.parked].map((c) => [c.bounds, [0.2, 0.2, 0.21]]),
});
light.hide = () => [...scene.children.filter((o) => o.name === 'vrmenu-panel' || o.userData.noMirror), ...(held ? [held.group] : [])];
let bigThings = '', bigAt = 0;
function relight(now) { // shadows follow when something sizeable is moved
  if (now - bigAt < 700 || !light.ready) return; bigAt = now;
  if (xr.on && items.some((c) => c.kind === 'console' && c.emu)) return; // not while a game needs the headset's processor
  let k = ''; for (const i of items) if (BIG.has(i.kind)) { const p = i.group.position; k += i.held ? '-' : `${Math.round(p.x * 25)},${Math.round(p.y * 25)},${Math.round(p.z * 25)},${Math.round(i.group.rotation.y * 12)},${i.scale || 1};`; }
  if (k !== bigThings) { if (bigThings) light.soon(); bigThings = k; }
}

// ============================================================ loop
const clock = new THREE.Clock();
let labelTick = 0, battery = null; navigator.getBattery?.().then((b) => { battery = b; }).catch(() => {});
const fps = { n: 0, at: 0, now: 0 };
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const now = performance.now();
  fps.n++; if (now - fps.at > 1000) { fps.now = fps.at && now - fps.at < 3000 ? Math.round(fps.n * 1000 / (now - fps.at)) : 0; fps.n = 0; fps.at = now; }
  countTime(now);
  if (xr.on) xr.update(dt);
  move(dt); updateSit(dt);
  if (controls.isLocked && !sit) target = pick(); else target = xr.on ? xr.target : null;
  if (held && !xr.on) {
    const base = held.kind === 'record' ? 1.1 : held.kind === 'console' && held.m.kind === 'handheld' ? -0.15 : 0.12;
    if (held.kind === 'gun') held.group.rotation.set(0, 0.05, 0); else held.group.rotation.set(base, heldRot, 0);
  }
  pads.update(dt); showPadAim();
  tickEmus(now);
  for (const tv of tvs) updateTV(tv, now, camera.position);
  updateModems(now, camera.position);
  updateGuns();
  updateHardware(now);
  updateTogether(dt, now);
  shelf.update(camera.position);
  HW.flushCords(); // cables that moved: one draw per colour
  light.updateTVs(tvs, camera.position, now); light.step(); relight(now);
  updateBlow(dt);
  updateTurntable(dt);
  renderHint();
  // lazy cartridge labels near the player
  if ((labelTick += dt) > 0.2) {
    labelTick = 0;
    let started = 0;
    for (const c of games) {
      if (c.labelState || labelLoads > 6 || started > 3 || shelf.isParked(c)) continue; // on the shelf only spines show
      const p = c.group.getWorldPosition(_v1);
      if (c.group.visible && p.distanceTo(camera.position) < 2.4) { loadLabel(c); started++; }
    }
    if (labelsLoaded > 180) {
      const far = games.filter((c) => c.labelState === 'done' && !c.held && !c.inConsole).sort((a, b) => b.group.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position) - a.group.getWorldPosition(_v1).distanceTo(camera.position));
      far.slice(0, 30).forEach(unloadLabel);
    }
  }
  renderer.render(scene, camera);
}

// ============================================================ Google Drive library (no Mac helper)
async function useDrive(justSignedIn) {
  if (!GD.tokenValid() && !(await GD.loadCachedTree())) return false; // never connected on this device
  try { await GD.startWorker(); } catch (e) { toast(e.message, true, 8000); return false; }
  let t = await GD.loadCachedTree();
  if (GD.tokenValid() && (justSignedIn || !t || Date.now() - t.at > 10 * 60 * 1000)) {
    const w = $('#helper-warning'); w.hidden = false; w.innerHTML = '<b>Reading your Google Drive…</b>';
    try { t = await GD.refresh((n) => { w.innerHTML = `<b>Reading your Google Drive…</b> ${n} files`; }); }
    catch (e) { toast('Google Drive: ' + e.message + (t ? ' (using the last copy of your library)' : ''), true, 9000); }
    w.hidden = true;
  } else if (!GD.tokenValid()) toast('Google Drive login expired: games you\'ve played before still work. Connect again in Settings for TV and new games.', true, 9000);
  if (!t) return false;
  helper.drive = true; helper.ok = true; helper.status = GD.get('/api/status');
  return true;
}
function driveHTML() {
  const c = GD.config(), n = GD.counts(), live = GD.tokenValid();
  const app = GD.inApp();
  const linkRow = live && !app ? `<p>Quest app: open it with this login <a class="btn" href="${esc(GD.handoffLink(GD.APP_PKGS.vr, true))}">Open RetroDen VR</a> <a class="btn" href="${esc(GD.handoffLink(GD.APP_PKGS.window))}">Open RetroDen Setup</a> <button id="s-gd-copy">Copy login code</button></p>` : '';
  const appRow = app ? `<p><b>Signing in:</b> Google's page can't open inside the app. In the <b>Quest Browser</b>, open <b>${esc(GD.redirectUri())}</b> → Settings → Connect Google Drive, then tap <b>Open RetroDen VR</b>. If that does nothing, tap Copy login code there and paste it here:</p>
    <div class="row"><input id="s-gd-code" placeholder="RD1~…" autocomplete="off"><button id="s-gd-paste">Use code</button></div>` : '';
  return `<p>${helper.drive ? 'In use: no Mac helper found, so your library comes from Google Drive.' : helper.ok ? 'Not in use while the Mac helper is connected.' : ''}
    ${live ? `Signed in (${GD.minutesLeft()} min left).` : 'Not signed in.'} ${n ? `${n.files} files in “${esc(n.name)}”, read ${new Date(n.at).toLocaleString()}.` : ''}</p>
    <p class="meta">Make a folder called <b>RetroDen</b> in your Google Drive with ROMs, Channels, Shows, Custom and Packages inside, like the Mac library. It stays private: only your Google login can read it. A login lasts an hour; games you've played are kept on this device, TV and new games need a fresh login.</p>
    <label>Drive folder (optional: a link to the folder if it isn't called RetroDen)<input id="s-gd-folder" value="${esc(c.folder || '')}" placeholder="https://drive.google.com/drive/folders/…"></label>
    <div class="row">${app && !live ? '' : `<button class="pri" id="s-gd-connect">${live ? 'Read my Drive again' : 'Connect Google Drive'}</button>`} ${n || live ? '<button id="s-gd-forget">Forget Google Drive</button>' : ''}</div>${linkRow}${appRow}`;
}
function bindDrive() {
  const f = $('#s-gd-folder'); if (!f) return;
  f.onchange = () => { try { GD.setFolder(f.value); } catch (e) { toast(e.message, true); } };
  if ($('#s-gd-copy')) $('#s-gd-copy').onclick = async () => { try { await navigator.clipboard.writeText(GD.loginCode()); toast('Login code copied. Paste it in the RetroDen app (Settings → Google Drive). It works for under an hour; keep it private.'); } catch { prompt('Copy this login code:', GD.loginCode()); } };
  if ($('#s-gd-paste')) $('#s-gd-paste').onclick = () => { try { GD.useLoginCode($('#s-gd-code').value); location.reload(); } catch (e) { toast(e.message, true, 8000); } };
  if (!$('#s-gd-connect')) { if ($('#s-gd-forget')) $('#s-gd-forget').onclick = () => { GD.forget(); location.reload(); }; return; }
  $('#s-gd-connect').onclick = async () => {
    try { GD.setFolder(f.value); } catch (e) { return toast(e.message, true); }
    if (!GD.tokenValid()) return GD.login();
    toast('Reading your Google Drive…');
    try { await GD.startWorker(); await GD.refresh(); location.reload(); } catch (e) { toast('Google Drive: ' + e.message, true, 8000); }
  };
  if ($('#s-gd-forget')) $('#s-gd-forget').onclick = () => { GD.forget(); location.reload(); };
}

// ============================================================ boot
(async function boot() {
  try { await SP.handleRedirect(); } catch (e) { toast('Spotify login failed: ' + e.message, true); }
  const dr = GD.handleRedirect(), dh = GD.takeHandoff();
  if (dr && dr !== 'done') toast(dr, true, 8000);
  if (dh === 'expired') toast('That Google Drive link has expired. Connect again in the Quest Browser.', true, 8000);
  try {
    helper.status = await helper.get('/api/status');
    helper.ok = helper.status.app === 'retroden-helper';
  } catch { helper.ok = false; }
  if (!helper.ok && !helper.viaWifi) await useDrive(dr === 'done' || dh === true);
  if (helper.ok) {
    let ch, sh;
    [library, ch, customAssets, sh] = await Promise.all([
      helper.get('/api/library').catch(() => ({ systems: [] })),
      helper.get('/api/channels').catch(() => ({ channels: [] })),
      helper.get('/api/custom').catch(() => ({ posters: [], misc: [] })),
      helper.get('/api/shows').catch(() => ({ shows: [] })),
    ]);
    driveChannelData = ch.channels || []; driveShowData = sh.shows || [];
    if (helper.mac && !(helper.status.features || []).includes('proxy')) toast('Your helper is updating to support Internet Archive TV. It refreshes itself within 30 minutes.', false, 8000);
  } else {
    const w = $('#helper-warning'); w.hidden = false;
    if (GD.inApp() || /OculusBrowser|Quest|Android/i.test(navigator.userAgent)) w.innerHTML = `<b>No library yet.</b> Your games come from the RetroDen folder in your Google Drive: open the menu (Tab) → Settings → Google Drive.${GD.inApp() ? ' Sign in from the Quest Browser and open the app from there.' : ''}`;
    else w.innerHTML = `<b>Can't reach the RetroDen helper.</b> If it's installed on this Mac, open the room from it instead: <a href="${esc(LOCAL_URL)}">${esc(LOCAL_URL)}</a> (browsers like Chrome now block websites from reaching apps on your computer unless you allow "Local network access" for the site). Your room layout follows you there; settings, save states and imported packages are kept separately for each address.<br>Not installed yet? It connects your library (ROMs, TV shows, labels), native RetroArch and the TV browsers. Install it once with this command in Terminal:<code>curl -fsSL ${esc(INSTALL_URL)} | bash</code>Until then you can still drag ROM files onto this window.`;
  }
  followRenames();
  buildChannels(driveChannelData, driveShowData);
  try { await loadPackages(); } catch (e) { toast('Packages failed to load: ' + e.message, true, 8000); }
  try { await buildRoom(); }
  catch (e) { if (!settings.roomStyle) throw e; settings.roomStyle = ''; saveSettings(); toast('That room style is broken, back to Classic: ' + e.message, true, 8000); return setTimeout(() => location.reload(), 2500); }
  await buildWorld();
  scene.traverse((o) => { if (o.isLight) o.visible = false; }); light.bake();
  renderContinue();
  renderQuick();
  loadAllIA();
  // Drive video lengths are measured in the background; pick them up for the live schedule.
  // Keep asking until every file has a length (at most ~30 min).
  let durPolls = 0;
  const pollDurations = async () => {
    const r = await helper.get('/api/channels').catch(() => null);
    let missing = !r;
    if (r) {
      driveChannelData = r.channels || [];
      for (const c of driveChannelData) { const ch = channels.find((x) => x.kind === 'drive' && x.name === c.name); if (!ch || !c.files) continue; c.files.forEach((f, k) => { if (f.duration) { if (ch.items[k]) ch.items[k].duration = f.duration; } else if (typeof f !== 'string') missing = true; }); }
    }
    if (missing && ++durPolls < 20) setTimeout(pollDurations, 90000);
  };
  if (helper.mac) setTimeout(pollDurations, 90000);
  updateChips();
  if (SP.isLoggedIn()) SP.initPlayer();
  if (helper.mac && (helper.status.features || []).includes('party')) { together.start(); renderPlayers(); }
  renderer.setAnimationLoop(frame); // same as requestAnimationFrame on a monitor; the headset's frame loop in VR
  xr.libraryReady();
  if (location.hash === '#debug') window.RD = { screenshot, gameMenu, setSkyNow: (p) => { sky = p; M.setSky(room, p); light.soon(100); }, tidyUp, surprise, times, played, findStates, fps, doContinue, voice, hangUpTV, placeAt, turntable, scene, undo, moves, setLights, cycleLights, get lights() { return lightLevel; }, statusRows, roomRows, swapPlayers, recentGames, toggleFav, isFav, renderContinue, webTV, dialUp, problems, settings, together, sender, liveItems, applyLive, gameMenu, playerRows, seats, takeSeat, standUp, remoteTV, get seated() { return seated; }, get target() { return target; }, cycleChannel, pads, guns, aimGun, setTVScale, tvMaxScale, driveEmus, renderer, xr, shelf, light, perfLOD: () => shelf.update(camera.position), serialize, blowCart, get blowing() { return blowing; }, HW, plugIn, unplug, playingWith, importPackageFiles, channels: () => channels, shows: () => shows, setTVSource, renderLive, scene, camera, items, tvs, games, helper, turntable, enterSit, exitSit, powerConsole, quickPlay, controls, hold, loadLabel, createSleeve, takeRecordOut, putOnTurntable, toggleNeedle, toggleTurntable, actionsFor, pick, toggleMenu, modems, webTV, dialUp, hangUp, tvUnder, webClickAt, get sit() { return sit; }, get held() { return held; } };
})();
