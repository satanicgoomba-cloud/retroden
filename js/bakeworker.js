// Works out how the room's lamps light it: soft shadows, dark corners, light bouncing off walls and furniture.
// Runs in a worker. Input: the room as little blocks (6.25 cm) plus the lamps. Output: light maps for the floor,
// ceiling and walls, and a grid of light samples for everything standing in the room. See js/bake.js for the drawing side.
const PI = Math.PI;
let G, NX, NY, NZ, SX, SY, SZ, RES; // the grid: 0 = air, otherwise 1 + colour (5 bits each)
const half = (() => { const f = new Float32Array(1), u = new Uint32Array(f.buffer); return (v) => { f[0] = v; const x = u[0], e = (x >> 23) & 255; if (e < 103) return 0; if (e < 113) return ((x & 0x7fffff) | 0x800000) >> (126 - e); if (e > 142) return 0x7bff; return ((e - 112) << 10) | ((x >> 13) & 0x3ff); }; })();

// surfaces: 0 floor, 1 ceiling, 2 north (z = 0), 3 south, 4 west (x = 0), 5 east. (u, v) in blocks.
let SURF;
const N = [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]];
const pointOn = (s, u, v, out) => { // u, v in metres
  const e = 0.02;
  if (s === 0) { out[0] = u; out[1] = e; out[2] = v; } else if (s === 1) { out[0] = u; out[1] = SY - e; out[2] = v; }
  else if (s === 2) { out[0] = u; out[1] = v; out[2] = e; } else if (s === 3) { out[0] = u; out[1] = v; out[2] = SZ - e; }
  else if (s === 4) { out[0] = e; out[1] = v; out[2] = u; } else { out[0] = SX - e; out[1] = v; out[2] = u; }
};

/** Walks through the blocks. Returns the distance, and leaves what was hit in HIT (block index, or -1 - surface). */
const HIT = { i: 0, u: 0, v: 0, px: 0, py: 0, pz: 0 };
function trace(ox, oy, oz, dx, dy, dz, max) {
  let x = Math.min(NX - 1, Math.max(0, Math.floor(ox * RES))), y = Math.min(NY - 1, Math.max(0, Math.floor(oy * RES))), z = Math.min(NZ - 1, Math.max(0, Math.floor(oz * RES)));
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1, c = 1 / RES;
  const ix = dx ? 1 / Math.abs(dx) : 1e9, iy = dy ? 1 / Math.abs(dy) : 1e9, iz = dz ? 1 / Math.abs(dz) : 1e9;
  let tx = (dx > 0 ? (x + 1) * c - ox : ox - x * c) * ix, ty = (dy > 0 ? (y + 1) * c - oy : oy - y * c) * iy, tz = (dz > 0 ? (z + 1) * c - oz : oz - z * c) * iz;
  const ddx = c * ix, ddy = c * iy, ddz = c * iz;
  let t = 0, px = x, py = y, pz = z;
  for (;;) {
    px = x; py = y; pz = z;
    if (tx < ty && tx < tz) { t = tx; tx += ddx; x += sx; if (x < 0 || x >= NX) { HIT.i = x < 0 ? -5 : -6; break; } }
    else if (ty < tz) { t = ty; ty += ddy; y += sy; if (y < 0 || y >= NY) { HIT.i = y < 0 ? -1 : -2; break; } }
    else { t = tz; tz += ddz; z += sz; if (z < 0 || z >= NZ) { HIT.i = z < 0 ? -3 : -4; break; } }
    if (t >= max) { HIT.i = 0; return max; }
    const i = x + NX * (y + NY * z);
    if (G[i]) { HIT.i = i; HIT.px = px; HIT.py = py; HIT.pz = pz; return t; }
  }
  if (t >= max) { HIT.i = 0; return max; }
  HIT.px = px; HIT.py = py; HIT.pz = pz;
  return t;
}
const clear = (ox, oy, oz, dx, dy, dz, d) => trace(ox, oy, oz, dx, dy, dz, d) >= d - 1e-4;

const sphere = (n) => { const o = []; for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; o.push([Math.cos(a) * r, y, Math.sin(a) * r]); } return o; };
const cosine = (n, turn) => { const o = []; for (let i = 0; i < n; i++) { const r = Math.sqrt((i + 0.5) / n), a = i * 2.399963 + turn; o.push([Math.cos(a) * r, Math.sin(a) * r, Math.sqrt(1 - r * r)]); } return o; };

let L, shellAlb, win;
/** Light arriving at p straight from the lamps, for a surface facing n (n = null: added to the probe P instead). */
function direct(p, n, out, samples, P) {
  for (const l of L) {
    let dx = l.x - p[0], dy = l.y - p[1], dz = l.z - p[2]; const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2);
    if (d > l.dist) continue;
    const near = Math.max(d, n && n[1] < -0.5 ? 1.15 : 0.55); // a bulb has a size: no burnt-out spot right next to it
    const w = 1 - (d / l.dist) ** 4, at = Math.pow(near, -l.decay) * w * w;
    if (n && (dx * n[0] + dy * n[1] + dz * n[2]) / (d || 1) < -0.15) continue;
    let vis = 0, cos = 0; const S = samples || l.pts;
    for (const s of S) {
      const ax = l.x + s[0] * l.rad - p[0], ay = l.y + s[1] * l.rad - p[1], az = l.z + s[2] * l.rad - p[2], k = Math.sqrt(ax * ax + ay * ay + az * az) || 1e-3;
      const c = n ? (ax * n[0] + ay * n[1] + az * n[2]) / k : 1; if (c <= 0) continue;
      if (clear(p[0], p[1], p[2], ax / k, ay / k, az / k, Math.max(0.01, k - 0.12))) { vis++; cos += c; }
    }
    if (!vis) continue;
    const E = at * cos / S.length;
    if (P) addProbe(P, dx / d, dy / d, dz / d, l.r * E, l.g * E, l.b * E); else { out[0] += l.r * E; out[1] += l.g * E; out[2] += l.b * E; }
  }
}
function addProbe(P, x, y, z, r, g, b) { // brightness from one direction
  P[0] += r * 0.25; P[1] += g * 0.25; P[2] += b * 0.25; const lum = (r * 0.3 + g * 0.55 + b * 0.15) * 0.5; P[3] += x * lum; P[4] += y * lum; P[5] += z * lum;
}

let blockE, blockDone; // light on the blocks, worked out when a ray first lands there
const one = [[0, 0, 0]], bp = [0, 0, 0];
function blockLight(i, px, py, pz) {
  const j = i * 3;
  if (!blockDone[i]) {
    blockDone[i] = 1; const o = [0, 0, 0]; bp[0] = (px + 0.5) / RES; bp[1] = (py + 0.5) / RES; bp[2] = (pz + 0.5) / RES;
    direct(bp, null, o, one); blockE[j] = o[0] * 0.5; blockE[j + 1] = o[1] * 0.5; blockE[j + 2] = o[2] * 0.5; // (which way it faces isn't known: half)
  }
  return j;
}
let shellE; // per surface: light on it so far (Float32Array of w*h*3)
const RAD = [0, 0, 0];
/** What a ray sees: the brightness of whatever it hits. */
function look(ox, oy, oz, d, amb) {
  const t = trace(ox, oy, oz, d[0], d[1], d[2], 1e9);
  if (HIT.i >= 0) {
    const g = G[HIT.i] - 1, j = blockLight(HIT.i, HIT.px, HIT.py, HIT.pz);
    RAD[0] = ((g >> 10) & 31) / 31 / PI * (blockE[j] + amb[0]); RAD[1] = ((g >> 5) & 31) / 31 / PI * (blockE[j + 1] + amb[1]); RAD[2] = (g & 31) / 31 / PI * (blockE[j + 2] + amb[2]);
    return t;
  }
  const s = -1 - HIT.i, S = SURF[s], x = ox + d[0] * t, y = oy + d[1] * t, z = oz + d[2] * t;
  const u = s < 4 ? x : z, v = s < 2 ? z : y;
  if (win && s === win.s && u > win.u0 && u < win.u1 && v > win.v0 && v < win.v1) { RAD[0] = win.r; RAD[1] = win.g; RAD[2] = win.b; return t; }
  const j = (Math.min(S.w - 1, Math.max(0, Math.floor(u * RES))) + S.w * Math.min(S.h - 1, Math.max(0, Math.floor(v * RES)))) * 3, E = shellE[s];
  const a = s >= 2 && v < shellAlb.wainH ? shellAlb.wain : shellAlb[s < 2 ? s : 2];
  RAD[0] = a[0] / PI * E[j]; RAD[1] = a[1] / PI * E[j + 1]; RAD[2] = a[2] / PI * E[j + 2];
  return t;
}
function blur(a, w, h, times) {
  const b = new Float32Array(a.length);
  for (let k = 0; k < times; k++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) b[(x + w * y) * 3 + c] = (a[(Math.max(0, x - 1) + w * y) * 3 + c] + 2 * a[(x + w * y) * 3 + c] + a[(Math.min(w - 1, x + 1) + w * y) * 3 + c]) / 4;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) a[(x + w * y) * 3 + c] = (b[(x + w * Math.max(0, y - 1)) * 3 + c] + 2 * b[(x + w * y) * 3 + c] + b[(x + w * Math.min(h - 1, y + 1)) * 3 + c]) / 4;
  }
  return a;
}

let before = null, wide = null; // the last light, to blend from: the room fades to the new one instead of jumping
function floats() { if (wide) return wide; wide = new Float32Array(65536); for (let i = 0; i < 65536; i++) { const e = (i >> 10) & 31, f = i & 1023, v = e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * (f / 1024); wide[i] = i & 0x8000 ? -v : v; } return wide; }
function between(a, b, k) { const F = floats(), o = new Uint16Array(a.length); for (let i = 0; i < a.length; i++) { if (a[i] === b[i]) { o[i] = a[i]; continue; } const v = F[a[i]] + (F[b[i]] - F[a[i]]) * k; o[i] = v < 0 ? half(-v) | 0x8000 : half(v); } return o; }
onmessage = ({ data: m }) => {
  const t0 = performance.now();
  G = m.grid; [NX, NY, NZ] = m.n; RES = m.res; SX = NX / RES; SY = m.size[1]; SZ = NZ / RES; shellAlb = m.albedo; win = m.window;
  L = m.lights.map((l) => ({ ...l, pts: sphere(l.main ? 14 : 6) }));
  SURF = [[NX, NZ], [NX, NZ], [NX, NY], [NX, NY], [NZ, NY], [NZ, NY]].map(([w, h]) => ({ w, h }));
  blockE = new Float32Array(G.length * 3); blockDone = new Uint8Array(G.length);
  shellE = SURF.map(({ w, h }) => new Float32Array(w * h * 3));
  const p = [0, 0, 0], o = [0, 0, 0];
  SURF.forEach(({ w, h }, s) => { // straight from the lamps
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { pointOn(s, (u + 0.5) / RES, Math.min((v + 0.5) / RES, s < 2 ? 99 : SY - 0.02), p); o[0] = o[1] = o[2] = 0; direct(p, N[s], o); const j = (u + w * v) * 3; shellE[s][j] = o[0]; shellE[s][j + 1] = o[1]; shellE[s][j + 2] = o[2]; }
    blur(shellE[s], w, h, 1);
  });
  // light that bounced: twice for the walls, on a coarser grid
  const first = shellE.map((a) => a.slice()), amb = m.ambient; let mean = [0, 0, 0];
  for (let pass = 0; pass < 2; pass++) {
    const rays = cosine(pass ? 72 : 32, 0.7), Q = pass ? 2 : 4, next = [], tot = [0, 0, 0]; let cnt = 0;
    const bAmb = mean.map((x) => x * 0.8);
    SURF.forEach(({ w, h }, s) => {
      const qw = Math.ceil(w / Q), qh = Math.ceil(h / Q), q = new Float32Array(qw * qh * 3), n = N[s], a = Math.abs(n[1]) > 0.5 ? [1, 0, 0] : [0, 1, 0], b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], d = [0, 0, 0];
      for (let v = 0; v < qh; v++) for (let u = 0; u < qw; u++) {
        pointOn(s, Math.min((u + 0.5) * Q, w - 0.5) / RES, Math.min((v + 0.5) * Q / RES, s < 2 ? 99 : SY - 0.05), p); let r = 0, g = 0, bl = 0;
        for (const c of rays) {
          for (let k = 0; k < 3; k++) d[k] = a[k] * c[0] + b[k] * c[1] + n[k] * c[2];
          const t = look(p[0], p[1], p[2], d, bAmb), open = Math.min(1, t / 1.2); // the last bit of light that gets everywhere, less of it in tight corners
          r += RAD[0] + amb[0] * open; g += RAD[1] + amb[1] * open; bl += RAD[2] + amb[2] * open;
        }
        const j = (u + qw * v) * 3, k = PI / rays.length; q[j] = r * k; q[j + 1] = g * k; q[j + 2] = bl * k; tot[0] += q[j]; tot[1] += q[j + 1]; tot[2] += q[j + 2]; cnt++;
      }
      blur(q, qw, qh, 1);
      const E = first[s].slice();
      for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { // smooth between the coarse samples
        const fu = Math.max(0, Math.min(qw - 1, (u + 0.5) / Q - 0.5)), fv = Math.max(0, Math.min(qh - 1, (v + 0.5) / Q - 0.5)), u0 = Math.floor(fu), v0 = Math.floor(fv), u1 = Math.min(qw - 1, u0 + 1), v1 = Math.min(qh - 1, v0 + 1), a0 = fu - u0, a1 = fv - v0;
        for (let c = 0; c < 3; c++) E[(u + w * v) * 3 + c] += (q[(u0 + qw * v0) * 3 + c] * (1 - a0) + q[(u1 + qw * v0) * 3 + c] * a0) * (1 - a1) + (q[(u0 + qw * v1) * 3 + c] * (1 - a0) + q[(u1 + qw * v1) * 3 + c] * a0) * a1;
      }
      next.push(E);
    });
    shellE = next; mean = tot.map((x) => x / cnt);
  }
  // the samples in the air
  const [PX, PY, PZ] = m.probes, P = new Float32Array(PX * PY * PZ * 6), ok = new Uint8Array(PX * PY * PZ), rays = sphere(64), bAmb = mean.map((x) => x * 0.8), e = 0.05, few = sphere(5);
  for (let z = 0; z < PZ; z++) for (let y = 0; y < PY; y++) for (let x = 0; x < PX; x++) {
    p[0] = Math.min(SX - e, Math.max(e, x / (PX - 1) * SX)); p[1] = Math.min(SY - e, Math.max(e, y / (PY - 1) * SY)); p[2] = Math.min(SZ - e, Math.max(e, z / (PZ - 1) * SZ));
    const i = x + PX * (y + PY * z), gx = Math.min(NX - 1, Math.floor(p[0] * RES)), gy = Math.min(NY - 1, Math.floor(p[1] * RES)), gz = Math.min(NZ - 1, Math.floor(p[2] * RES));
    if (G[gx + NX * (gy + NY * gz)]) continue; // inside something
    ok[i] = 1; const q = P.subarray(i * 6, i * 6 + 6); direct(p, null, null, few, q);
    const k = 4 * PI / rays.length;
    for (const d of rays) { const t = look(p[0], p[1], p[2], d, bAmb), open = Math.min(1, t / 1.2); addProbe(q, d[0], d[1], d[2], (RAD[0] + amb[0] * open) * k, (RAD[1] + amb[1] * open) * k, (RAD[2] + amb[2] * open) * k); }
  }
  for (let round = 0; round < 6; round++) { // samples inside furniture take after their neighbours
    const add = []; let left = 0;
    for (let z = 0; z < PZ; z++) for (let y = 0; y < PY; y++) for (let x = 0; x < PX; x++) {
      const i = x + PX * (y + PY * z); if (ok[i]) continue; left++; const s = [0, 0, 0, 0, 0, 0]; let n = 0;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const X = x + a, Y = y + b, Z = z + c; if (X < 0 || Y < 0 || Z < 0 || X >= PX || Y >= PY || Z >= PZ) continue; const j = X + PX * (Y + PY * Z); if (!ok[j]) continue; const w = 1 / (a * a + b * b + c * c); n += w; for (let k = 0; k < 6; k++) s[k] += P[j * 6 + k] * w; }
      if (n) add.push([i, s.map((v) => v / n)]);
    }
    if (!left) break; for (const [i, s] of add) { P.set(s, i * 6); ok[i] = 1; }
  }
  // how bright: every room ends up about equally well lit, whatever its wallpaper
  let sum = 0, cnt = 0; for (const s of [0, 2, 3, 4, 5]) for (let j = 0; j < shellE[s].length; j += 3) { sum += shellE[s][j] * 0.3 + shellE[s][j + 1] * 0.55 + shellE[s][j + 2] * 0.15; cnt++; }
  const gain = Math.min(2.2, Math.max(0.6, (m.target || 3) / (sum / cnt)));
  for (const a of shellE) for (let j = 0; j < a.length; j++) a[j] *= gain; for (let j = 0; j < P.length; j++) P[j] *= gain;
  // pack: one picture with the six surfaces, two small volumes
  const { w: AW, h: AH, at } = m.atlas, map = new Uint16Array(AW * AH * 4), one1 = half(1);
  SURF.forEach(({ w, h }, s) => { for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { const j = (u + w * v) * 3, k = (at[s][0] + u + AW * (at[s][1] + v)) * 4; map[k] = half(shellE[s][j]); map[k + 1] = half(shellE[s][j + 1]); map[k + 2] = half(shellE[s][j + 2]); map[k + 3] = one1; } });
  const v0 = new Uint16Array(PX * PY * PZ * 4), v1 = new Uint16Array(PX * PY * PZ * 4); const neg = (v) => (v < 0 ? half(-v) | 0x8000 : half(v));
  for (let i = 0; i < PX * PY * PZ; i++) { const j = i * 6, lum = P[j] * 0.3 + P[j + 1] * 0.55 + P[j + 2] * 0.15 + 1e-4; for (let c = 0; c < 3; c++) { v0[i * 4 + c] = half(P[j + c]); v1[i * 4 + c] = neg(P[j + 3 + c] / lum); } v0[i * 4 + 3] = v1[i * 4 + 3] = one1; }
  const now = [map, v0, v1], steps = before ? [0.25, 0.5, 0.75].map((k) => now.map((b, i) => between(before[i], b, k))) : [];
  before = now.map((a) => a.slice()); steps.push(now);
  postMessage({ id: m.id, steps, mean, gain, ms: Math.round(performance.now() - t0) }, steps.flat().map((a) => a.buffer));
};
