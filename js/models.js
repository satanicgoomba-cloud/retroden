// Procedural, original models: era TVs, consoles, cartridges, discs, room furniture,
// turntable, records. Everything is built from primitives + canvas textures.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { lightUniforms, shellMat } from './bake.js';
import { fuse } from './fuse.js';

// ---------------------------------------------------------------- textures
const texCache = new Map();
export function canvasTex(w, h, draw, key, repeat) {
  if (key && texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  if (key) texCache.set(key, t);
  return t;
}

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Real wood grain, coloured to suit. Drawn lines stand in until the picture has arrived (or if it never does).
const grains = {};
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function grain(file) {
  return grains[file] ||= new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = new URL(`../assets/${file}.jpg`, import.meta.url).href; }).then((img) => {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, v = new Float32Array(c.width * c.height); let m = 0, q = 0;
    for (let i = 0; i < v.length; i++) { v[i] = d[i * 4]; m += v[i]; q += v[i] * v[i]; }
    m /= v.length; const sd = Math.sqrt(q / v.length - m * m) || 1;
    for (let i = 0; i < v.length; i++) v[i] = Math.max(-2.5, Math.min(2, (v[i] - m) / sd));
    return { v, w: c.width, h: c.height };
  });
}
async function realWood(t, base, dark, file) {
  let k; try { k = await grain(file); } catch { return; }
  const c = document.createElement('canvas'); c.width = k.w; c.height = k.h; const g = c.getContext('2d'), im = g.createImageData(k.w, k.h), B = hex(base), D = hex(dark);
  for (let i = 0; i < k.v.length; i++) { const f = k.v[i] * 0.38; for (let j = 0; j < 3; j++) im.data[i * 4 + j] = B[j] + (B[j] - D[j]) * f; im.data[i * 4 + 3] = 255; }
  g.putImageData(im, 0, 0); t.dispose(); t.image = c; t.needsUpdate = true; // (dispose: the size may have changed)
}
const woods = new Set();
export function woodTex(base = '#6b4325', dark = '#3d2412', key = 'wood', repeat, file = 'grain') {
  const t = drawnWood(base, dark, key, repeat);
  if (!woods.has(t)) { woods.add(t); t.wrapS = t.wrapT = THREE.RepeatWrapping; realWood(t, base, dark, file); }
  return t;
}
function drawnWood(base, dark, key, repeat) {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const r = rng(key.length * 77 + 3);
    for (let i = 0; i < 140; i++) {
      const y = r() * h, amp = 2 + r() * 6, f = 0.005 + r() * 0.02;
      g.strokeStyle = dark; g.globalAlpha = 0.08 + r() * 0.25; g.lineWidth = 0.5 + r() * 2.5;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * f + i) * amp);
      g.stroke();
    }
    g.globalAlpha = 1;
  }, key + base, repeat);
}

function noiseTex(base, amount, key, repeat) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const img = g.getImageData(0, 0, w, h); const r = rng(9);
    for (let i = 0; i < img.data.length; i += 4) { const n = (r() - 0.5) * amount; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
    g.putImageData(img, 0, 0);
  }, key, repeat);
}

const grille = (base, line) => canvasTex(128, 128, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  g.fillStyle = line;
  for (let y = 2; y < h; y += 6) for (let x = 2 + ((y / 6) % 2) * 3; x < w; x += 6) { g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill(); }
}, 'grille' + base + line, [3, 2]);

const cloth = (base) => canvasTex(128, 128, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.18; g.strokeStyle = '#000';
  for (let i = 0; i < w; i += 3) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
}, 'cloth' + base, [4, 3]);

// ---------------------------------------------------------------- material helpers
const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!opts.map && matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.0, ...opts });
  if (!opts.map) matCache.set(key, m);
  return m;
}
const plastic = (c, r = 0.45) => mat(c, { roughness: r });
const metal = (c, r = 0.3) => mat(c, { roughness: r, metalness: 0.8 });

export function box(w, h, d, material, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}
export function rbox(w, h, d, r, material, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)), material);
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}
export function cyl(rt, rb, h, material, x = 0, y = 0, z = 0, parent, seg = 24) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}
function knob(parent, x, y, z, r = 0.018, color = 0x222222) {
  const k = cyl(r, r * 1.1, 0.02, plastic(color, 0.35), x, y, z, parent);
  k.rotation.x = Math.PI / 2;
  const tick = box(0.003, r * 0.9, 0.004, plastic(0xdddddd), 0, 0.011, 0, k);
  tick.rotation.x = -Math.PI / 2; tick.position.set(0, 0.011, -r * 0.45);
  return k;
}

// ---------------------------------------------------------------- CRT / panel screen
const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blackTex.needsUpdate = true;

const SCREEN_VS = `varying vec2 vUv; varying vec3 vP; varying vec3 vN; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;
// Scanlines and the red/green/blue stripes belong to the tube, so they stay put when you move your head, show up when you
// lean in and melt away (without shimmering) from further off.
const SCREEN_FS = `
precision highp float;
uniform sampler2D map; uniform sampler2D osdMap; uniform float osd;
uniform float mode; uniform float time; uniform float curve; uniform float scan; uniform float mask;
uniform float bleed; uniform float blur; uniform float noise; uniform vec2 res; uniform float bright; uniform float warm;
uniform float fit; uniform vec2 texAspect; uniform vec2 scrAspect; uniform float glassy;
uniform samplerCube rdCube; uniform float rdGain;
varying vec2 vUv; varying vec3 vP; varying vec3 vN;
float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
vec2 warp(vec2 uv){ uv = uv*2.0-1.0; vec2 o = abs(uv.yx)/vec2(5.0,4.0); uv = uv + uv*o*o*curve; return uv*0.5+0.5; }
vec2 sharp(vec2 t, vec2 size, vec2 fw){ // crisp pixels without jagged edges, at any distance
  vec2 p = t*size, c = floor(p) + 0.5, d = p - c, w = clamp(fw*1.2, 0.35, 1.0);
  return (c + clamp(d/w, -0.5, 0.5))/size;
}
vec3 tap(vec2 t, float px){
  vec3 c;
  if (bleed > 0.01) c = vec3(texture2D(map, t + vec2(px*bleed,0.0)).r, texture2D(map, t).g, texture2D(map, t - vec2(px*bleed,0.0)).b);
  else c = texture2D(map, t).rgb;
  if (blur > 0.5) c = c*0.5 + 0.25*texture2D(map, t + vec2(px*1.5,0.0)).rgb + 0.25*texture2D(map, t - vec2(px*1.5,0.0)).rgb;
  return c;
}
void main(){
  vec2 uv = warp(vUv);
  vec3 col = vec3(0.0); float inside = step(0.0, uv.x)*step(uv.x, 1.0)*step(0.0, uv.y)*step(uv.y, 1.0);
  vec2 fuv = fwidth(uv);
  if (inside > 0.5) {
    if (mode < 0.5) col = vec3(0.012,0.014,0.016);
    else if (mode < 1.5) {
      float n = rand(floor(uv*res*0.5) + floor(time*60.0)); col = vec3(n*0.75 + 0.05);
      col *= 0.85 + 0.15*sin(uv.y*40.0 + time*12.0);
    } else if (mode < 2.5) {
      vec2 t = uv, k = vec2(1.0);
      float sa = scrAspect.x/scrAspect.y; float ta = texAspect.x/texAspect.y;
      if (fit > 0.5) { if (ta > sa) k.y = ta/sa; else k.x = sa/ta; t = (t-0.5)*k + 0.5; }
      if (t.x<0.0||t.x>1.0||t.y<0.0||t.y>1.0) col = vec3(0.0);
      else {
        vec2 size = vec2(textureSize(map, 0)), fw = fuv*k*size; float far = max(fw.x, fw.y);
        if (far > 1.35) { vec2 q = fuv*k*0.25; col = 0.25*(texture2D(map, t+vec2(q.x,q.y*0.4)).rgb + texture2D(map, t+vec2(-q.x*0.4,q.y)).rgb + texture2D(map, t+vec2(-q.x,-q.y*0.4)).rgb + texture2D(map, t+vec2(q.x*0.4,-q.y)).rgb); }
        else col = tap(sharp(t, size, fw), 1.0/res.x);
      }
      if (noise > 0.0) col += (rand(uv*res + time) - 0.5) * noise;
    } else col = vec3(0.05,0.12,0.55);
    if (mode > 0.5) {
      if (scan > 0.0) { float y = uv.y*res.y, see = 1.0 - smoothstep(0.3, 0.75, fwidth(y)); col *= 1.0 - scan*mix(0.3, 1.25*(1.0 - pow(abs(sin(y*3.14159)), 1.2)), see); }
      if (mask > 0.0) { float x = uv.x*res.x*1.5, see = 1.0 - smoothstep(0.2, 0.5, fwidth(x)); vec3 mk = 0.5 + 0.5*cos(6.28318*(vec3(x) - vec3(0.0, 0.3333, 0.6667))); col *= mix(vec3(1.0), 0.5 + mk*0.85, min(1.0, mask*3.0)*see); }
      col = mix(col, col*vec3(1.08,1.0,0.86), warm);
    }
    if (curve > 0.05) { vec2 v = uv*(1.0-uv.yx); col *= clamp(pow(v.x*v.y*18.0, 0.22), 0.0, 1.0); }
    if (osd > 0.0) { vec4 o = texture2D(osdMap, vUv); col = mix(col, o.rgb, o.a * osd); }
    col *= bright; col = mix(col, 1.0 - 0.28*exp(-(col - 0.72)/0.28), step(0.72, col)); // bright parts ease into white
  }
  if (glassy > 0.0) { // the room mirrored in the glass
    vec3 n = normalize(vN), v = normalize(vP - cameraPosition), r = reflect(v, n); r += step(abs(r), vec3(1e-4))*2e-4;
    vec3 p = clamp(vP, vec3(-3.98,0.02,-3.48), vec3(3.98,2.78,3.48)), a = (vec3(-4.0,0.0,-3.5)-p)/r, b = (vec3(4.0,2.8,3.5)-p)/r, m = max(a,b);
    vec3 d = p + r*min(m.x, min(m.y, m.z)) - vec3(0.0,1.35,0.0);
    float f = 0.045 + 0.5*pow(1.0 - clamp(dot(-v, n), 0.0, 1.0), 5.0);
    col += pow(textureLod(rdCube, d, 1.0).rgb*rdGain*f*glassy, vec3(0.4545));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

// Screen looks. "auto" picks one by the TV's era.
export const TV_FILTERS = {
  crt: { name: 'CRT (scanlines)', curve: 1, scan: 0.28, mask: 0.15, bleed: 0.6, blur: 0, noise: 0, bright: 1.3 },
  arcade: { name: 'Arcade CRT (heavy scanlines)', curve: 1.2, scan: 0.5, mask: 0.3, bleed: 0.8, blur: 0, noise: 0, bright: 1.45 },
  composite: { name: 'Composite / RF (soft, bleeding)', curve: 1, scan: 0.18, mask: 0.08, bleed: 1.8, blur: 1, noise: 0.035, bright: 1.25 },
  pvm: { name: 'Pro monitor (flat, sharp scanlines)', curve: 0.12, scan: 0.45, mask: 0.1, bleed: 0.2, blur: 0, noise: 0, bright: 1.35 },
  soft: { name: 'Clean CRT (no scanlines)', curve: 1, scan: 0, mask: 0, bleed: 0.3, blur: 0, noise: 0, bright: 1.1 },
  clean: { name: 'Clean / LCD (no effects)', curve: 0, scan: 0, mask: 0, bleed: 0, blur: 0, noise: 0, bright: 1.0 },
};
export const AUTO_FILTER = { console58: 'composite', portable74: 'composite', wood83: 'crt', black94: 'crt', silver03: 'pvm', panel16: 'clean', grand75: 'composite', proj87: 'crt', giant96: 'crt' };
export function applyFilter(screen, filterId) {
  const f = TV_FILTERS[filterId] || TV_FILTERS.crt;
  const u = screen.material.uniforms;
  for (const k of ['curve', 'scan', 'mask', 'bleed', 'blur', 'noise', 'bright']) u[k].value = f[k];
}

export function makeScreenMaterial({ crt = true, res = [320, 240], warm = 0, w = 4, h = 3 } = {}) {
  return new THREE.ShaderMaterial({
    name: 'rd-screen',
    uniforms: {
      rdCube: lightUniforms.rdCube, rdGain: lightUniforms.rdGain, glassy: { value: crt ? 1 : 0.35 },
      map: { value: blackTex }, osdMap: { value: blackTex }, osd: { value: 0 }, mode: { value: 0 }, time: { value: 0 },
      curve: { value: crt ? 1 : 0 }, scan: { value: crt ? 0.28 : 0 }, mask: { value: crt ? 0.15 : 0 }, bleed: { value: crt ? 0.6 : 0 }, blur: { value: 0 }, noise: { value: 0 },
      res: { value: new THREE.Vector2(res[0], res[1]) }, bright: { value: crt ? 1.3 : 1.0 }, warm: { value: warm }, fit: { value: 1 },
      texAspect: { value: new THREE.Vector2(4, 3) }, scrAspect: { value: new THREE.Vector2(w, h) },
    },
    vertexShader: SCREEN_VS, fragmentShader: SCREEN_FS, toneMapped: false,
  });
}

function screenMesh(w, h, crt, bulge, matOpts) {
  const geo = new THREE.PlaneGeometry(w, h, 16, 12);
  if (bulge) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / (w / 2), y = p.getY(i) / (h / 2);
      p.setZ(i, bulge * (1 - 0.5 * (x * x + y * y)));
    }
    geo.computeVertexNormals();
  }
  const m = new THREE.Mesh(geo, makeScreenMaterial({ crt, w, h, ...matOpts }));
  m.name = 'screen';
  return m;
}

// (the glass and what it mirrors are part of the screen's own shader)
const glass = () => new THREE.Object3D();

// ---------------------------------------------------------------- TVs
export const TV_MODELS = {
  console58: { name: '1958 Cabinet Console', crt: true },
  portable74: { name: '1974 Orange Portable', crt: true },
  wood83: { name: '1983 Woodgrain Table CRT', crt: true },
  black94: { name: '1994 Black Trinitube', crt: true },
  silver03: { name: '2003 Flat-Face CRT', crt: true },
  panel16: { name: '2016 Flat Panel', crt: false },
  // the big ones: one per era room
  grand75: { name: '1975 Grand Wood Console', crt: true },
  proj87: { name: '1987 Projection Big Screen', crt: true },
  giant96: { name: '1996 Giant Box TV', crt: true },
};

export function makeTV(model) {
  const g = new THREE.Group();
  let scr, sw, sh;
  const add = (m) => (g.add(m), m);
  if (model === 'console58') {
    const wood = mat(0xffffff, { map: woodTex('#5a3518', '#2a170a', 'walnut'), roughness: 0.45 });
    const legM = mat(0x2b1a0c, { roughness: 0.5 });
    for (const [x, z] of [[-0.42, -0.2], [0.42, -0.2], [-0.42, 0.2], [0.42, 0.2]]) {
      const l = cyl(0.018, 0.01, 0.26, legM, x, 0.13, z, g, 10); l.rotation.z = x > 0 ? -0.12 : 0.12; l.rotation.x = z > 0 ? 0.12 : -0.12;
      cyl(0.012, 0.012, 0.02, metal(0xc9a24a), l.position.x * 1.06, 0.01, l.position.z * 1.1, g, 10);
    }
    rbox(0.98, 0.86, 0.5, 0.03, wood, 0, 0.26 + 0.43, 0, g);
    sw = 0.46; sh = 0.345;
    const bez = rbox(0.6, 0.46, 0.04, 0.05, plastic(0xd9cfb5, 0.4), -0.1, 0.84, 0.25, g);
    scr = add(screenMesh(sw, sh, true, 0.02, { warm: 0.5, res: [240, 180] })); scr.position.set(-0.1, 0.84, 0.272);
    glass(sw, sh, 0.02, g, 0.272).position.set(-0.1, 0.84, 0.272);
    const sp = box(0.6, 0.22, 0.01, mat(0xffffff, { map: cloth('#b09a6a') }), -0.1, 0.45, 0.25, g);
    box(0.62, 0.012, 0.015, metal(0xc9a24a), -0.1, 0.57, 0.255, g); box(0.62, 0.012, 0.015, metal(0xc9a24a), -0.1, 0.335, 0.255, g);
    const panel = box(0.2, 0.62, 0.01, plastic(0xd9cfb5), 0.34, 0.69, 0.25, g);
    knob(g, 0.34, 0.9, 0.27, 0.03, 0x3b2a1a); knob(g, 0.34, 0.76, 0.27, 0.03, 0x3b2a1a); knob(g, 0.34, 0.6, 0.27, 0.022, 0x3b2a1a); knob(g, 0.34, 0.48, 0.27, 0.022, 0x3b2a1a);
  } else if (model === 'portable74') {
    const body = plastic(0xd8641e, 0.35);
    rbox(0.42, 0.34, 0.36, 0.06, body, 0, 0.17, 0, g);
    rbox(0.4, 0.3, 0.1, 0.03, plastic(0xece6d8, 0.5), 0, 0.17, 0.14, g);
    sw = 0.25; sh = 0.19;
    box(0.29, 0.23, 0.02, plastic(0x1a1a1a), -0.04, 0.18, 0.19, g);
    scr = add(screenMesh(sw, sh, true, 0.015, { warm: 0.3, res: [220, 165] })); scr.position.set(-0.04, 0.18, 0.2);
    glass(sw, sh, 0.015, g, 0.2).position.set(-0.04, 0.18, 0.2);
    knob(g, 0.15, 0.24, 0.195, 0.02, 0x222222); knob(g, 0.15, 0.17, 0.195, 0.016, 0x222222);
    box(0.05, 0.05, 0.005, mat(0xffffff, { map: grille('#333', '#111') }), 0.15, 0.09, 0.195, g);
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 8, 20, Math.PI), plastic(0x2a2a2a)); h.position.set(0, 0.34, 0); g.add(h);
    for (const s of [-1, 1]) { const a = cyl(0.003, 0.003, 0.4, metal(0xcccccc), s * 0.08, 0.52, -0.12, g, 6); a.rotation.z = s * -0.45; }
  } else if (model === 'wood83') {
    const wood = mat(0xffffff, { map: woodTex('#8a5a32', '#4a2c14', 'oak83'), roughness: 0.5 });
    rbox(0.66, 0.5, 0.48, 0.02, wood, 0, 0.25, 0, g);
    box(0.64, 0.46, 0.02, metal(0xb8b2a6, 0.4), 0, 0.25, 0.235, g);
    sw = 0.42; sh = 0.315;
    box(0.46, 0.35, 0.02, plastic(0x141414), -0.08, 0.26, 0.245, g);
    scr = add(screenMesh(sw, sh, true, 0.025, { warm: 0.2 })); scr.position.set(-0.08, 0.26, 0.255);
    glass(sw, sh, 0.025, g, 0.255).position.set(-0.08, 0.26, 0.255);
    box(0.12, 0.42, 0.01, plastic(0x2a2622), 0.24, 0.25, 0.248, g);
    knob(g, 0.24, 0.39, 0.26, 0.026, 0x999088); knob(g, 0.24, 0.3, 0.26, 0.02, 0x999088);
    for (let i = 0; i < 6; i++) box(0.022, 0.016, 0.01, plastic(0xbbbbbb), 0.215 + (i % 2) * 0.05, 0.2 - Math.floor(i / 2) * 0.03, 0.26, g);
    box(0.1, 0.05, 0.005, mat(0xffffff, { map: grille('#2a2622', '#111') }), 0.24, 0.08, 0.255, g);
  } else if (model === 'black94') {
    const body = plastic(0x161618, 0.4);
    rbox(0.74, 0.6, 0.56, 0.04, body, 0, 0.3, 0, g);
    rbox(0.74, 0.6, 0.08, 0.03, plastic(0x1d1d20, 0.35), 0, 0.3, 0.25, g);
    sw = 0.56; sh = 0.42;
    scr = add(screenMesh(sw, sh, true, 0.02, {})); scr.position.set(0, 0.33, 0.292);
    glass(sw, sh, 0.02, g, 0.292).position.set(0, 0.33, 0.292);
    box(0.62, 0.05, 0.005, mat(0xffffff, { map: grille('#1d1d20', '#060606') }), 0, 0.05, 0.293, g);
    box(0.012, 0.006, 0.004, mat(0xff2020, { emissive: 0xff1010, emissiveIntensity: 2 }), 0.3, 0.05, 0.296, g).name = 'led';
    box(0.04, 0.012, 0.004, plastic(0x2c2c30), 0.24, 0.05, 0.295, g);
  } else if (model === 'silver03') {
    const body = metal(0xa9adb3, 0.45);
    rbox(0.82, 0.62, 0.5, 0.03, plastic(0x2a2c30, 0.5), 0, 0.31, -0.03, g);
    rbox(0.84, 0.64, 0.08, 0.02, body, 0, 0.32, 0.22, g);
    sw = 0.6; sh = 0.45;
    box(0.63, 0.48, 0.01, plastic(0x0c0c0c), -0.06, 0.34, 0.262, g);
    scr = add(screenMesh(sw, sh, true, 0.0, { res: [360, 270] })); scr.position.set(-0.06, 0.34, 0.268);
    glass(sw, sh, 0, g, 0.268).position.set(-0.06, 0.34, 0.268);
    box(0.1, 0.4, 0.005, mat(0xffffff, { map: grille('#8a8e94', '#3a3c40') }), 0.33, 0.34, 0.262, g);
    box(0.012, 0.006, 0.004, mat(0x30ff60, { emissive: 0x30ff60, emissiveIntensity: 2 }), 0.33, 0.07, 0.263, g).name = 'led';
  } else if (model === 'grand75') { // furniture: a sideboard-sized walnut console with a speaker cloth on each side
    const wood = mat(0xffffff, { map: woodTex('#6b3f1d', '#2f1a0a', 'grand75'), roughness: 0.42 }), brass = metal(0xc9a24a), cl = mat(0xffffff, { map: cloth('#8a6a3c'), roughness: 1 });
    for (const x of [-0.88, 0.88]) for (const z of [-0.2, 0.2]) cyl(0.03, 0.02, 0.1, wood, x, 0.05, z, g, 12);
    rbox(1.96, 0.88, 0.56, 0.02, wood, 0, 0.54, 0, g); box(2.0, 0.03, 0.6, wood, 0, 0.985, 0, g);
    sw = 0.98; sh = 0.735;
    rbox(1.14, 0.84, 0.04, 0.05, plastic(0x1a1512, 0.4), 0, 0.55, 0.27, g);
    scr = add(screenMesh(sw, sh, true, 0.04, { warm: 0.35 })); scr.position.set(0, 0.55, 0.293);
    glass(sw, sh, 0.04, g, 0.293).position.set(0, 0.55, 0.293);
    for (const s of [-1, 1]) {
      box(0.32, 0.5, 0.012, cl, s * 0.78, 0.42, 0.282, g);
      for (const y of [0.17, 0.67]) box(0.34, 0.012, 0.018, brass, s * 0.78, y, 0.285, g);
      for (let i = 0; i < 5; i++) box(0.012, 0.5, 0.016, wood, s * 0.78 - 0.13 + i * 0.065, 0.42, 0.288, g);
    }
    knob(g, 0.7, 0.8, 0.3, 0.042, 0x2a1c10); knob(g, 0.86, 0.8, 0.3, 0.042, 0x2a1c10);
    for (let i = 0; i < 4; i++) knob(g, -0.89 + i * 0.075, 0.8, 0.295, 0.018, 0xc9a24a);
  } else if (model === 'proj87') { // rear-projection set: tall black cabinet on casters, smoked speaker base
    const black = plastic(0x121214, 0.28), trim = metal(0x8a8d92, 0.35);
    for (const x of [-0.65, 0.65]) for (const z of [-0.2, 0.2]) cyl(0.03, 0.03, 0.05, plastic(0x050505), x, 0.025, z, g, 12).rotation.z = Math.PI / 2;
    rbox(1.5, 1.45, 0.56, 0.02, black, 0, 0.775, -0.03, g);
    rbox(1.5, 1.07, 0.06, 0.02, plastic(0x1b1b1e, 0.25), 0, 0.965, 0.25, g);
    sw = 1.32; sh = 0.99;
    scr = add(screenMesh(sw, sh, true, 0.0, { res: [400, 300] })); scr.position.set(0, 0.97, 0.284);
    glass(sw, sh, 0, g, 0.284).position.set(0, 0.97, 0.284);
    box(1.4, 0.3, 0.01, mat(0xffffff, { map: grille('#1c1c20', '#060606') }), 0, 0.25, 0.255, g);
    box(1.5, 0.012, 0.02, trim, 0, 0.425, 0.262, g); box(1.5, 0.012, 0.02, trim, 0, 0.09, 0.262, g);
    for (let i = 0; i < 6; i++) box(0.035, 0.014, 0.008, trim, 0.4 + i * 0.05, 0.395, 0.284, g);
    box(0.014, 0.008, 0.004, mat(0xff2020, { emissive: 0xff1010, emissiveIntensity: 2 }), -0.66, 0.395, 0.284, g).name = 'led';
  } else if (model === 'giant96') { // the two-friends-and-a-van box TV: charcoal, deep tapered back, front flap with game inputs
    const body = plastic(0x232327, 0.5), face = plastic(0x2c2c31, 0.38), dark = plastic(0x0e0e10, 0.5);
    box(1.5, 0.22, 0.72, dark, 0, 0.11, -0.02, g); // matching base
    box(1.44, 0.015, 0.01, metal(0x77787d), 0, 0.19, 0.345, g);
    rbox(1.56, 1.14, 0.2, 0.05, face, 0, 0.8, 0.3, g);
    rbox(1.46, 1.06, 0.3, 0.06, body, 0, 0.8, 0.09, g);
    rbox(1.16, 0.84, 0.3, 0.08, body, 0, 0.78, -0.17, g); // tube housing
    rbox(0.72, 0.56, 0.16, 0.06, body, 0, 0.76, -0.36, g);
    for (let i = 0; i < 9; i++) box(1.0, 0.012, 0.012, dark, 0, 1.06 - i * 0.03, -0.318, g); // vents
    sw = 1.2; sh = 0.9;
    rbox(1.28, 0.97, 0.02, 0.05, dark, 0, 0.855, 0.395, g);
    scr = add(screenMesh(sw, sh, true, 0.045, {})); scr.position.set(0, 0.855, 0.407);
    glass(sw, sh, 0.045, g, 0.407).position.set(0, 0.855, 0.407);
    for (const s of [-1, 1]) box(0.09, 0.86, 0.006, mat(0xffffff, { map: grille('#2c2c31', '#0c0c0e') }), s * 0.705, 0.855, 0.402, g); // side speakers
    box(0.42, 0.06, 0.006, dark, 0, 0.3, 0.402, g); // flap
    for (const [i, c] of [0xe8c020, 0xe8e8e8, 0xc02020].entries()) cyl(0.011, 0.011, 0.012, plastic(c), -0.14 + i * 0.045, 0.3, 0.408, g, 12).rotation.x = Math.PI / 2;
    for (let i = 0; i < 5; i++) box(0.032, 0.014, 0.01, face, 0.3 + i * 0.045, 0.3, 0.404, g);
    box(0.016, 0.008, 0.006, mat(0xff2020, { emissive: 0xff1010, emissiveIntensity: 2 }), 0.62, 0.3, 0.404, g).name = 'led';
    const k = 1.25; sw *= k; sh *= k; for (const c of g.children) { c.position.multiplyScalar(k); c.scale.multiplyScalar(k); } // properly giant: a 75-inch box
  } else { // panel16
    const black = plastic(0x0b0b0c, 0.3);
    box(0.32, 0.02, 0.22, metal(0x333336), 0, 0.01, 0, g);
    box(0.06, 0.12, 0.03, metal(0x333336), 0, 0.08, -0.02, g);
    rbox(1.24, 0.72, 0.05, 0.01, black, 0, 0.13 + 0.36, 0, g);
    sw = 1.2; sh = 0.675;
    scr = add(screenMesh(sw, sh, false, 0, { res: [1280, 720] })); scr.position.set(0, 0.49, 0.0262);
    box(0.012, 0.005, 0.004, mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 1.5 }), 0, 0.135, 0.026, g).name = 'led';
  }
  fuse(g);
  return { group: g, screen: scr, sw, sh, crt: TV_MODELS[model].crt, name: TV_MODELS[model].name, model };
}

// ---------------------------------------------------------------- consoles
export const CONSOLE_MODELS = {
  frontloader: { name: '8-Bit Front-Loader', slot: 'front' },
  super16: { name: '16-Bit Super Slab', slot: 'top' },
  tri64: { name: '64-Bit Trident', slot: 'top' },
  drive16: { name: '16-Bit Black Drive', slot: 'top' },
  discbox: { name: 'Disc Console', slot: 'disc' },
  woodgrain: { name: 'Woodgrain VCS', slot: 'top' },
  mini: { name: 'Card Mini', slot: 'frontcard' },
  handheld: { name: 'Pocket Player Dock', slot: 'top' },
  supergun: { name: 'Arcade Supergun', slot: 'top' },
  motion: { name: 'Motion Console', slot: 'vdisc' },
  cube: { name: 'Cube Console', slot: 'disc' },
  slab2: { name: '128-Bit Slab', slot: 'tray' },
};

export function makeConsole(style) {
  const g = new THREE.Group();
  const slot = new THREE.Object3D(); slot.name = 'slot'; g.add(slot);
  let power, led, cColor = 0x333333;
  const ledMat = () => mat(0x220000, { emissive: 0xff2010, emissiveIntensity: 0 });
  if (style === 'frontloader') {
    const b = plastic(0xbcbcb6), d = plastic(0x5a5a5c);
    rbox(0.26, 0.085, 0.21, 0.008, b, 0, 0.0425, 0, g);
    box(0.26, 0.02, 0.1, d, 0, 0.088, -0.05, g);
    box(0.16, 0.05, 0.004, d, -0.02, 0.05, 0.106, g); // door
    power = box(0.025, 0.012, 0.01, plastic(0x777777), 0.08, 0.03, 0.108, g);
    box(0.025, 0.012, 0.01, plastic(0x777777), 0.08, 0.055, 0.108, g);
    led = box(0.006, 0.006, 0.004, ledMat(), 0.105, 0.043, 0.108, g);
    for (const x of [-0.09, -0.06]) box(0.018, 0.022, 0.004, plastic(0x222222), x + 0.17, 0.035, 0.107, g).position.x = x + 0.17 - 0.06;
    slot.position.set(-0.02, 0.048, 0.105 + 0.03); slot.rotation.x = -Math.PI / 2; cColor = 0xbcbcb6;
  } else if (style === 'super16') {
    const b = plastic(0xbfbfc2);
    rbox(0.24, 0.065, 0.2, 0.02, b, 0, 0.0325, 0, g);
    rbox(0.16, 0.02, 0.07, 0.01, plastic(0xa5a5aa), 0, 0.07, -0.03, g);
    box(0.14, 0.012, 0.025, plastic(0x2b2b2e), 0, 0.078, -0.03, g);
    power = box(0.03, 0.012, 0.02, plastic(0x8a86a6), -0.07, 0.07, 0.04, g);
    box(0.03, 0.012, 0.02, plastic(0x8a86a6), 0.07, 0.07, 0.04, g);
    rbox(0.03, 0.03, 0.006, 0.01, plastic(0x6b5f9b), 0, 0.068, 0.04, g).rotation.x = -Math.PI / 2;
    led = box(0.006, 0.004, 0.006, ledMat(), -0.04, 0.066, 0.06, g);
    slot.position.set(0, 0.04, -0.03); cColor = 0xbfbfc2;
  } else if (style === 'tri64') {
    const b = plastic(0x2c2c30, 0.4);
    rbox(0.26, 0.06, 0.19, 0.02, b, 0, 0.03, 0, g);
    rbox(0.14, 0.04, 0.12, 0.03, b, 0, 0.07, -0.02, g);
    box(0.125, 0.012, 0.022, plastic(0x111111), 0, 0.087, -0.03, g);
    for (let i = 0; i < 4; i++) box(0.022, 0.015, 0.004, plastic(0x111111), -0.075 + i * 0.05, 0.025, 0.097, g);
    power = box(0.025, 0.012, 0.02, plastic(0x55555c), -0.05, 0.091, 0.03, g);
    box(0.025, 0.012, 0.02, plastic(0x55555c), 0.05, 0.091, 0.03, g);
    led = box(0.006, 0.004, 0.006, ledMat(), 0, 0.091, 0.035, g);
    slot.position.set(0, 0.055, -0.03); cColor = 0x2c2c30;
  } else if (style === 'drive16') {
    const b = plastic(0x111112, 0.35);
    rbox(0.28, 0.055, 0.21, 0.012, b, 0, 0.0275, 0, g);
    const ring = cyl(0.075, 0.08, 0.012, plastic(0x1b1b1d, 0.3), -0.05, 0.06, 0.01, g, 40);
    cyl(0.06, 0.06, 0.014, plastic(0x0b0b0b), -0.05, 0.06, 0.01, g, 40);
    box(0.11, 0.012, 0.025, plastic(0x050505), 0.05, 0.062, -0.05, g);
    power = box(0.03, 0.01, 0.015, plastic(0x2b2b2d), 0.09, 0.06, 0.06, g);
    box(0.08, 0.002, 0.004, mat(0xc02020), 0.06, 0.056, 0.104, g);
    led = box(0.006, 0.004, 0.006, ledMat(), 0.06, 0.058, 0.08, g);
    slot.position.set(0.05, 0.04, -0.05); cColor = 0x111112;
  } else if (style === 'discbox') {
    const b = plastic(0xb9b9bd);
    rbox(0.27, 0.055, 0.19, 0.012, b, 0, 0.0275, 0, g);
    const lid = cyl(0.068, 0.07, 0.01, plastic(0xa7a7ab), -0.05, 0.06, -0.005, g, 48); lid.name = 'lid';
    box(0.04, 0.008, 0.012, plastic(0x8f8f95), 0.08, 0.059, -0.05, g);
    power = box(0.02, 0.008, 0.012, plastic(0x8f8f95), 0.08, 0.059, 0.02, g);
    led = box(0.006, 0.004, 0.006, ledMat(), 0.11, 0.058, 0.02, g);
    for (const x of [-0.06, 0.03]) box(0.04, 0.015, 0.004, plastic(0x2a2a2a), x, 0.025, 0.096, g);
    slot.position.set(-0.05, 0.068, -0.005); cColor = 0xb9b9bd;
  } else if (style === 'woodgrain') {
    const top = plastic(0x161616, 0.5);
    const wood = mat(0xffffff, { map: woodTex('#6b4321', '#3a220e', 'vcs'), roughness: 0.45 });
    rbox(0.34, 0.06, 0.23, 0.01, top, 0, 0.03, 0, g);
    for (let i = 0; i < 10; i++) box(0.34, 0.004, 0.006, top, 0, 0.062, -0.1 + i * 0.012, g);
    box(0.34, 0.045, 0.012, wood, 0, 0.045, 0.11, g);
    box(0.1, 0.015, 0.06, top, 0, 0.068, -0.03, g);
    for (let i = 0; i < 4; i++) { const s = box(0.008, 0.02, 0.008, metal(0xcccccc), -0.12 + i * 0.08 + (i > 1 ? 0.08 : 0), 0.075, 0.07, g); s.rotation.x = -0.4; if (i === 0) power = s; }
    led = box(0.006, 0.004, 0.006, ledMat(), -0.15, 0.064, 0.09, g);
    slot.position.set(0, 0.045, -0.03); cColor = 0x161616;
  } else if (style === 'mini') {
    const b = plastic(0xeeeeea);
    rbox(0.14, 0.04, 0.14, 0.008, b, 0, 0.02, 0, g);
    box(0.1, 0.008, 0.003, plastic(0x222222), 0, 0.028, 0.071, g);
    power = box(0.02, 0.01, 0.02, plastic(0x2244aa), 0.045, 0.042, -0.04, g);
    led = box(0.005, 0.004, 0.005, ledMat(), 0.045, 0.041, -0.015, g);
    slot.position.set(0, 0.028, 0.071 + 0.03); slot.rotation.x = -Math.PI / 2; cColor = 0xeeeeea;
  } else if (style === 'handheld') {
    const b = plastic(0xd8d5cc);
    rbox(0.18, 0.05, 0.15, 0.015, b, 0, 0.025, 0, g);
    rbox(0.11, 0.03, 0.06, 0.008, plastic(0xc5c2b8), 0, 0.06, -0.035, g);
    box(0.07, 0.012, 0.014, plastic(0x2a2a2a), 0, 0.072, -0.035, g);
    rbox(0.07, 0.05, 0.004, 0.004, plastic(0x7b8b4a, 0.3), 0, 0.03, 0.076, g);
    power = box(0.02, 0.008, 0.014, plastic(0x8b2c5a), 0.06, 0.053, 0.03, g);
    led = box(0.005, 0.004, 0.005, ledMat(), 0.06, 0.052, 0.055, g);
    slot.position.set(0, 0.06, -0.035); cColor = 0xd8d5cc;
  } else if (style === 'motion') {
    // slim upright white console on a clear stand, glowing slot
    const w = plastic(0xf4f4f2, 0.3);
    box(0.11, 0.008, 0.2, new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, roughness: 0.1 }), 0, 0.004, 0, g);
    rbox(0.045, 0.158, 0.215, 0.008, w, 0, 0.087, 0, g);
    box(0.046, 0.16, 0.004, plastic(0xdedede, 0.4), 0, 0.087, 0.108, g);
    box(0.006, 0.125, 0.003, plastic(0x111111), 0, 0.095, 0.111, g);
    const glow = box(0.0045, 0.128, 0.002, mat(0x0a1a30, { emissive: 0x3aa0ff, emissiveIntensity: 0 }), 0.0005, 0.095, 0.1115, g); glow.name = 'led';
    led = glow;
    power = box(0.012, 0.012, 0.005, plastic(0xcccccc), 0.012, 0.025, 0.111, g);
    box(0.012, 0.008, 0.005, plastic(0xcccccc), 0.012, 0.155, 0.111, g);
    // sensor bar lying in front
    rbox(0.23, 0.011, 0.016, 0.005, plastic(0x0c0c0c, 0.25), 0, 0.0055, 0.2, g);
    slot.position.set(0, 0.095, 0.111); cColor = 0xf4f4f2;
  } else if (style === 'slab2') {
    const b = plastic(0x141416, 0.35);
    box(0.3, 0.075, 0.18, b, 0, 0.0375, 0, g);
    for (let i = 0; i < 7; i++) box(0.3, 0.004, 0.18, plastic(0x0b0b0c), 0, 0.012 + i * 0.009, 0, g).scale.set(1, 1, 1.004);
    box(0.17, 0.018, 0.004, plastic(0x1d1d20, 0.25), -0.04, 0.05, 0.091, g);
    box(0.3, 0.012, 0.004, plastic(0x26262a), 0, 0.068, 0.091, g);
    power = box(0.012, 0.012, 0.004, plastic(0x2a2a2e), 0.1, 0.05, 0.092, g);
    led = box(0.006, 0.006, 0.003, mat(0x002000, { emissive: 0x30ff60, emissiveIntensity: 0 }), 0.12, 0.05, 0.093, g);
    for (const x of [-0.1, -0.05]) box(0.035, 0.012, 0.003, plastic(0x050505), x, 0.022, 0.091, g);
    slot.position.set(-0.04, 0.05, 0.093); cColor = 0x141416;
  } else if (style === 'cube') {
    const b = plastic(0x4b3f8a, 0.4);
    rbox(0.15, 0.11, 0.16, 0.012, b, 0, 0.055, 0, g);
    const lid = cyl(0.055, 0.055, 0.006, plastic(0x3d3373, 0.35), 0, 0.112, -0.005, g, 40); lid.name = 'lid';
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 20, Math.PI), plastic(0x3d3373)); handle.position.set(0, 0.07, -0.085); handle.rotation.y = Math.PI / 2; handle.rotation.z = Math.PI / 2; handle.rotation.set(0, 0, 0); handle.position.set(0, 0.09, -0.083); g.add(handle);
    for (let i = 0; i < 4; i++) box(0.02, 0.018, 0.004, plastic(0x222222), -0.045 + i * 0.03, 0.025, 0.081, g);
    power = cyl(0.009, 0.009, 0.006, plastic(0x2c2560), -0.05, 0.112, 0.06, g, 16);
    led = box(0.006, 0.004, 0.004, ledMat(), 0.055, 0.025, 0.081, g); led.material = mat(0x002000, { emissive: 0x30ff60, emissiveIntensity: 0 });
    slot.position.set(0, 0.116, -0.005); cColor = 0x4b3f8a;
  } else { // supergun
    const b = metal(0x1b1b1d, 0.5);
    box(0.3, 0.09, 0.25, b, 0, 0.045, 0, g);
    box(0.22, 0.012, 0.03, plastic(0x0a0a0a), 0, 0.095, -0.06, g);
    for (let i = 0; i < 6; i++) box(0.012, 0.012, 0.004, plastic([0xd02020, 0xe0c020, 0x20a040, 0x2050d0, 0xffffff, 0x888888][i]), -0.1 + i * 0.025, 0.06, 0.126, g);
    power = box(0.02, 0.02, 0.008, plastic(0xd02020), 0.12, 0.06, 0.126, g);
    led = box(0.006, 0.006, 0.004, ledMat(), 0.12, 0.03, 0.126, g);
    slot.position.set(0, 0.07, -0.06); cColor = 0x1b1b1d;
  }
  power.name = 'power'; led.name = 'led'; fuse(g);
  return { group: g, slot, power, led, slotType: CONSOLE_MODELS[style].slot, color: cColor, name: CONSOLE_MODELS[style].name };
}

export function makeGamepad(color = 0x333333) {
  const g = new THREE.Group();
  const body = plastic(color === 0x111112 ? 0x111112 : color, 0.4);
  rbox(0.13, 0.025, 0.06, 0.012, body, 0, 0.0125, 0, g);
  for (const s of [-1, 1]) rbox(0.04, 0.022, 0.05, 0.015, body, s * 0.055, 0.011, 0.02, g);
  const dp = plastic(0x1a1a1a);
  box(0.024, 0.006, 0.008, dp, -0.04, 0.026, 0.0, g); box(0.008, 0.006, 0.024, dp, -0.04, 0.026, 0.0, g);
  for (const [x, z, c] of [[0.035, 0.008, 0xb02030], [0.05, -0.006, 0xb02030], [0.02, -0.004, 0x2040b0], [0.035, -0.02, 0x2040b0]]) cyl(0.0055, 0.0055, 0.006, plastic(c), x, 0.027, z, g, 12);
  box(0.012, 0.004, 0.005, dp, -0.008, 0.026, 0.01, g); box(0.012, 0.004, 0.005, dp, 0.008, 0.026, 0.01, g);
  return fuse(g);
}

// ---------------------------------------------------------------- cartridges, discs, boards
const mediaShapes = new Map(); // every cartridge of a system is the same shape: built once
export function makeMediaObject(sys, labelMaterial) {
  const key = JSON.stringify([sys.media, sys.cart, sys.cartColor]);
  if (!mediaShapes.has(key)) mediaShapes.set(key, mediaShape(sys));
  const { parts, label, dims } = mediaShapes.get(key), g = new THREE.Group();
  for (const p of parts) g.add(p.clone());
  const labelMesh = new THREE.Mesh(label.geometry, labelMaterial); labelMesh.position.copy(label.position); labelMesh.name = 'label'; g.add(labelMesh);
  g.userData.dims = dims.slice();
  return { group: g, labelMesh };
}
function mediaShape(sys) {
  const g = new THREE.Group(); let dims, label;
  const sticker = (w, h, x, y, z) => { label = new THREE.Mesh(new THREE.PlaneGeometry(w, h)); label.position.set(x, y, z); };
  if (sys.media === 'dvd') {
    const [w, h, d] = dims = [0.135, 0.19, 0.014];
    rbox(w, h, d, 0.004, plastic(sys.cartColor ?? 0xf2f2f2, 0.35), 0, h / 2, 0, g); sticker(w - 0.008, h - 0.008, 0, h / 2, d / 2 + 0.0006);
  } else if (sys.media === 'disc') {
    const [w, h, d] = dims = [0.142, 0.125, 0.01];
    box(w, h, d, new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, roughness: 0.05 }), 0, h / 2, 0, g);
    box(0.007, h, d * 0.98, plastic(0x111111), -w / 2 + 0.0035, h / 2, 0, g);
    sticker(w - 0.012, h - 0.006, 0.004, h / 2, d / 2 - 0.001);
    box(w - 0.01, h - 0.006, 0.0006, plastic(0x222222), 0.004, h / 2, -d / 2 + 0.001, g);
  } else {
    const [w, h, d] = dims = sys.cart, c = plastic(sys.cartColor, 0.5);
    if (sys.media === 'board') {
      box(w, h, d * 0.25, mat(0x1d5a2a, { roughness: 0.6 }), 0, h / 2, 0, g);
      for (let i = 0; i < 14; i++) box(0.012 + (i % 3) * 0.006, 0.008, 0.006, plastic(0x111111), -w / 2 + 0.02 + (i % 7) * 0.025, 0.03 + Math.floor(i / 7) * 0.05, -0.004, g);
      box(w * 0.9, 0.012, d * 0.3, metal(0xd4af37), 0, 0.006, 0, g);
    } else if (sys.media === 'card') rbox(w, h, d, d * 0.45, c, 0, h / 2, 0, g);
    else {
      rbox(w, h, d, Math.min(0.004, d / 2.2), c, 0, h / 2, 0, g);
      if (sys.media === 'cart' && h > 0.09) for (let i = 0; i < 5; i++) box(w * 0.7, 0.002, 0.002, c, 0, h * 0.12 + i * 0.006, d / 2 + 0.001, g);
    }
    const lh = sys.media === 'card' ? h * 0.88 : sys.media === 'board' ? h * 0.5 : h * 0.62;
    sticker(sys.media === 'card' ? w * 0.92 : w * 0.82, lh, 0, sys.media === 'card' ? h / 2 : h - lh / 2 - h * 0.08, (sys.media === 'board' ? d * 0.125 : d / 2) + 0.0006);
  }
  return { parts: [...fuse(g).children], label, dims };
}

export function makeDiscInTray(labelMaterial) {
  const g = new THREE.Group();
  const disc = cyl(0.06, 0.06, 0.0012, metal(0xdedfe6, 0.15), 0, 0, 0, g, 48);
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.058, 48), labelMaterial);
  top.rotation.x = -Math.PI / 2; top.position.y = 0.0007; g.add(top);
  cyl(0.0075, 0.0075, 0.0016, plastic(0x777777), 0, 0, 0, g, 20);
  return g;
}

// ---------------------------------------------------------------- label art
export function labelCanvas(title, sys, img, systemName, aspect = 1.28) {
  const W = 512, H = Math.round(W / Math.min(3, Math.max(0.4, aspect || 1.28)));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const hue = [...title].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 360;
  if (img) {
    const s = Math.max(W / img.width, H / img.height);
    g.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
  } else {
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, `hsl(${hue},70%,45%)`); gr.addColorStop(1, `hsl(${(hue + 60) % 360},70%,22%)`);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.25;
    for (let i = 0; i < 12; i++) { g.fillStyle = `hsl(${(hue + i * 25) % 360},80%,60%)`; g.beginPath(); g.arc((i * 97) % W, (i * 53) % H, 30 + (i * 13) % 80, 0, 7); g.fill(); }
    g.globalAlpha = 1;
    const clean = title.replace(/\s*[\(\[].*?[\)\]]/g, '').trim() || title;
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 8;
    let size = 64; g.font = `900 ${size}px "Arial Black", Impact, sans-serif`;
    const words = clean.split(/\s+/); const lines = []; let line = '';
    const fitLines = () => { lines.length = 0; line = ''; for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > W - 50 && line) { lines.push(line); line = w; } else line = t; } lines.push(line); };
    fitLines();
    while ((lines.length * size * 1.05 > H - 120 || lines.some((l) => g.measureText(l).width > W - 30)) && size > 22) { size -= 4; g.font = `900 ${size}px "Arial Black", Impact, sans-serif`; fitLines(); }
    lines.forEach((l, i) => g.fillText(l.toUpperCase(), W / 2, H / 2 - 20 + (i - (lines.length - 1) / 2) * size * 1.05));
    g.shadowBlur = 0;
  }
  g.fillStyle = 'rgba(0,0,0,.72)'; g.fillRect(0, H - 54, W, 54);
  g.fillStyle = '#ffd84a'; g.font = 'bold 24px Helvetica, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText((systemName || '').toUpperCase(), 14, H - 27);
  g.fillStyle = '#fff'; g.textAlign = 'right'; g.font = '20px Helvetica, Arial, sans-serif';
  const short = title.length > 34 ? title.slice(0, 33) + '…' : title;
  g.fillText(short, W - 14, H - 27);
  return c;
}

// ---------------------------------------------------------------- furniture
export function makeBookcase(w = 1.4, h = 2.0, d = 0.32, shelves = 5) {
  const g = new THREE.Group();
  const wood = mat(0xffffff, { map: woodTex('#5a3a22', '#2c1a0e', 'bookcase'), roughness: 0.55 });
  const t = 0.025;
  box(t, h, d, wood, -w / 2 + t / 2, h / 2, 0, g); box(t, h, d, wood, w / 2 - t / 2, h / 2, 0, g);
  box(w, t, d, wood, 0, h - t / 2, 0, g); box(w, 0.06, d, wood, 0, 0.03, 0, g);
  box(w, h, 0.01, wood, 0, h / 2, -d / 2 + 0.005, g);
  const slots = [];
  const gap = (h - 0.06 - t) / shelves;
  for (let i = 0; i < shelves; i++) {
    const y = 0.06 + i * gap;
    if (i > 0) box(w - 2 * t, t, d - 0.01, wood, 0, y, 0.005, g);
    slots.push({ y: y + (i > 0 ? t / 2 : 0), height: gap - t, x0: -w / 2 + t + 0.01, x1: w / 2 - t - 0.01, z: 0.02 });
  }
  return { group: fuse(g), slots };
}

export function makeTurntable() {
  const g = new THREE.Group();
  const wood = mat(0xffffff, { map: woodTex('#5b3a1e', '#2c1a0b', 'deck'), roughness: 0.4 });
  rbox(0.46, 0.09, 0.36, 0.01, wood, 0, 0.045, 0, g);
  box(0.44, 0.004, 0.34, metal(0x9a9aa0, 0.35), 0, 0.091, 0, g);
  const platter = new THREE.Group(); platter.position.set(-0.05, 0.095, 0); platter.name = 'platter'; g.add(platter);
  cyl(0.152, 0.152, 0.018, metal(0xb5b5bb, 0.25), 0, 0.009, 0, platter, 64);
  const mt = cyl(0.148, 0.148, 0.003, plastic(0x141414, 0.9), 0, 0.0195, 0, platter, 64);
  for (let i = 0; i < 24; i++) { const dot = box(0.004, 0.0035, 0.002, metal(0xdddddd), Math.cos(i / 24 * 6.283) * 0.151, 0.012, Math.sin(i / 24 * 6.283) * 0.151, platter); dot.rotation.y = -i / 24 * 6.283; }
  cyl(0.0035, 0.0035, 0.03, metal(0xdddddd), 0, 0.03, 0, platter, 10);
  const recordMount = new THREE.Object3D(); recordMount.position.y = 0.022; recordMount.name = 'recordMount'; platter.add(recordMount);
  // tonearm
  const pivot = new THREE.Group(); pivot.position.set(0.16, 0.095, -0.11); pivot.name = 'arm'; g.add(pivot);
  cyl(0.022, 0.026, 0.03, metal(0x2a2a2a), 0, 0.015, 0, pivot);
  const arm = new THREE.Group(); arm.name = 'tonearm'; arm.position.y = 0.04; pivot.add(arm);
  const tube = cyl(0.004, 0.004, 0.25, metal(0xd8d8de, 0.2), 0, 0, 0.125, arm, 10); tube.rotation.x = Math.PI / 2;
  box(0.016, 0.01, 0.03, plastic(0x111111), 0, -0.006, 0.255, arm);
  cyl(0.014, 0.014, 0.03, metal(0x444444), 0, 0, -0.03, arm).rotation.x = Math.PI / 2;
  pivot.userData.rest = 0.0; pivot.userData.play = -0.6; pivot.userData.arm = arm;
  pivot.rotation.y = 0;
  const rest = cyl(0.004, 0.004, 0.04, metal(0x555555), 0.16, 0.115, 0.13, g, 8);
  const button = cyl(0.016, 0.016, 0.012, metal(0xcfcfd4, 0.3), -0.18, 0.1, 0.14, g); button.name = 'button';
  const led = cyl(0.004, 0.004, 0.004, mat(0x200000, { emissive: 0xff3010, emissiveIntensity: 0 }), -0.15, 0.095, 0.14, g, 8); led.name = 'ttled';
  const strobe = box(0.03, 0.01, 0.004, mat(0x111111), 0.19, 0.06, 0.181, g);
  fuse(g);
  return { group: g, platter, recordMount, arm: pivot, button, led };
}

// external dial-up modem (late-90s desktop style, original design): sits on top of a TV and puts it online
export const MODEM_LEDS = ['HS', 'AA', 'CD', 'OH', 'RD', 'SD', 'TR', 'MR'];
export function makeModem() {
  const g = new THREE.Group();
  const shell = plastic(0xd9d3c4, 0.5), dark = plastic(0x2a2a2e, 0.4);
  rbox(0.24, 0.036, 0.16, 0.008, shell, 0, 0.018, 0, g);
  const top = rbox(0.232, 0.012, 0.12, 0.005, shell, 0, 0.04, -0.012, g); top.rotation.x = -0.06; // raised lid
  const panel = box(0.2, 0.016, 0.004, dark, 0, 0.022, 0.081, g); panel.name = 'panel';
  // front label strip with the LED names
  const labels = canvasTex(512, 48, (c, w, h) => {
    c.fillStyle = '#2a2a2e'; c.fillRect(0, 0, w, h); c.fillStyle = '#c9c4b6'; c.font = 'bold 20px Arial'; c.textAlign = 'center';
    MODEM_LEDS.forEach((n, i) => c.fillText(n, 40 + i * 62, 40));
  }, 'modem-labels');
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.0055), new THREE.MeshStandardMaterial({ map: labels, roughness: 0.6 }));
  strip.position.set(0, 0.0165, 0.0831); g.add(strip);
  const leds = MODEM_LEDS.map((n, i) => {
    const m = new THREE.MeshStandardMaterial({ color: 0x220800, emissive: n === 'MR' ? 0x30ff50 : 0xff5020, emissiveIntensity: 0, roughness: 0.3 });
    const l = cyl(0.0035, 0.0035, 0.004, m, -0.0844 + i * 0.0242, 0.0255, 0.0835, g, 10); l.rotation.x = Math.PI / 2;
    l.name = 'lamp'; l.visible = false; return { name: n, mat: m, mesh: l };
  });
  // speaker grille slots on the lid, a little brand-free badge, rubber feet
  for (let i = 0; i < 6; i++) box(0.05, 0.0012, 0.004, dark, 0.07, 0.0465 - i * 0.0007, -0.04 + i * 0.01, g).rotation.x = -0.06;
  box(0.05, 0.0015, 0.012, plastic(0x6c6a64), -0.07, 0.0468, -0.03, g).rotation.x = -0.06;
  for (const [x, z] of [[-0.1, -0.06], [0.1, -0.06], [-0.1, 0.06], [0.1, 0.06]]) cyl(0.008, 0.008, 0.003, dark, x, 0.0015, z, g, 10);
  // phone cord out the back
  const cord = cyl(0.0025, 0.0025, 0.08, plastic(0xcfc8b6), 0.08, 0.012, -0.11, g, 8); cord.rotation.x = Math.PI / 2;
  fuse(g);
  return { group: g, leds, name: 'Dial-up modem' };
}

export function makeRecord(labelTex) {
  const g = new THREE.Group();
  const grooves = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#0a0a0a'; c.fillRect(0, 0, w, h);
    for (let r = 80; r < 252; r += 1.5) { c.strokeStyle = `rgba(255,255,255,${0.03 + ((r * 7) % 5) * 0.008})`; c.beginPath(); c.arc(w / 2, h / 2, r, 0, 7); c.stroke(); }
  }, 'grooves');
  const disc = cyl(0.15, 0.15, 0.002, mat(0xffffff, { map: grooves, roughness: 0.25, metalness: 0.2 }), 0, 0.001, 0, g, 64);
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.15, 64), mat(0xffffff, { map: grooves, roughness: 0.22, metalness: 0.25 }));
  top.rotation.x = -Math.PI / 2; top.position.y = 0.00205; g.add(top);
  const label = new THREE.Mesh(new THREE.CircleGeometry(0.05, 48), new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.7 }));
  label.rotation.x = -Math.PI / 2; label.position.y = 0.0022; label.name = 'label'; g.add(label);
  const lb = label.clone(); lb.rotation.x = Math.PI / 2; lb.position.y = -0.0002; g.add(lb);
  g.userData.dims = [0.3, 0.003, 0.3];
  return g;
}

export function makeSleeve(coverTex) {
  const g = new THREE.Group();
  const s = 0.315;
  box(s, s, 0.005, mat(0xe8e2d4, { roughness: 0.85 }), 0, s / 2, 0, g);
  const front = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshStandardMaterial({ map: coverTex, roughness: 0.6 }));
  front.position.set(0, s / 2, 0.0028); front.name = 'cover'; g.add(front);
  const back = front.clone(); back.rotation.y = Math.PI; back.position.z = -0.0028; g.add(back);
  g.userData.dims = [s, s, 0.005];
  return g;
}

export function makeSpeaker() {
  const g = new THREE.Group();
  const wood = mat(0xffffff, { map: woodTex('#4a2e17', '#24150a', 'spk'), roughness: 0.5 });
  box(0.24, 0.38, 0.24, wood, 0, 0.19, 0, g);
  box(0.21, 0.35, 0.005, mat(0xffffff, { map: cloth('#45403a') }), 0, 0.19, 0.121, g);
  return fuse(g);
}

// generic poster frame
export function makePoster(tex, w, h) {
  const g = new THREE.Group(); g.userData.noBake = true;
  box(w + 0.03, h + 0.03, 0.015, plastic(0x111111), 0, 0, 0, g);
  const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }));
  p.position.z = 0.0085; g.add(p);
  return g;
}

export function posterTex(i) {
  const palettes = [['#ff3cac', '#784ba0', '#2b86c5'], ['#f9d423', '#ff4e50', '#1d1d3b'], ['#00f5d4', '#9b5de5', '#0b0033'], ['#fe5f75', '#fc9842', '#2a0845'], ['#43e97b', '#38f9d7', '#0c1b33']];
  const words = ['PLAYER 1', 'HIGH SCORE', 'INSERT COIN', 'NIGHT DRIVE', 'CONTINUE?', 'PRESS START', 'TURBO', 'LEVEL UP'];
  const pal = palettes[i % palettes.length];
  return canvasTex(400, 560, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, pal[2]); gr.addColorStop(0.55, pal[1]); gr.addColorStop(1, pal[0]);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = pal[0]; g.globalAlpha = 0.9;
    g.beginPath(); g.arc(w / 2, h * 0.45, 110, Math.PI, 0); g.fill();
    g.globalAlpha = 1; g.fillStyle = pal[2];
    for (let k = 0; k < 7; k++) g.fillRect(w / 2 - 110, h * 0.45 - 90 + k * 14 + k * k, 220, 4 + k);
    g.strokeStyle = pal[1]; g.lineWidth = 2; g.globalAlpha = 0.7;
    for (let k = 0; k < 12; k++) { const y = h * 0.62 + k * k * 2.2; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let k = -8; k <= 8; k++) { g.beginPath(); g.moveTo(w / 2 + k * 12, h * 0.62); g.lineTo(w / 2 + k * 60, h); g.stroke(); }
    g.globalAlpha = 1; g.fillStyle = '#fff'; g.font = '900 52px "Arial Black", Impact, sans-serif'; g.textAlign = 'center';
    g.shadowColor = pal[0]; g.shadowBlur = 18;
    g.fillText(words[i % words.length], w / 2, 90);
  }, 'poster' + i);
}

// Room style (package "rooms" entry, textures already loaded as .map): a colour string or
// { map, color, repeat, roughness } per surface. Anything missing keeps the built-in look.
function styleTex(o, repeat) {
  const t = o?.map; if (!t) return null;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...(Array.isArray(o.repeat) ? o.repeat : repeat));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
function styleMat(o, repeat, roughness) {
  if (!o) return null;
  if (typeof o === 'string') return mat(o, { roughness });
  const map = styleTex(o, repeat);
  if (!map && !o.color) return null;
  return mat(o.color || 0xffffff, { ...(map ? { map } : {}), roughness: o.roughness ?? roughness });
}

// The view out of the window: night, dawn, day or dusk. Same skyline each time, lit windows only after dark.
const SKY = {
  night: { top: '#060a1e', bottom: '#2a1f4a', stars: 1, sun: null, town: '#0b0b18', lit: 0.6, glow: 0.6 },
  dawn: { top: '#2e3f78', bottom: '#f2a27a', stars: 0.25, sun: ['#ffe2b0', 0.15, 0.78, 30], town: '#1c1a2c', lit: 0.85, glow: 0.8 },
  day: { top: '#3f86d8', bottom: '#bfe0f7', stars: 0, sun: ['#fffbe8', 0.72, 0.2, 28], town: '#4a5468', lit: 2, glow: 1 },
  dusk: { top: '#28206a', bottom: '#ff7b45', stars: 0.15, sun: ['#ffcf7a', 0.3, 0.72, 34], town: '#151325', lit: 0.75, glow: 0.8 },
};
function drawSky(c, w, h, phase) {
  const P = SKY[phase] || SKY.night, r = rng(4);
  const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, P.top); gr.addColorStop(1, P.bottom); c.fillStyle = gr; c.fillRect(0, 0, w, h);
  for (let i = 0; i < 160; i++) { const a = r() * P.stars, x = r() * w, y = r() * h * 0.7; if (a > 0.02) { c.fillStyle = `rgba(255,255,255,${a})`; c.fillRect(x, y, 1.5, 1.5); } }
  if (phase === 'night') { c.fillStyle = '#fff6d8'; c.shadowColor = '#fff6d8'; c.shadowBlur = 30; c.beginPath(); c.arc(w * 0.75, h * 0.25, 26, 0, 7); c.fill(); c.shadowBlur = 0; }
  else if (P.sun) { const [col, x, y, rad] = P.sun; c.fillStyle = col; c.shadowColor = col; c.shadowBlur = 50; c.beginPath(); c.arc(w * x, h * y, rad, 0, 7); c.fill(); c.shadowBlur = 0; }
  c.fillStyle = P.town; for (let i = 0; i < 14; i++) { const bw = 20 + r() * 40, bh = 40 + r() * 140; const x = i * 38; c.fillRect(x, h - bh, bw, bh); c.fillStyle = '#ffd36a'; for (let k = 0; k < 8; k++) { const on = r() > P.lit, wx = x + 4 + r() * (bw - 8), wy = h - bh + 6 + r() * (bh - 12); if (on) c.fillRect(wx, wy, 3, 4); } c.fillStyle = P.town; }
}
export function skyPhase(d = new Date()) { const t = d.getHours() + d.getMinutes() / 60; return t < 5.5 || t >= 20.5 ? 'night' : t < 8 ? 'dawn' : t < 17.5 ? 'day' : 'dusk'; }
/** Repaint the window for this time of day. */
export function setSky(room, phase) {
  const win = room?.win, t = win?.material.map; if (!t) return;
  drawSky(t.image.getContext('2d'), t.image.width, t.image.height, phase);
  t.needsUpdate = true; win.material.emissiveIntensity = (SKY[phase] || SKY.night).glow;
}

export function makeRoom(custom = {}, style = null) {
  const S = style || {};
  const g = new THREE.Group();
  const W = 8, D = 7, H = 2.8;
  const floorTex = custom.floor || woodTex('#8a5c38', '#3d2715', 'floor', [4, 3.5], 'planks');
  if (custom.floor) { floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(4, 4); }
  const wallTex = custom.wallpaper || canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#3d4a5c'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.035)'; for (let x = 0; x < w; x += 32) c.fillRect(x, 0, 14, h);
    c.fillStyle = 'rgba(255,220,160,0.05)'; for (let y = 0; y < h; y += 64) for (let x = 0; x < w; x += 64) { c.beginPath(); c.arc(x + 32 + ((y / 64) % 2) * 16, y + 32, 6, 0, 7); c.fill(); }
  }, 'wallpaper', [10, 3]);
  if (custom.wallpaper) { wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping; wallTex.repeat.set(6, 2); }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), shellMat(styleMat(S.floor, [4, 4], 0.6) || mat(0xffffff, { map: floorTex, roughness: 0.6 })));
  floor.rotation.x = -Math.PI / 2; floor.name = 'floor'; g.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), shellMat(styleMat(S.ceiling, [4, 4], 0.95) || mat(0xe8e4dc, { roughness: 0.95 })));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = H; g.add(ceil);
  const wallM = shellMat(styleMat(S.wall, [6, 2], 0.9) || mat(0xffffff, { map: wallTex, roughness: 0.9 }));
  const baseM = shellMat(styleMat(S.baseboard, [8, 1], 0.55) || mat(0xece6da));
  const wain0 = styleMat(S.wainscot, [8, 1], 0.8), wainM = wain0 && shellMat(wain0), wainH = S.wainscot?.height ?? 1;
  const walls = [[0, -D / 2, 0, W], [0, D / 2, Math.PI, W], [-W / 2, 0, Math.PI / 2, D], [W / 2, 0, -Math.PI / 2, D]];
  for (const [x, z, ry, len] of walls) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(len, H), wallM); w.position.set(x, H / 2, z); w.rotation.y = ry; w.name = 'wall'; g.add(w);
    if (wainM) { const p = new THREE.Mesh(new THREE.PlaneGeometry(len, wainH), wainM); p.position.set(x + Math.sin(ry) * 0.006, wainH / 2, z + Math.cos(ry) * 0.006); p.rotation.y = ry; p.name = 'wall'; g.add(p); }
    const bb = box(len, 0.1, 0.02, baseM, 0, 0.05, 0, g); bb.position.set(x + Math.sin(ry) * 0.01, 0.05, z + Math.cos(ry) * 0.01); bb.rotation.y = ry;
  }
  // window: the sky at this time of day (setSky changes it)
  const sky = canvasTex(512, 384, (c, w, h) => drawSky(c, w, h, 'night'), 'sky');
  const win = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.1), mat(0xffffff, { map: sky, emissive: 0xffffff, emissiveMap: sky, emissiveIntensity: 0.6 }));
  const wg = new THREE.Group(); g.add(wg); if (S.window === 'north') wg.rotation.y = Math.PI;
  win.position.set(-1.6, 1.6, D / 2 - 0.01); win.rotation.y = Math.PI; wg.add(win);
  const fr = plastic(0xf2efe8, 0.6);
  for (const [w, h, x, y] of [[1.7, 0.05, 0, 0.575], [1.7, 0.05, 0, -0.575], [0.05, 1.2, 0.825, 0], [0.05, 1.2, -0.825, 0], [0.03, 1.1, 0, 0], [1.6, 0.03, 0, 0]]) box(w, h, 0.04, fr, -1.6 - x, 1.6 + y, D / 2 - 0.02, wg);
  box(1.8, 0.04, 0.15, fr, -1.6, 1.0, D / 2 - 0.07, wg); win.name = 'window'; fuse(wg);
  // rug (style: false = none, or { texture, size, position, round } replaces it; hide 'rug' drops only the built-in one)
  const R = S.rug && typeof S.rug === 'object' ? S.rug : null;
  if (S.rug !== false && (R || !S.hide?.includes('rug'))) {
    const rugTex = canvasTex(512, 384, (c, w, h) => {
      c.fillStyle = '#6b1e2a'; c.fillRect(0, 0, w, h); c.strokeStyle = '#e8c070'; c.lineWidth = 10; c.strokeRect(20, 20, w - 40, h - 40);
      c.strokeStyle = '#1f3550'; c.lineWidth = 16; c.strokeRect(46, 46, w - 92, h - 92);
      c.fillStyle = '#e8c070'; for (let i = 0; i < 5; i++) { c.save(); c.translate(w / 2, h / 2); c.rotate(i * Math.PI / 5); c.fillRect(-90, -6, 180, 12); c.restore(); }
    }, 'rug');
    const [rw, rd] = R?.size || [3.2, 2.4], [rx, rz] = R?.position || [0, -0.4];
    const rugGeo = R?.round ? new THREE.CircleGeometry(0.5, 64).scale(rw, rd, 1) : new THREE.PlaneGeometry(rw, rd);
    const rug = new THREE.Mesh(rugGeo, shellMat(mat(R?.color || 0xffffff, { map: styleTex(R, [1, 1]) || rugTex, roughness: R?.roughness ?? 1 })));
    rug.rotation.x = -Math.PI / 2; rug.position.set(rx, 0.004, rz); rug.name = 'floor'; g.add(rug);
  }
  return { group: g, W, D, H, win, mats: { floor: floor.material, ceiling: ceil.material, wall: wallM, wainscot: wainM, wainH } };
}

export function makeCouch() {
  const g = new THREE.Group();
  const f = mat(0xffffff, { map: cloth('#5a6b4a'), roughness: 1 });
  rbox(2.0, 0.42, 0.9, 0.06, f, 0, 0.21, 0, g);
  rbox(2.0, 0.5, 0.22, 0.08, f, 0, 0.62, 0.34, g);
  for (const s of [-1, 1]) rbox(0.22, 0.6, 0.9, 0.08, f, s * 0.95, 0.3, 0, g);
  for (const s of [-1, 0, 1]) rbox(0.6, 0.12, 0.62, 0.05, f, s * 0.6, 0.47, -0.06, g);
  return fuse(g);
}

export function makeTable(w, h, d, woodKey = 'table', color = '#6a4426') {
  const g = new THREE.Group();
  const wood = mat(0xffffff, { map: woodTex(color, '#2a170a', woodKey), roughness: 0.45 });
  box(w, 0.04, d, wood, 0, h - 0.02, 0, g);
  for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) box(0.05, h - 0.04, 0.05, wood, x * (w / 2 - 0.05), (h - 0.04) / 2, z * (d / 2 - 0.05), g);
  return fuse(g);
}

export function makeLowStand(w = 3.6, h = 0.5, d = 0.5) {
  const g = new THREE.Group();
  const wood = mat(0xffffff, { map: woodTex('#4a3222', '#24150c', 'stand'), roughness: 0.5 });
  box(w, 0.04, d, wood, 0, h - 0.02, 0, g);
  box(w, 0.04, d, wood, 0, 0.06, 0, g);
  box(w - 0.04, 0.03, d - 0.04, wood, 0, h / 2, 0, g);
  for (const x of [-w / 2 + 0.02, -w / 6, w / 6, w / 2 - 0.02]) box(0.04, h - 0.04, d, wood, x, h / 2, 0, g);
  box(w, h, 0.02, wood, 0, h / 2, -d / 2 + 0.01, g);
  return fuse(g);
}

export function makeLamp() {
  const g = new THREE.Group();
  cyl(0.12, 0.14, 0.03, metal(0x222222), 0, 0.015, 0, g);
  cyl(0.012, 0.012, 1.5, metal(0x8a7a5a), 0, 0.78, 0, g, 10);
  const shade = cyl(0.13, 0.2, 0.25, mat(0xf2e2c0, { emissive: 0xffcc88, emissiveIntensity: 0.6, side: THREE.DoubleSide, roughness: 1 }), 0, 1.55, 0, g, 24);
  const l = new THREE.PointLight(0xffc787, 6, 7, 1.6); l.position.set(0, 1.5, 0); l.userData.main = true; l.userData.rad = 0.14; g.add(l); g.userData.noBake = true; shade.userData.lamp = true; shade.name = 'shade';
  return fuse(g);
}

export function makeMotionRemote(withNunchuk = false) {
  const g = new THREE.Group();
  const w = plastic(0xf6f6f4, 0.3);
  rbox(0.036, 0.03, 0.148, 0.012, w, 0, 0.015, 0, g);
  const gr = plastic(0x9a9a9a, 0.4);
  box(0.016, 0.004, 0.005, gr, 0, 0.031, -0.045, g); box(0.005, 0.004, 0.016, gr, 0, 0.031, -0.045, g);
  cyl(0.008, 0.008, 0.004, plastic(0xe8e8e8, 0.25), 0, 0.031, -0.018, g, 20);
  for (const z of [0.01, 0.03]) box(0.006, 0.003, 0.006, gr, 0, 0.031, z, g);
  for (const z of [0.045, 0.058]) cyl(0.0045, 0.0045, 0.003, plastic(0xe8e8e8), 0, 0.031, z, g, 14);
  box(0.03, 0.022, 0.003, plastic(0x0c0c0c, 0.15), 0, 0.015, -0.0745, g);
  for (let i = 0; i < 4; i++) box(0.003, 0.002, 0.002, mat(0x203050, { emissive: 0x3aa0ff, emissiveIntensity: i === 0 ? 1.5 : 0 }), -0.009 + i * 0.006, 0.0305, 0.066, g);
  if (withNunchuk) {
    const n = new THREE.Group(); n.position.set(0.11, 0, 0.03); n.rotation.y = 0.3; g.add(n);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.06, 6, 16), w); body.rotation.x = Math.PI / 2; body.position.y = 0.021; body.scale.set(1, 1, 0.9); n.add(body);
    cyl(0.009, 0.009, 0.008, plastic(0x777777), 0, 0.044, -0.03, n, 16);
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.02, 0.07), new THREE.Vector3(-0.02, 0.006, 0.11), new THREE.Vector3(-0.09, 0.004, 0.1), new THREE.Vector3(-0.11, 0.012, 0.03)]);
    const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.0025, 6), plastic(0xeeeeee)); n.add(cable);
  }
  return fuse(g);
}

// channel number / input name overlay drawn onto the screen
export function makeOSD() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 384;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const draw = (big, small) => {
    const g = c.getContext('2d'); g.clearRect(0, 0, 512, 384);
    g.font = 'bold 54px "Courier New", monospace'; g.textAlign = 'right'; g.textBaseline = 'top';
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(big, 484, 32); g.fillStyle = '#4dff6a'; g.fillText(big, 480, 28);
    if (small) {
      g.font = 'bold 26px "Courier New", monospace'; g.textAlign = 'left'; g.textBaseline = 'bottom';
      const sm = small.length > 30 ? small.slice(0, 29) + '…' : small;
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(sm, 34, 354); g.fillStyle = '#ffffff'; g.fillText(sm, 30, 350);
    }
    t.needsUpdate = true;
  };
  return { texture: t, draw };
}
