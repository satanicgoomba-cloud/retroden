// Hardware: placeholder box models for every system (console, handheld or cabinet),
// their controllers and AV cables, plus local "packages" that replace any of them
// with your own .glb models and rename anything. Packages never leave your machine.
import { rangeStyle } from './lightgun.js';
import * as THREE from 'three';
import { fuse } from './fuse.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mat, box, cyl, canvasTex, makeScreenMaterial } from './models.js';

// ---------------------------------------------------------------- default hardware
// kind: console (plugs into a TV) | handheld (own screen, pick up to play) | cabinet (own screen, floor-standing)
// size: [w, h, d] metres. slot: top | front | disc. pad: pad | stick | remote (wireless) | none
// pads: how many controllers sit in front of it. screen: [w, h] for handhelds / cabinets.
export const HARDWARE = {
  nes:       { kind: 'console', size: [0.26, 0.085, 0.21], color: 0xb8b8b4, accent: 0x55555a, slot: 'front', pad: 'pad', pads: 2 },
  snes:      { kind: 'console', size: [0.24, 0.07, 0.2], color: 0xc4c4c8, accent: 0x7a6fa8, slot: 'top', pad: 'pad', pads: 2 },
  n64:       { kind: 'console', size: [0.26, 0.075, 0.19], color: 0x2c2c30, accent: 0x55555c, slot: 'top', pad: 'pad', pads: 2 },
  genesis:   { kind: 'console', size: [0.28, 0.06, 0.21], color: 0x141416, accent: 0xb02020, slot: 'top', pad: 'pad', pads: 2 },
  sms:       { kind: 'console', size: [0.3, 0.07, 0.16], color: 0x18181a, accent: 0xb02020, slot: 'top', pad: 'pad', pads: 2 },
  sg1000:    { kind: 'console', size: [0.28, 0.07, 0.15], color: 0xe8e4dc, accent: 0xb02020, slot: 'top', pad: 'pad', pads: 2 },
  s32x:      { kind: 'console', size: [0.28, 0.1, 0.21], color: 0x141416, accent: 0xd0a020, slot: 'top', pad: 'pad', pads: 2 },
  segacd:    { kind: 'console', size: [0.28, 0.1, 0.22], color: 0x151517, accent: 0x2060c0, slot: 'disc', pad: 'pad', pads: 2 },
  dreamcast: { kind: 'console', size: [0.19, 0.076, 0.196], color: 0xe8e8e6, accent: 0xe05020, slot: 'lid', pads: 4 },
  saturn:    { kind: 'console', size: [0.27, 0.075, 0.22], color: 0x3a3a40, accent: 0x6080c0, slot: 'disc', pad: 'pad', pads: 2 },
  psx:       { kind: 'console', size: [0.27, 0.06, 0.19], color: 0xbdbdc2, accent: 0x3050a0, slot: 'disc', pad: 'pad', pads: 2 },
  ps2:       { kind: 'console', size: [0.3, 0.075, 0.18], color: 0x141416, accent: 0x2040a0, slot: 'disc', pad: 'pad', pads: 2 },
  gc:        { kind: 'console', size: [0.16, 0.11, 0.16], color: 0x3c3470, accent: 0x9090a8, slot: 'disc', pad: 'pad', pads: 2 },
  wii:       { kind: 'console', size: [0.2, 0.05, 0.22], color: 0xf2f2f0, accent: 0x40a0ff, slot: 'disc', pad: 'remote', pads: 2 },
  '3do':     { kind: 'console', size: [0.3, 0.07, 0.24], color: 0x202022, accent: 0xc0a040, slot: 'disc', pad: 'pad', pads: 1 },
  pce:       { kind: 'console', size: [0.14, 0.04, 0.14], color: 0xececec, accent: 0xe06010, slot: 'front', pad: 'pad', pads: 1 },
  atari2600: { kind: 'console', size: [0.34, 0.07, 0.23], color: 0x161616, accent: 0x6b4321, slot: 'top', pad: 'stick', pads: 2 },
  atari7800: { kind: 'console', size: [0.3, 0.07, 0.22], color: 0x1a1a1a, accent: 0xb0b0b0, slot: 'top', pad: 'stick', pads: 2 },
  coleco:    { kind: 'console', size: [0.34, 0.07, 0.22], color: 0x202020, accent: 0x707070, slot: 'top', pad: 'stick', pads: 2 },
  jaguar:    { kind: 'console', size: [0.25, 0.08, 0.22], color: 0x111111, accent: 0xc02020, slot: 'top', pad: 'pad', pads: 1 },
  arcade:    { kind: 'cabinet', size: [0.7, 1.75, 0.75], color: 0x1c1c3a, accent: 0xe02060, slot: 'front', pad: 'none', pads: 0, screen: [0.5, 0.38] },
  supergun:  { kind: 'console', size: [0.3, 0.07, 0.22], color: 0x23252e, accent: 0xe02060, slot: 'top', pad: 'stick', pads: 2 }, // the arcade box for a TV
  gb:        { kind: 'handheld', size: [0.09, 0.148, 0.032], color: 0xc9c6bc, accent: 0x7b8b4a, slot: 'top', screen: [0.047, 0.043] },
  gbc:       { kind: 'handheld', size: [0.078, 0.133, 0.027], color: 0x7a3aa0, accent: 0x222222, slot: 'top', screen: [0.044, 0.04] },
  gba:       { kind: 'handheld', size: [0.144, 0.082, 0.025], color: 0x4b3f8a, accent: 0x222222, slot: 'top', screen: [0.061, 0.041] },
  nds:       { kind: 'handheld', size: [0.133, 0.085, 0.029], color: 0x2a2a2e, accent: 0x666666, slot: 'top', screen: [0.062, 0.093], portrait: true },
  gg:        { kind: 'handheld', size: [0.21, 0.113, 0.038], color: 0x1d1d1f, accent: 0x2050c0, slot: 'top', screen: [0.065, 0.049] },
  lynx:      { kind: 'handheld', size: [0.27, 0.11, 0.04], color: 0x2a2a2a, accent: 0xd0a020, slot: 'top', screen: [0.08, 0.05] },
  ngp:       { kind: 'handheld', size: [0.13, 0.085, 0.027], color: 0x3a3a3c, accent: 0x2090d0, slot: 'top', screen: [0.05, 0.047] },
  ws:        { kind: 'handheld', size: [0.074, 0.121, 0.024], color: 0xe6e3dc, accent: 0x5050a0, slot: 'top', screen: [0.046, 0.03], },
  vb:        { kind: 'handheld', size: [0.22, 0.11, 0.11], color: 0x5a1010, accent: 0x111111, slot: 'top', screen: [0.08, 0.04] },
  psp:       { kind: 'handheld', size: [0.17, 0.074, 0.023], color: 0x18181a, accent: 0x777777, slot: 'top', screen: [0.096, 0.054] },
};
// AV inputs per TV model (package can change these)
export const TV_INPUTS = { console58: 1, portable74: 1, wood83: 2, black94: 2, silver03: 3, panel16: 3, grand75: 5, proj87: 5, giant96: 5 };

// ---------------------------------------------------------------- packages
// A package is a folder (or .zip) with package.json + model files. See PACKAGES.md.
const loader = new GLTFLoader();
// Some models are far denser than anything their size needs (a controller with 200,000 triangles): thin the heavy
// meshes out once, when the file loads. Same outline, textures and part names.
const HEAVY = 6000;
let simplifier = null;
async function slim(root) {
  const heavy = []; root.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && !Object.keys(o.geometry.morphAttributes).length && (o.geometry.index?.count || o.geometry.attributes.position.count) / 3 > HEAVY) heavy.push(o); });
  if (!heavy.length) return;
  try {
    simplifier = simplifier || import('https://cdn.jsdelivr.net/npm/meshoptimizer@0.22.0/meshopt_simplifier.module.js').then(async (m) => { await m.MeshoptSimplifier.ready; return m.MeshoptSimplifier; });
    const S = await simplifier, done = new Map();
    for (const o of heavy) {
      if (!done.has(o.geometry)) {
        let g = o.geometry.clone();
        for (const n of Object.keys(g.attributes)) if (n === 'tangent') g.deleteAttribute(n);
        if (!g.index) g = mergeVertices(g);
        const p = g.attributes.position, flat = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) { flat[i * 3] = p.getX(i); flat[i * 3 + 1] = p.getY(i); flat[i * 3 + 2] = p.getZ(i); }
        const [idx] = S.simplify(new Uint32Array(g.index.array), flat, 3, HEAVY * 3, 0.01);
        if (idx.length < g.index.count * 0.8) g.setIndex(new THREE.BufferAttribute(idx, 1)); else g = o.geometry;
        done.set(o.geometry, g);
      }
      o.geometry = done.get(o.geometry);
    }
  } catch (e) { simplifier = null; console.warn('Could not thin out a heavy model:', e.message); } // offline etc.: use it as it is
}
// Model textures of 2048 or 4096 pixels cost a headset 22 or 89 MB each in memory; nothing in a room is big enough to need them.
const TEX_MAX = 1024;
async function shrinkTextures(root) {
  const seen = new Set(), jobs = [];
  root.traverse((o) => { for (const m of [].concat(o.material || [])) for (const k of Object.keys(m)) { const t = m[k]; if (t?.isTexture && t.source && !seen.has(t.source)) { seen.add(t.source); jobs.push(t.source); } } }); // (textures can share one picture)
  await Promise.all(jobs.map(async (src) => {
    const im = src.data, w = im?.width || 0, h = im?.height || 0, k = TEX_MAX / Math.max(w, h);
    if (!(k < 1) || typeof createImageBitmap !== 'function') return;
    try { // the same options the model loader used: colours and see-through edges stay as they were
      const small = await createImageBitmap(im, { resizeWidth: Math.max(1, Math.round(w * k)), resizeHeight: Math.max(1, Math.round(h * k)), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'none' });
      im.close?.(); src.data = small; src.needsUpdate = true;
    } catch { /* keep it as it is */ }
  }));
}
const glbCache = new Map(); // url -> THREE.Group (template)
export const PKG = { active: [], names: {}, systems: {}, hardware: {}, controllers: {}, tvs: {}, media: {}, room: null, rooms: [], errors: [] };

// sources: [{ id, json, resolve(path) -> Promise<url> }]
export async function applyPackages(sources) {
  PKG.active = []; PKG.errors = []; PKG.rooms = [rangeStyle()]; // the light gun room is always there
  for (const k of ['names', 'systems', 'hardware', 'controllers', 'tvs', 'media']) PKG[k] = {};
  for (const src of sources) {
    const j = src.json || {};
    PKG.active.push({ id: src.id, name: j.name || src.id, version: j.version || '' });
    deepMerge(PKG.names, j.names || {});
    for (const sec of ['systems', 'hardware', 'controllers', 'tvs', 'media']) {
      for (const [id, entry] of Object.entries(j[sec] || {})) {
        if (!entry || typeof entry !== 'object') continue;
        const prev = PKG[sec][id] || {}, e = { ...prev, ...entry };
        for (const k of ['color', 'accent', 'cartColor']) if (k in entry) { const c = colorOf(entry[k]); if (c !== undefined) e[k] = c; else if (k in prev) e[k] = prev[k]; else delete e[k]; }
        if (entry.model) {
          try { e._url = await src.resolve(entry.model); await loadGLB(e._url, entry.label); }
          catch (err) { PKG.errors.push(`${src.id}: ${entry.model}: ${err.message || err}`); if (prev._url) e._url = prev._url; else delete e._url; } // keep the earlier package's model
        }
        PKG[sec][id] = e;
      }
    }
    for (const [key, r] of Object.entries(j.rooms || {})) if (r && typeof r === 'object') PKG.rooms.push(await resolveRoom(src, key, r));
  }
  return PKG;
}
// Room style: resolve every path; a model or image that fails is reported and left out, never the whole room.
async function resolveRoom(src, key, r) {
  const url = async (p) => { try { return await src.resolve(p); } catch (err) { PKG.errors.push(`${src.id}: rooms.${key}: ${p}: ${err.message || err}`); return null; } };
  // a hand-written package can get a field's type wrong: keep what's usable, drop the rest (never throw)
  const arr = (v) => (Array.isArray(v) ? v : []);
  const nums = (v, n) => (Array.isArray(v) && v.length >= n && v.slice(0, n).every(Number.isFinite) ? v.slice(0, n) : undefined);
  const num = (v) => (Number.isFinite(v) ? v : undefined);
  const out = { id: `${src.id}:${key}`, name: typeof r.name === 'string' ? r.name : key, layout: typeof r.layout === 'string' ? r.layout : undefined, hide: arr(r.hide).filter((h) => typeof h === 'string'), decor: [], posters: [] };
  if (r.light && typeof r.light === 'object') out.light = { color: typeof r.light.color === 'string' ? r.light.color : undefined, intensity: num(r.light.intensity) };
  for (const k of ['floor', 'wall', 'wainscot', 'ceiling', 'baseboard', 'rug']) {
    const v = r[k];
    if (typeof v === 'string' || v === false) { out[k] = v; continue; }
    if (!v || typeof v !== 'object') continue;
    const o = { ...v, repeat: nums(v.repeat, 2), size: nums(v.size, 2), position: nums(v.position, 2), height: num(v.height), roughness: num(v.roughness) };
    if (typeof v.texture === 'string') o._url = await url(v.texture);
    out[k] = o;
  }
  const place = (d) => ({ position: nums(d.position, 3) || nums(d.position, 2) && [d.position[0], 1.6, d.position[1]] || [0, 0, 0], rotation: num(d.rotation) || 0, height: num(d.height), width: num(d.width), length: num(d.length) });
  for (const d of arr(r.decor)) {
    if (typeof d?.model !== 'string') continue;
    const u = await url(d.model); if (!u) continue;
    const scale = num(d.scale) ?? nums(d.scale, 3);
    const light = d.light && typeof d.light === 'object' ? { color: typeof d.light.color === 'string' ? d.light.color : undefined, intensity: num(d.light.intensity), distance: num(d.light.distance), decay: num(d.light.decay), y: num(d.light.y) } : undefined;
    out.decor.push({ model: d.model, _url: u, ...place(d), scale, surface: !!d.surface, light });
  }
  for (const p of arr(r.posters)) { if (typeof p?.image !== 'string') continue; const u = await url(p.image); if (u) out.posters.push({ image: p.image, _url: u, ...place(p), width: num(p.width) }); }
  return out;
}
// Load the chosen room's decor models (only that room's, in parallel). Pieces that fail are dropped with a message.
export async function preloadDecor(style) {
  const bad = [];
  await Promise.all(style.decor.map((d) => loadGLB(d._url).catch((err) => { bad.push(d); PKG.errors.push(`rooms: ${d.model}: ${err.message || err}`); })));
  style.decor = style.decor.filter((d) => !bad.includes(d));
}
// 0x888888, '#888888', '0x888888', '888888' -> number; anything else -> undefined
function colorOf(v) {
  if (Number.isFinite(v)) return v;
  if (typeof v !== 'string') return undefined;
  const s = v.trim(), m = /^(?:#|0x)?([0-9a-f]{6})$/i.exec(s);
  if (m) return parseInt(m[1], 16);
  const m3 = /^#([0-9a-f]{3})$/i.exec(s); if (m3) return parseInt(m3[1].replace(/./g, (c) => c + c), 16); // '#f00'
  return THREE.Color.NAMES[s.toLowerCase()]; // CSS names like 'red' kept working before
}
// package transforms: [x, y, z] degrees, or one number = turn around Y
const vec3 = (v) => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(Number.isFinite) ? v.slice(0, 3) : null);
const rotOf = (r) => (vec3(r) || (Number.isFinite(r) ? [0, r, 0] : null))?.map((d) => THREE.MathUtils.degToRad(d)) || null;
function deepMerge(a, b) { for (const [k, v] of Object.entries(b)) { if (v && typeof v === 'object' && !Array.isArray(v)) { a[k] = a[k] || {}; deepMerge(a[k], v); } else a[k] = v; } return a; }
// parts code looks for by name, or moves, stay separate when a model's other parts are joined
const KEEP = 'slot|power|reset|led|lid|screen|label|spine|cord|av_|pad_port|lamp|door|tray|needle|arm|platter';
const safeName = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function loadGLB(url, label) {
  if (glbCache.has(url)) return glbCache.get(url);
  const gltf = await loader.loadAsync(url);
  gltf.scene.traverse((o) => { if (o.isMesh && !o.geometry.attributes.normal) o.geometry.computeVertexNormals(); });
  if (!gltf.animations?.length) fuse(gltf.scene, new RegExp(`^(${KEEP}${label ? '|' + safeName(label) : ''})`, 'i'));
  await slim(gltf.scene);
  await shrinkTextures(gltf.scene);
  glbCache.set(url, gltf.scene);
  return gltf.scene;
}
// Instance a package model: clone, apply transform, return { root, find(name) }.
function instance(entry) {
  const tpl = glbCache.get(entry._url);
  if (!tpl) return null;
  const root = tpl.clone(true);
  root.traverse((o) => { if (o.isMesh) { if (o.material) { const share = o.material.uuid; o.material = o.material.clone(); o.material.userData = { ...o.material.userData, shareKey: share }; } } });
  const holder = new THREE.Group();
  if (vec3(entry.scale)) root.scale.fromArray(vec3(entry.scale)); else if (Number.isFinite(entry.scale) && entry.scale > 0) root.scale.setScalar(entry.scale);
  if (rotOf(entry.rotation)) root.rotation.set(...rotOf(entry.rotation));
  if (vec3(entry.offset)) root.position.fromArray(vec3(entry.offset));
  holder.add(root);
  holder.updateMatrixWorld(true);
  const find = (name) => { let hit = null; root.traverse((o) => { if (!hit && o.name && o.name.toLowerCase() === name.toLowerCase()) hit = o; }); return hit; };
  return { root: holder, find };
}
// A room-style decor model, as loaded (fitting and placement happen in the room builder).
export function instanceDecor(d) { return d?._url ? instance({ _url: d._url })?.root || null : null; }
// Put an anchor at a package node (by name) or at json coords, else at the default.
function anchor(parent, name, inst, entry, fallback) {
  const a = new THREE.Object3D(); a.name = name;
  const node = inst?.find(name);
  const coords = entry?.anchors?.[name];
  if (coords) a.position.fromArray(coords);
  else if (node) { parent.updateMatrixWorld(true); a.position.copy(parent.worldToLocal(node.getWorldPosition(new THREE.Vector3()))); }
  else if (fallback) a.position.fromArray(fallback);
  parent.add(a);
  return a;
}
export function nameFor(section, id, fallback) {
  return PKG.names?.[section]?.[id] || PKG[section === 'consoles' ? 'hardware' : section]?.[id]?.name || fallback;
}

// ---------------------------------------------------------------- screens for handhelds / cabinets
function screenPlane(w, h, crt) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), makeScreenMaterial({ crt, w, h, res: [240, 160] }));
  m.name = 'screen';
  return m;
}
function useMeshAsScreen(mesh, crt) {
  mesh.geometry.computeBoundingBox();
  const s = new THREE.Vector3(); mesh.geometry.boundingBox.getSize(s);
  const dims = [s.x, s.y, s.z].sort((a, b) => b - a);
  mesh.material = makeScreenMaterial({ crt, w: dims[0], h: dims[1], res: [240, 160] });
  mesh.name = 'screen';
  return { w: dims[0], h: dims[1] };
}

// ---------------------------------------------------------------- consoles / handhelds / cabinets
// An upright arcade cabinet: shaped side panels with striped art, glowing marquee, sunken screen, control deck, coin door.
function cabinetBody(g, w, h, d, body, acc) {
  const F = d / 2, t = 0.022, black = mat(0x0b0b0d, { roughness: 0.5 }), trim = mat(0x1a1a1c, { roughness: 0.3 }), chrome = mat(0xb8bcc4, { roughness: 0.25, metalness: 0.8 });
  // the outline of a side panel, front to the right
  const pts = [[-F, 0], [F - 0.03, 0], [F - 0.03, 0.82], [F + 0.22, 0.9], [F + 0.24, 0.97], [F - 0.02, 1.08], [F - 0.09, 1.56], [F + 0.02, 1.64], [F + 0.02, h - 0.04], [F - 0.06, h], [-F + 0.05, h], [-F, h - 0.1]];
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const side = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 1 });
  const art = canvasTex(256, 512, (c, W, H) => {
    c.fillStyle = '#12143a'; c.fillRect(0, 0, W, H);
    const bands = ['#ff2a6d', '#ff7a2a', '#ffd23a', '#2ad0c8', '#3a6bff'];
    bands.forEach((b, i) => { c.strokeStyle = b; c.lineWidth = 20; c.beginPath(); c.moveTo(-20, H * 0.98 - i * 24); c.bezierCurveTo(W * 0.5, H * 0.95 - i * 24, W * 0.35, H * 0.4 - i * 24, W + 20, H * 0.3 - i * 24); c.stroke(); });
    c.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 46; i++) c.fillRect((i * 97) % W, (i * 61) % (H * 0.42), 2 + (i % 3 === 0), 2 + (i % 3 === 0));
    c.fillStyle = '#ffd23a'; c.beginPath(); c.arc(W * 0.32, H * 0.22, 34, 0, 7); c.fill(); c.fillStyle = '#12143a'; for (let i = 0; i < 4; i++) c.fillRect(W * 0.1, H * 0.225 + i * 9, W * 0.45, 2 + i);
  }, 'cabinet-side');
  const artMat = mat(0xffffff, { map: art, roughness: 0.4 });
  { const u = side.attributes.uv, p = side.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, (p.getX(i) + F) / (d + 0.24), p.getY(i) / h); }
  for (const s of [-1, 1]) { const m = new THREE.Mesh(side, artMat); m.rotation.y = -Math.PI / 2; m.position.x = s > 0 ? w / 2 : -w / 2 + t; g.add(m); }
  const W = w - 2 * t, slab = (y0, z0, y1, z1, m, th = 0.02) => { const l = Math.hypot(y1 - y0, z1 - z0), b = box(W, l, th, m, 0, (y0 + y1) / 2, (z0 + z1) / 2, g); b.rotation.x = Math.atan2(z1 - z0, y1 - y0); return b; };
  box(W, h - 0.1, 0.02, black, 0, (h - 0.1) / 2, -F + 0.02, g); box(W, 0.02, d - 0.12, black, 0, h - 0.015, 0, g);
  slab(0, F - 0.05, 0.82, F - 0.05, body); slab(0.82, F - 0.05, 0.9, F + 0.2, body);
  box(W, 0.085, 0.02, acc, 0, 0.935, F + 0.21, g);
  const deck = slab(0.965, F + 0.215, 1.075, F - 0.04, acc); // the control deck, tilted towards you
  const onDeck = (o, x, v) => { o.position.x = x; deck.updateMatrix(); o.position.copy(new THREE.Vector3(x, v, 0.016).applyMatrix4(deck.matrix)); o.rotation.x = deck.rotation.x + Math.PI / 2; g.add(o); return o; };
  for (const p of [-0.14, 0.12]) { const c = p < 0 ? 0xe02020 : 0x2a6bff;
    onDeck(cyl(0.02, 0.022, 0.006, trim, 0, 0, 0, null, 20), p - 0.05, 0); const st = onDeck(cyl(0.004, 0.004, 0.06, chrome, 0, 0, 0, null, 8), p - 0.05, 0), up = new THREE.Vector3(0, 0.035, 0).applyEuler(st.rotation); st.position.add(up);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.016, 14, 10), mat(c, { roughness: 0.2 })); ball.position.copy(st.position).add(up); g.add(ball);
    for (let i = 0; i < 3; i++) { const k = onDeck(cyl(0.0125, 0.0125, 0.012, mat([c, 0xf2c522, 0xf2f2f2][i], { roughness: 0.25 }), 0, 0, 0, null, 16), p + 0.01 + i * 0.034, 0.012 * Math.sin(i * 1.2)); k.position.y += 0.002; } }
  slab(1.08, F - 0.06, 1.56, F - 0.125, black, 0.01).position.z -= 0.035; // behind the glass
  slab(1.56, F - 0.11, 1.64, F - 0.0, trim);
  for (const x of [-0.16, 0.16]) for (let i = 0; i < 5; i++) box(0.09, 0.003, 0.004, black, x, 1.585 + i * 0.01, F - 0.07 + i * 0.013, g);
  const mq = canvasTex(512, 160, (c, A, B) => { const gr = c.createLinearGradient(0, 0, A, 0); gr.addColorStop(0, '#ff2a6d'); gr.addColorStop(0.5, '#ffb52a'); gr.addColorStop(1, '#2ac8ff'); c.fillStyle = gr; c.fillRect(0, 0, A, B); c.fillStyle = 'rgba(10,8,40,.82)'; c.beginPath(); c.roundRect(16, 14, A - 32, B - 28, 18); c.fill(); c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'italic 900 92px "Arial Black", Impact, sans-serif'; c.lineWidth = 10; c.strokeStyle = '#ff2a6d'; c.strokeText('ARCADE', A / 2, B / 2 + 4); c.fillStyle = '#ffe9a8'; c.fillText('ARCADE', A / 2, B / 2 + 4); }, 'cabinet-marquee');
  const m = new THREE.Mesh(new THREE.PlaneGeometry(W, h - 0.04 - 1.65), new THREE.MeshStandardMaterial({ map: mq, emissive: 0xffffff, emissiveMap: mq, emissiveIntensity: 0.9, roughness: 0.4 })); m.position.set(0, (h - 0.04 + 1.65) / 2, F + 0.012); m.name = 'marquee'; g.add(m);
  box(W, h - 0.04 - 1.65, 0.02, trim, 0, (h - 0.04 + 1.65) / 2, F - 0.001, g);
  box(0.26, 0.34, 0.012, trim, 0, 0.42, F - 0.036, g); box(0.24, 0.32, 0.008, black, 0, 0.42, F - 0.03, g); // coin door
  for (const x of [-0.055, 0.055]) { box(0.07, 0.1, 0.008, chrome, x, 0.48, F - 0.026, g); box(0.004, 0.028, 0.01, black, x, 0.5, F - 0.023, g); box(0.03, 0.03, 0.01, mat(0xd02818, { roughness: 0.3 }), x, 0.455, F - 0.023, g); box(0.05, 0.05, 0.006, chrome, x, 0.34, F - 0.026, g); }
  box(W, 0.1, 0.012, black, 0, 0.05, F - 0.034, g); // kick plate
}
export function makeHardware(system, label) {
  const base = HARDWARE[system] || HARDWARE.nes;
  const entry = PKG.hardware[system];
  const spec = { ...base, ...(entry || {}) };
  const [w, h, d] = spec.size;
  const g = new THREE.Group();
  const inst = entry?._url ? instance(entry) : null;
  const body = mat(spec.color, { roughness: 0.45 }), acc = mat(spec.accent ?? 0x333333, { roughness: 0.4 });
  let screen = null, sw = 0, sh = 0;

  if (inst) g.add(inst.root);
  else if (spec.kind === 'cabinet') {
    cabinetBody(g, w, h, d, body, acc);
  } else if (spec.kind === 'handheld') {
    box(w, h, d, body, 0, h / 2, 0, g);
    box(0.02, 0.006, 0.02, acc, -w * 0.3, h * 0.25, d / 2 + 0.002, g);     // d-pad
    box(0.008, 0.008, 0.004, acc, w * 0.3, h * 0.28, d / 2 + 0.002, g);    // buttons
    box(0.008, 0.008, 0.004, acc, w * 0.36, h * 0.32, d / 2 + 0.002, g);
  } else {
    box(w, h, d, body, 0, h / 2, 0, g);
    box(w, 0.006, d * 0.25, acc, 0, h + 0.003, -d * 0.2, g);               // accent stripe on top
  }

  // screen (handheld / cabinet)
  if (spec.kind !== 'console') {
    const node = inst?.find('screen');
    const crt = spec.kind === 'cabinet';
    if (node && node.isMesh) { const s = useMeshAsScreen(node, crt); screen = node; sw = s.w; sh = s.h; }
    else {
      const [scw, sch] = spec.screen || [w * 0.5, h * 0.4];
      sw = scw; sh = sch;
      screen = screenPlane(sw, sh, crt);
      if (spec.screenPos) screen.position.fromArray(spec.screenPos);
      else if (spec.kind === 'cabinet') { screen.position.set(0, 1.32, d / 2 - 0.113); screen.rotation.x = -0.135; }
      else screen.position.set(0, h * (spec.portrait ? 0.5 : 0.62), d / 2 + 0.0015);
      if (rotOf(spec.screenRot)) screen.rotation.set(...rotOf(spec.screenRot));
      g.add(screen);
    }
  }

  // named parts: slot, power, reset, led, av_out, pad_port_1..4
  const slotDefault = spec.kind === 'cabinet' ? [0, 0.6, d / 2 + 0.01]
    : spec.slot === 'front' ? [0, h * 0.55, d / 2 + 0.03]
    : spec.slot === 'disc' || spec.slot === 'lid' ? [-w * 0.15, h + 0.002, 0]
    : spec.slot === 'case' ? [0, h + 0.001, 0]
    : spec.kind === 'handheld' ? [0, h + 0.002, -d * 0.1] : [0, h * 0.55, -d * 0.2];
  const slot = anchor(g, 'slot', inst, entry, slotDefault);
  if (spec.slot === 'front' && !entry?.anchors?.slot) slot.rotation.x = -Math.PI / 2;

  const part = (name, def, size, color) => {
    const node = inst?.find(name);
    if (node) { node.name = name; return node; }
    const p = box(size[0], size[1], size[2], mat(color, { roughness: 0.4 }), 0, 0, 0, g);
    const at = entry?.anchors?.[name] || def;
    p.position.fromArray(at); p.name = name;
    return p;
  };
  const front = spec.kind === 'cabinet' ? 0.92 : h * 0.4;
  const power = part('power', spec.kind === 'handheld' ? [w * 0.4, h * 0.9, d / 2 + 0.002] : spec.kind === 'cabinet' ? [w / 2 - 0.08, 0.5, d / 2 + 0.005] : [w * 0.3, front, d / 2 + 0.004], [0.022, 0.012, 0.008], 0xd03030);
  const reset = spec.kind === 'handheld' ? null : part('reset', spec.kind === 'cabinet' ? [w / 2 - 0.14, 0.5, d / 2 + 0.005] : [w * 0.42, front, d / 2 + 0.004], [0.018, 0.012, 0.008], 0x707070);
  let ledNode = inst?.find('led');
  if (ledNode && !ledNode.isMesh) { g.updateMatrixWorld(true); ledNode = { pos: g.worldToLocal(ledNode.getWorldPosition(new THREE.Vector3())) }; } // an empty: put a small LED there
  const led = ledNode?.isMesh ? ledNode : box(0.005, 0.003, 0.005, mat(0x220000, { emissive: 0xff2010, emissiveIntensity: 0 }), 0, 0, 0, g);
  led.name = 'led';
  if (!ledNode?.isMesh) { if (ledNode?.pos && !entry?.anchors?.led) led.position.copy(ledNode.pos); else led.position.fromArray(entry?.anchors?.led || (spec.kind === 'handheld' ? [-w * 0.4, h * 0.85, d / 2 + 0.002] : [w * 0.3, front + 0.014, d / 2 + 0.003])); }
  const lm = Array.isArray(led.material) ? led.material[0] : led.material; // off until the console is powered on
  if (!lm?.emissive) led.material = mat(0x220000, { emissive: 0xff2010, emissiveIntensity: 0 });
  else { led.material = lm.clone(); if (!led.material.emissive.getHex()) led.material.emissive.setHex(0xff2010); led.material.emissiveIntensity = 0; }

  const avOut = spec.kind === 'console' ? anchor(g, 'av_out', inst, entry, [w * 0.25, h * 0.4, -d / 2]) : null;
  const pads = spec.kind === 'console' ? (spec.pads ?? 2) : 0;
  const padPorts = [];
  for (let i = 0; i < pads; i++) padPorts.push(anchor(g, 'pad_port_' + (i + 1), inst, entry, [-w * 0.3 + i * 0.05, h * 0.3, d / 2]));

  // a hinged lid (package node "lid", origin on the hinge); opened by rotating about lid.axis by lid.angle degrees
  const lidNode = spec.slot === 'lid' ? inst?.find('lid') : null;
  const lid = lidNode ? { node: lidNode, rest: lidNode.quaternion.clone(), axis: new THREE.Vector3().fromArray(spec.lid?.axis || [1, 0, 0]).normalize(), angle: THREE.MathUtils.degToRad(spec.lid?.angle ?? -75), t: 0, target: 0 } : null;

  if (!inst) fuse(g);
  const name = nameFor('consoles', system, label);
  return {
    group: g, slot, power, reset, led, avOut, padPorts, screen, sw, sh, crt: spec.kind === 'cabinet',
    kind: spec.kind, slotType: ['disc', 'front', 'case', 'lid'].includes(spec.slot) ? spec.slot : 'top', lid,
    padType: spec.pad || 'pad', name, size: [w, h, d], custom: !!inst,
  };
}

// ---------------------------------------------------------------- controllers
export function makeController(system, type, color) {
  const entry = PKG.controllers[system];
  const g = new THREE.Group();
  const inst = entry?._url ? instance(entry) : null;
  let cordAt = [0, 0.012, -0.03];
  if (inst) { g.add(inst.root); g.updateMatrixWorld(true); const n = inst.find('cord'); if (n) cordAt = g.worldToLocal(n.getWorldPosition(new THREE.Vector3())).toArray(); if (entry.anchors?.cord) cordAt = entry.anchors.cord; }
  else if (type === 'remote') { box(0.036, 0.03, 0.15, mat(0xf2f2f0, { roughness: 0.3 }), 0, 0.015, 0, g); box(0.012, 0.004, 0.012, mat(0x40a0ff), 0, 0.032, -0.04, g); }
  else if (type === 'stick') { box(0.08, 0.03, 0.08, mat(0x161616), 0, 0.015, 0, g); box(0.012, 0.06, 0.012, mat(0x222222), 0, 0.06, 0, g); box(0.014, 0.008, 0.014, mat(0xc02020), -0.025, 0.033, -0.025, g); cordAt = [0, 0.015, -0.04]; }
  else { box(0.13, 0.025, 0.06, mat(color ?? 0x333333, { roughness: 0.4 }), 0, 0.0125, 0, g); box(0.024, 0.006, 0.024, mat(0x111111), -0.04, 0.027, 0, g); box(0.012, 0.006, 0.012, mat(0xb02030), 0.035, 0.027, 0.005, g); box(0.012, 0.006, 0.012, mat(0x2040b0), 0.05, 0.027, -0.008, g); }
  if (!inst) fuse(g);
  return { group: g, cordAt: new THREE.Vector3().fromArray(cordAt), wireless: entry?.wireless ?? type === 'remote', cordColor: entry?.cordColor, cordRadius: entry?.cordRadius };
}

// ---------------------------------------------------------------- TV override
// Returns null to use the built-in TV, else { group, screen, sw, sh, crt, name, model, jacks }.
export function makePackageTV(model, builtinName) {
  const entry = PKG.tvs[model];
  if (!entry?._url) return null;
  const inst = instance(entry);
  const g = new THREE.Group(); g.add(inst.root);
  const crt = entry.crt ?? true;
  let screen, sw, sh;
  const node = inst.find('screen');
  if (node && node.isMesh) { const s = useMeshAsScreen(node, crt); screen = node; sw = s.w; sh = s.h; }
  else {
    [sw, sh] = entry.screen?.size || [0.4, 0.3];
    screen = screenPlane(sw, sh, crt);
    screen.position.fromArray(entry.screen?.position || [0, 0.3, 0.2]);
    if (rotOf(entry.screen?.rotation)) screen.rotation.set(...rotOf(entry.screen.rotation));
    g.add(screen);
  }
  return { group: g, screen, sw, sh, crt, name: nameFor('tvs', model, builtinName), model, custom: true };
}
// AV input jacks on a TV: package nodes av_in_1.., json anchors, or the TV's right side.
export function addJacks(tv, model) {
  const entry = PKG.tvs[model];
  const n = entry?.inputs?.length || entry?.inputCount || TV_INPUTS[model] || 2;
  const bb = new THREE.Box3().setFromObject(tv.group);
  const inv = tv.group.matrixWorld.clone().invert();
  bb.applyMatrix4(inv);
  const jacks = [];
  for (let i = 0; i < n; i++) {
    const a = new THREE.Object3D(); a.name = 'av_in_' + (i + 1);
    let node = null; tv.group.traverse((o) => { if (!node && o.name?.toLowerCase() === a.name) node = o; });
    if (entry?.inputs?.[i]) a.position.fromArray(entry.inputs[i]);
    else if (node) a.position.copy(tv.group.worldToLocal(node.getWorldPosition(new THREE.Vector3())));
    else a.position.set(bb.max.x, bb.min.y + 0.06 + i * 0.035, bb.max.z * 0.2 + bb.min.z * 0.8);
    tv.group.add(a); jacks.push(a);
  }
  return jacks;
}

// ---------------------------------------------------------------- media override
export function makePackageMedia(system, labelMaterial) {
  const entry = PKG.media[system];
  if (!entry?._url) return null;
  const inst = instance(entry);
  const g = new THREE.Group(); g.add(inst.root);
  let labelMesh = inst.find(entry.label || 'label');
  if (labelMesh && labelMesh.isMesh) {
    // glTF UVs are top-down; label textures are drawn bottom-up. Flip once per instance (geometry is shared).
    const shape = labelMesh.geometry.uuid;
    labelMesh.geometry = labelMesh.geometry.clone(); labelMesh.geometry.userData.shapeKey = shape + ':label'; // same shape for every game: drawn together on the shelf
    const uv = labelMesh.geometry.attributes.uv;
    if (uv && entry.labelFlip !== false) { for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); uv.needsUpdate = true; }
    labelMesh.material = labelMaterial;
  }
  else { labelMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.06), labelMaterial); labelMesh.position.fromArray(entry.labelPosition || [0, 0.05, 0.01]); g.add(labelMesh); }
  labelMesh.name = 'label';
  { // label shape (width / height), so its art isn't squeezed; the thinnest side is its depth
    const ls = new THREE.Box3().setFromObject(labelMesh).getSize(new THREE.Vector3());
    const flat = ls.y <= Math.min(ls.x, ls.z); // lying flat (top label) vs standing (front label)
    const aspect = flat ? ls.x / ls.z : Math.max(ls.x, ls.z) / ls.y;
    if (entry.labelAspect || isFinite(aspect)) g.userData.labelAspect = entry.labelAspect || aspect;
  }
  const bb = new THREE.Box3().setFromObject(g), s = bb.getSize(new THREE.Vector3());
  g.userData.dims = entry.dims || [s.x, s.y, s.z];
  return { group: g, labelMesh };
}

// ---------------------------------------------------------------- cables
const cableMat = mat(0x111111, { roughness: 0.6 });
export function makePlug(color = 0xe8c020) {
  const g = new THREE.Group();
  box(0.014, 0.014, 0.04, mat(0x151515), 0, 0, 0, g);
  box(0.008, 0.008, 0.012, mat(color, { metalness: 0.6, roughness: 0.3 }), 0, 0, -0.026, g);
  return fuse(g);
}
// A sagging cord between two world points. Rebuilt only when an end moves.
// All cords of one colour are drawn as one mesh (a room has a couple of dozen): flushCords() joins the changed ones once a frame.
const cordMats = new Map(), cordBatches = new Map();
function cordMat(color) {
  if (color == null) return cableMat;
  const c = typeof color === 'string' ? parseInt(color.replace('#', '0x')) : color;
  if (!cordMats.has(c)) cordMats.set(c, mat(c, { roughness: 0.6 }));
  return cordMats.get(c);
}
export class Cord {
  constructor(scene, radius = 0.004, color) {
    const m = cordMat(color);
    let b = cordBatches.get(m);
    if (!b) { b = { cords: new Set(), mesh: new THREE.Mesh(new THREE.BufferGeometry(), m), dirty: true }; b.mesh.name = 'cords'; cordBatches.set(m, b); }
    if (!b.mesh.parent) scene.add(b.mesh);
    b.cords.add(this); this.b = b; this.geo = null; this.shown = true; this.r = radius; this.key = '';
  }
  update(a, b, floorY = null) {
    const k = a.x.toFixed(3) + a.y.toFixed(3) + a.z.toFixed(3) + b.x.toFixed(3) + b.y.toFixed(3) + b.z.toFixed(3);
    if (k === this.key) return; this.key = k;
    const dist = a.distanceTo(b);
    const sag = Math.min(0.35, 0.05 + dist * 0.2);
    let lowY = Math.min(a.y, b.y) - sag;
    if (floorY !== null) lowY = Math.max(floorY + 0.005, lowY);
    const m1 = a.clone().lerp(b, 0.33); m1.y = Math.min(m1.y, lowY + sag * 0.3);
    const m2 = a.clone().lerp(b, 0.66); m2.y = Math.min(m2.y, lowY + sag * 0.2);
    const curve = new THREE.CatmullRomCurve3([a.clone(), m1, m2, b.clone()]);
    this.geo?.dispose();
    this.geo = new THREE.TubeGeometry(curve, Math.max(12, Math.round(dist * 30)), this.r, 6);
    this.b.dirty = true;
  }
  set visible(v) { if (this.shown !== !!v) { this.shown = !!v; this.b.dirty = true; } }
  get visible() { return this.shown; }
  dispose() { this.geo?.dispose(); this.geo = null; this.b.cords.delete(this); this.b.dirty = true; }
}
/** Join the cords that changed since the last frame: one draw per colour. */
export function flushCords() {
  for (const b of cordBatches.values()) {
    if (!b.dirty) continue; b.dirty = false;
    const list = [...b.cords].filter((c) => c.shown && c.geo);
    let nv = 0, ni = 0; for (const c of list) { nv += c.geo.attributes.position.count; ni += c.geo.index.count; }
    const old = b.mesh.geometry, same = old.attributes.position?.count === nv && old.index?.count === ni && (nv > 65535) === (old.index?.array instanceof Uint32Array);
    const pos = same ? old.attributes.position.array : new Float32Array(nv * 3), nor = same ? old.attributes.normal.array : new Float32Array(nv * 3), idx = same ? old.index.array : nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni); // a cord being carried keeps its size: refill the same buffers
    let v = 0, i = 0;
    for (const c of list) {
      const g = c.geo; pos.set(g.attributes.position.array, v * 3); nor.set(g.attributes.normal.array, v * 3);
      const src = g.index.array; for (let j = 0; j < src.length; j++) idx[i++] = src[j] + v;
      v += g.attributes.position.count;
    }
    if (same) { old.attributes.position.needsUpdate = old.attributes.normal.needsUpdate = old.index.needsUpdate = true; old.computeBoundingSphere(); b.mesh.visible = list.length > 0; continue; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    old.dispose(); b.mesh.geometry = g; b.mesh.visible = list.length > 0;
  }
}

// ---------------------------------------------------------------- package template (download from Settings)
export function packageTemplate(systems, tvModels) {
  const hw = {}, names = { systems: {}, consoles: {}, tvs: {} };
  for (const [id, s] of Object.entries(systems)) { names.systems[id] = s.label; names.consoles[id] = s.label; }
  for (const [id, t] of Object.entries(tvModels)) names.tvs[id] = t.name;
  for (const [id, h] of Object.entries(HARDWARE)) hw[id] = { model: null, scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0], kind: h.kind, size: h.size, pads: h.pads ?? 0, anchors: {} };
  return {
    name: 'My RetroDen Models', version: '1',
    names,
    hardware: hw,
    controllers: Object.fromEntries(Object.entries(HARDWARE).filter(([, h]) => h.kind === 'console').map(([id, h]) => [id, { model: null, wireless: h.pad === 'remote' }])),
    tvs: Object.fromEntries(Object.keys(tvModels).map((id) => [id, { model: null, crt: true, inputCount: TV_INPUTS[id] || 2 }])),
    media: {},
  };
}

// ---------------------------------------------------------------- tiny zip reader (stored + deflate)
export async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    const lstart = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = u8.subarray(lstart, lstart + csize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else throw new Error(`${name}: unsupported compression`);
    out.push({ name, data });
  }
  return out;
}
