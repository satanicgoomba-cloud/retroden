// The room's light. Instead of every lamp being worked out again for every dot on the screen, a worker (js/bakeworker.js)
// works it out once, with soft shadows and bounced light, and the drawing only looks it up. That looks better and is
// much lighter for a headset. On top of it: the TVs light the room with what's on them, and shiny things mirror the room.
import * as THREE from 'three';

const RES = 16, SIZE = [8, 2.8, 7], NG = [128, 45, 112], PROBES = [33, 12, 29];
const ATLAS = { w: 256, h: 320, at: [[0, 0], [128, 0], [0, 112], [128, 112], [0, 157], [112, 157]] }; // floor, ceiling, north, south, west, east
const flat3 = (r, g, b) => { const t = new THREE.Data3DTexture(new Uint16Array([r, g, b, 1].map((v) => THREE.DataUtils.toHalfFloat(v))), 1, 1, 1); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.needsUpdate = true; return t; };
const flat2 = (r, g, b) => { const t = new THREE.DataTexture(new Uint16Array([r, g, b, 1].map((v) => THREE.DataUtils.toHalfFloat(v))), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType); t.needsUpdate = true; return t; };
const black = new THREE.WebGLCubeRenderTarget(1);
const tvLight = new THREE.WebGLRenderTarget(2, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType });

// shared by every material in the room
const U = {
  rdMap: { value: flat2(0.8, 0.75, 0.7) }, rdV0: { value: flat3(0.35, 0.33, 0.3) }, rdV1: { value: flat3(0, 0.6, 0) }, rdCube: { value: black.texture },
  rdGain: { value: 1 }, rdTV: { value: tvLight.texture }, rdTVon: { value: new THREE.Vector2() },
  rdTVp: { value: [new THREE.Vector3(), new THREE.Vector3()] }, rdTVn: { value: [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] },
};
export const lightUniforms = U;

const VERT = `varying vec3 vRdW; varying vec3 vRdTV0; varying vec3 vRdTV1; uniform sampler2D rdTV;`;
const FRAG = `
varying vec3 vRdW; varying vec3 vRdTV0; varying vec3 vRdTV1;
uniform sampler2D rdMap; uniform highp sampler3D rdV0; uniform highp sampler3D rdV1; uniform samplerCube rdCube;
uniform float rdGain; uniform vec2 rdTVon; uniform vec3 rdTVp[2]; uniform vec3 rdTVn[2];
const vec3 rdMin = vec3(-4.0, 0.0, -3.5); const vec3 rdSize = vec3(8.0, 2.8, 7.0);
#ifdef RD_SHELL
vec3 rdShell(vec3 p, vec3 n) {
  vec3 q = (p - rdMin) * 16.0; vec2 uv, at, sz; vec3 a = abs(n);
  if (a.y > 0.5) { uv = q.xz; sz = vec2(128.0, 112.0); at = n.y > 0.0 ? vec2(0.0) : vec2(128.0, 0.0); }
  else if (a.z > 0.5) { uv = q.xy; sz = vec2(128.0, 45.0); at = n.z > 0.0 ? vec2(0.0, 112.0) : vec2(128.0, 112.0); }
  else { uv = q.zy; sz = vec2(112.0, 45.0); at = n.x > 0.0 ? vec2(0.0, 157.0) : vec2(112.0, 157.0); }
  return texture2D(rdMap, (at + clamp(uv, vec2(0.5), sz - 0.5)) / vec2(256.0, 320.0)).rgb;
}
#endif
vec3 rdAir(vec3 p, vec3 n) {
  vec3 t = clamp((p + n * 0.09 - rdMin) / rdSize, 0.0, 1.0); t = (t * vec3(32.0, 11.0, 28.0) + 0.5) / vec3(33.0, 12.0, 29.0);
  vec3 d = texture(rdV1, t).xyz; return texture(rdV0, t).rgb * max(0.3, 1.15 + dot(d, n));
}
float rdScreen(vec3 p, vec3 n, vec3 c, vec3 cn) {
  vec3 l = c - p; float d2 = dot(l, l) + 0.02; l *= inversesqrt(d2);
  return (dot(n, l) * 0.8 + 0.2) * step(-0.25, dot(n, l)) * max(0.0, dot(-l, cn)) / (d2 + 0.35) + 0.03 * length(cn) / (1.0 + d2 * 0.2); // (and a little that comes back off the walls)
}
`;
const SHADE = `
{
  vec3 rdN = inverseTransformDirection(normal, viewMatrix);
  #ifdef RD_SHELL
    vec3 rdE = rdShell(vRdW, rdN) * rdGain;
  #else
    vec3 rdE = rdAir(vRdW, rdN) * rdGain;
  #endif
  if (rdTVon.x > 0.0) rdE += vRdTV0 * rdScreen(vRdW, rdN, rdTVp[0], rdTVn[0]);
  if (rdTVon.y > 0.0) rdE += vRdTV1 * rdScreen(vRdW, rdN, rdTVp[1], rdTVn[1]);
  reflectedLight.indirectDiffuse += rdE * RECIPROCAL_PI * material.diffuseColor;
  #ifdef RD_GLOSS
    vec3 rdR = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
    vec3 rdP = clamp(vRdW, rdMin + 0.02, rdMin + rdSize - 0.02), rdI = 1.0 / (rdR + sign(rdR) * 1e-4 + step(abs(rdR), vec3(0.0)) * 1e-4);
    vec3 rdT = max((rdMin - rdP) * rdI, (rdMin + rdSize - rdP) * rdI); // where the mirrored ray meets the walls
    vec3 rdD = rdP + rdR * min(rdT.x, min(rdT.y, rdT.z)) - vec3(0.0, 1.35, 0.0);
    float rdRg = material.roughness;
    vec3 rdL = textureLod(rdCube, vec3(rdD.x, rdD.y, rdD.z), rdRg * 6.5).rgb * rdGain;
    float rdLum = dot(rdE, vec3(0.1)); // in the dark corners there is less to mirror
    reflectedLight.indirectSpecular += rdL * min(1.0, 0.25 + rdLum) * EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColor, material.specularF90, rdRg);
  #endif
}
`;
const glossy = (m) => m.roughness < 0.78 || m.metalness > 0.3;
for (const C of [THREE.MeshStandardMaterial, THREE.MeshPhysicalMaterial]) {
  C.prototype.onBeforeCompile = function (s) {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT)
      .replace('#include <project_vertex>', `#include <project_vertex>
      vec4 rdw = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        rdw = instanceMatrix * rdw;
      #endif
      vRdW = (modelMatrix * rdw).xyz; vRdTV0 = texture2D(rdTV, vec2(0.25, 0.5)).rgb; vRdTV1 = texture2D(rdTV, vec2(0.75, 0.5)).rgb;`);
    s.fragmentShader = (glossy(this) ? '#define RD_GLOSS\n' : '') + s.fragmentShader.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + FRAG).replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + SHADE);
  };
  C.prototype.customProgramCacheKey = function () { return glossy(this) ? 'rd-gloss' : 'rd-matt'; };
}
/** The room's own floor, walls and ceiling get the fine light map. */
export function shellMat(m) { const c = m.clone(); c.defines = { ...c.defines, RD_SHELL: '' }; return c; }

// ---------------------------------------------------------------- what the room is made of
const avg = new WeakMap();
function texColor(t) { // the average colour of a picture
  const img = t?.image; if (!img) return null; if (avg.has(t)) return avg.get(t);
  let c = null;
  try { const k = document.createElement('canvas'); k.width = k.height = 4; const g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 4, 4); const d = g.getImageData(0, 0, 4, 4).data; c = [0, 0, 0]; for (let i = 0; i < 64; i += 4) for (let j = 0; j < 3; j++) c[j] += (d[i + j] / 255) ** 2.2 / 16; } catch { c = null; }
  avg.set(t, c); return c;
}
const colorOf = (m) => { const c = texColor(m.map) || [1, 1, 1], k = m.color; return k ? [c[0] * k.r, c[1] * k.g, c[2] * k.b] : c; };
const pack = (c) => 1 + ((Math.min(31, Math.round(c[0] * 31)) << 10) | (Math.min(31, Math.round(c[1] * 31)) << 5) | Math.min(31, Math.round(c[2] * 31)));

async function voxelize({ scene, skip, boxes, most = 5 }) { // most: ms of work at a time
  const grid = new Uint16Array(NG[0] * NG[1] * NG[2]); let slice = performance.now();
  const rest = async () => { if (performance.now() - slice > most) { await new Promise((r) => setTimeout(r, 4)); slice = performance.now(); } };
  const put = (x, y, z, c) => { x = Math.floor((x + 4) * RES); y = Math.floor(y * RES); z = Math.floor((z + 3.5) * RES); if (x >= 0 && y >= 0 && z >= 0 && x < NG[0] && y < NG[1] && z < NG[2]) grid[x + NG[0] * (y + NG[1] * z)] = c; };
  const list = [], walk = (o) => { if (!o.visible || o.userData.noBake || skip?.(o)) return; if (o.isMesh && o.geometry?.attributes.position) { const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m && (m.isMeshStandardMaterial || m.name === 'rd-screen') && !(m.transparent && m.opacity < 0.6)) list.push([o, pack(m.isMeshStandardMaterial ? colorOf(m) : [0.02, 0.02, 0.02])]); } for (const c of o.children) walk(c); };
  walk(scene);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), M = new THREE.Matrix4();
  for (const [o, col] of list) {
    const p = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : p.count; o.updateWorldMatrix(true, false);
    for (let k = 0, K = o.isInstancedMesh ? o.count : 1; k < K; k++) {
      M.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(k, M); M.premultiply(o.matrixWorld); }
      for (let i = 0; i + 2 < n; i += 3) {
        a.fromBufferAttribute(p, ix ? ix.getX(i) : i).applyMatrix4(M); b.fromBufferAttribute(p, ix ? ix.getX(i + 1) : i + 1).applyMatrix4(M); c.fromBufferAttribute(p, ix ? ix.getX(i + 2) : i + 2).applyMatrix4(M);
        const e = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) * RES;
        if (e < 1) { put((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3, col); continue; }
        const s = Math.min(400, Math.ceil(e * 1.6));
        for (let u = 0; u <= s; u++) for (let v = 0; v <= s - u; v++) { const x = u / s, y = v / s, z = 1 - x - y; put(a.x * x + b.x * y + c.x * z, a.y * x + b.y * y + c.y * z, a.z * x + b.z * y + c.z * z, col); }
        if (e > 20) await rest();
      }
      if ((k & 15) === 15) await rest();
    }
    await rest();
  }
  for (const [bx, col] of boxes?.() || []) { const k = pack(col), h = 0.5 / RES; for (let x = bx.min.x; x < bx.max.x + h; x += h) for (let y = bx.min.y; y < bx.max.y; y += h) for (let z = bx.min.z; z < bx.max.z; z += h) put(x, y, z, k); await rest(); }
  return grid;
}

// ---------------------------------------------------------------- the baker
export function createBake({ renderer, scene, skip, boxes, room, windowAt }) {
  let worker = null, id = 0, busy = false, again = false, timer = null, ready = false; const stats = { ms: 0, vox: 0, count: 0 };
  const lamps = () => {
    const out = []; scene.updateMatrixWorld();
    scene.traverse((o) => { if (!o.isPointLight || o.userData.tvGlow || o.userData.off) return; const p = o.getWorldPosition(new THREE.Vector3()), k = (o.userData.full ?? o.intensity) * (o.userData.boost ?? 1); out.push({ x: p.x + 4, y: p.y, z: p.z + 3.5, r: o.color.r * k, g: o.color.g * k, b: o.color.b * k, dist: o.distance || 12, decay: o.decay, rad: o.userData.rad ?? 0.1, main: !!o.userData.main }); });
    return out;
  };
  async function bake() {
    if (busy) { again = true; return; } busy = true;
    try {
    const t = performance.now(), grid = await voxelize({ scene, skip, boxes, most: renderer.xr.isPresenting ? 2 : 5 }); stats.vox = Math.round(performance.now() - t);
    worker = worker || new Worker(new URL('./bakeworker.js', import.meta.url));
    const r = room(), w = windowAt?.();
    const out = await new Promise((res) => { worker.onmessage = (e) => res(e.data); worker.onerror = (e) => { console.warn('[light]', e.message); res(null); }; worker.postMessage({ id: ++id, grid, n: NG, res: RES, size: SIZE, probes: PROBES, atlas: ATLAS, lights: lamps(), window: w, ambient: [0.035, 0.032, 0.031], target: 2.5, albedo: { 0: colorOf(r.floor), 1: colorOf(r.ceiling), 2: colorOf(r.wall), wain: colorOf(r.wainscot || r.wall), wainH: r.wainscot ? r.wainH : 0 } }, [grid.buffer]); });
    if (out) { stats.ms = out.ms; stats.gain = +out.gain.toFixed(2); stats.count++; await fadeTo(out.steps); ready = true; if (!warm) await warmUp(); if (!pictured || !renderer.xr.isPresenting) faces = 0; } // (in the headset the first picture will do)
    } catch (e) { console.warn('[light]', e); }
    busy = false; if (again) { again = false; bake(); }
  }
  let cur = null;
  const tex3 = (d) => { const t = new THREE.Data3DTexture(d, ...PROBES); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t; };
  async function fadeTo(steps) { // (blended by the worker)
    if (!cur) {
      const [map, v0, v1] = steps[steps.length - 1], m = new THREE.DataTexture(map, ATLAS.w, ATLAS.h, THREE.RGBAFormat, THREE.HalfFloatType); m.minFilter = m.magFilter = THREE.LinearFilter; m.needsUpdate = true;
      cur = [m, tex3(v0), tex3(v1)]; U.rdMap.value = m; U.rdV0.value = cur[1]; U.rdV1.value = cur[2]; return;
    }
    for (const step of steps) { step.forEach((d, i) => { cur[i].image.data = d; cur[i].needsUpdate = true; }); await new Promise((r) => setTimeout(r, 60)); }
  }
  /** Something big moved: light the room again, once things have settled. */
  function soon(ms = 900) { clearTimeout(timer); timer = setTimeout(bake, ms); }

  // ---- a small picture of the room in all directions, for shiny things. One side per frame, after the light is done.
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const cube = new THREE.CubeCamera(0.1, 20, cubeRT); cube.position.set(0, 1.35, 0); let faces = 6, hide = null, warm = false, pictured = false;
  async function warmUp() { // the picture needs its own version of every shader: have them built in the background, not in the middle of a frame
    warm = true; const rt = renderer.getRenderTarget(); let p = null;
    try { renderer.setRenderTarget(cubeRT, 0); p = renderer.compileAsync(scene, cube.children[0]); } catch (e) { console.warn('[light]', e); } finally { renderer.setRenderTarget(rt); }
    await Promise.race([p, new Promise((r) => setTimeout(r, 4000))]); await new Promise((r) => setTimeout(r, 500));
  }
  function captureFace() {
    if (cube.coordinateSystem !== renderer.coordinateSystem) { cube.coordinateSystem = renderer.coordinateSystem; cube.updateCoordinateSystem(); }
    cube.updateMatrixWorld(true);
    const rt = renderer.getRenderTarget(), xr = renderer.xr.enabled, tm = renderer.toneMapping, g = U.rdGain.value, shown = U.rdCube.value, on = U.rdTVon.value.clone(), hidden = (hide?.() || []).filter((o) => o.visible);
    try {
    renderer.xr.enabled = false; renderer.toneMapping = THREE.NoToneMapping; U.rdCube.value = black.texture; U.rdGain.value = 1; U.rdTVon.value.set(0, 0); hidden.forEach((o) => { o.visible = false; });
    cubeRT.texture.generateMipmaps = faces === 5; renderer.setRenderTarget(cubeRT, faces); renderer.render(scene, cube.children[faces]);
    } finally {
    renderer.setRenderTarget(rt); renderer.xr.enabled = xr; renderer.toneMapping = tm; U.rdGain.value = g; U.rdTVon.value.copy(on); hidden.forEach((o) => { o.visible = true; });
    U.rdCube.value = shown; faces++;
    }
    if (faces >= 6) { U.rdCube.value = cubeRT.texture; pictured = true; }
  }

  // ---- the light of the TVs: the average colour of what's on them, mixed on the graphics chip
  const avgMat = new THREE.ShaderMaterial({
    uniforms: { raw: { value: 0 }, map: { value: null }, mode: { value: 0 }, time: { value: 0 }, k: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D map; uniform float mode, time, k, raw; float r(float x){ return fract(sin(x * 91.17) * 4375.85); }
      void main(){ vec3 c = vec3(0.0); if (mode < 0.5) c = vec3(0.0); else if (mode < 1.5) c = vec3(0.34, 0.37, 0.42) * (0.8 + 0.4 * r(floor(time * 24.0))); else if (mode < 2.5) { for (int y = 0; y < 5; y++) for (int x = 0; x < 5; x++) c += texture2D(map, (vec2(float(x), float(y)) + 0.5) / 5.0).rgb; c /= 25.0; if (raw > 0.5) c = pow(c, vec3(2.2)); c = c * 1.15 + 0.01; } else c = vec3(0.05, 0.12, 0.55); gl_FragColor = vec4(c, k); }`,
  });
  const avgScene = new THREE.Scene(), avgCam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), avgMat); quad.frustumCulled = false; avgScene.add(quad);
  const slots = [null, null], _p = new THREE.Vector3(), _q = new THREE.Vector3(); let last = 0, cleared = false;
  function updateTVs(tvs, eye, now) {
    if (now - last < 50) return; const dt = now - last; last = now;
    const lit = []; for (const tv of tvs) { const m = tv.m.screen.material.uniforms.mode.value; if (m < 0.5 && !(tv._glow > 0.02)) continue; tv._glow = m < 0.5 ? 0 : 1; tv.m.screen.getWorldPosition(_p); lit.push([tv, _p.distanceTo(eye) / Math.sqrt(tv.m.sw * tv.m.sh * tv.scale * tv.scale)]); }
    lit.sort((a, b) => a[1] - b[1]); const want = lit.slice(0, 2).map((x) => x[0]);
    for (let i = 0; i < 2; i++) if (slots[i] && !want.includes(slots[i])) slots[i] = null;
    for (const tv of want) if (!slots.includes(tv)) { const i = slots.indexOf(null); slots[i] = tv; tv._fresh = true; }
    if (!slots[0] && !slots[1]) { U.rdTVon.value.set(0, 0); return; }
    const rt = renderer.getRenderTarget(), xr = renderer.xr.enabled, ac = renderer.autoClear; renderer.xr.enabled = false; renderer.autoClear = false;
    try { for (let i = 0; i < 2; i++) {
      const tv = slots[i]; U.rdTVon.value.setComponent(i, tv ? 1 : 0); if (!tv) continue;
      const s = tv.m.screen, u = s.material.uniforms, area = tv.m.sw * tv.m.sh * tv.scale * tv.scale;
      s.getWorldPosition(U.rdTVp.value[i]); U.rdTVn.value[i].copy(_q.set(0, 0, 1).transformDirection(s.matrixWorld));
      avgMat.uniforms.map.value = u.map.value; avgMat.uniforms.raw.value = u.map.value?.isVideoTexture ? 1 : 0; /* (a video's colours arrive undecoded) */ avgMat.uniforms.mode.value = u.mode.value; avgMat.uniforms.time.value = now / 1000 + i; avgMat.uniforms.k.value = tv._fresh ? 1 : 1 - Math.exp(-dt / 90); tv._fresh = false;
      tvLight.viewport.set(i, 0, 1, 1); tvLight.scissor.set(i, 0, 1, 1); tvLight.scissorTest = true; renderer.setRenderTarget(tvLight); renderer.render(avgScene, avgCam);
      U.rdTVn.value[i].multiplyScalar(Math.min(2.6, 1.6 * Math.sqrt(area) + area) * (2.4 + 2.2 * (1 - Math.min(1, U.rdGain.value)))); // its size goes along in the length
    }
    } finally { renderer.setRenderTarget(rt); renderer.xr.enabled = xr; renderer.autoClear = ac; }
  }
  return { bake, soon, stats, updateTVs, tvLight, get ready() { return ready; }, get busy() { return busy; }, set gain(g) { U.rdGain.value = g; }, set hide(f) { hide = f; }, step() { if (ready && faces < 6) captureFace(); }, recapture() { faces = 0; } };
}
