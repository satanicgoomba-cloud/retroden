// Draws the shelved game library in a few batches instead of thousands of separate meshes.
// A shelved ("parked") cart keeps its real meshes, but they sit in a holder that isn't part of the scene, so they
// cost nothing per frame. Stand-ins (instanced parts + spine quads from a shared atlas) are drawn in their place.
// The moment something takes the cart's group (hand, console, floor), its stand-in disappears and the real one shows.
import * as THREE from 'three';

// ---------------------------------------------------------------- spine atlas: titles share big textures
const CELL_W = 400, CELL_H = 40, COLS = 5, ROWS = 51, PAGE_W = 2048, PAGE_H = 2048;
const pages = [];
/** Draws a spine title into the atlas. Returns a plane w×h (material shared by the whole page). */
export function spineMesh(w, h, draw) {
  let pg = pages[pages.length - 1];
  if (!pg || pg.n >= COLS * ROWS) {
    const c = document.createElement('canvas'); c.width = PAGE_W; c.height = PAGE_H;
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    pg = { ctx: c.getContext('2d'), tex: t, n: 0, mat: new THREE.MeshStandardMaterial({ map: t, roughness: 0.85, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.1 }) };
    pages.push(pg);
  }
  const i = pg.n++, x = (i % COLS) * (CELL_W + 8) + 4, y = Math.floor(i / COLS) * CELL_H;
  pg.ctx.save(); pg.ctx.translate(x, y); pg.ctx.beginPath(); pg.ctx.rect(0, 0, CELL_W, CELL_H); pg.ctx.clip(); draw(pg.ctx, CELL_W, CELL_H); pg.ctx.restore();
  pg.tex.needsUpdate = true;
  const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
  const u0 = (x + 1) / PAGE_W, u1 = (x + CELL_W - 1) / PAGE_W, v1 = 1 - (y + 1) / PAGE_H, v0 = 1 - (y + CELL_H - 1) / PAGE_H;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) ? u1 : u0, uv.getY(k) ? v1 : v0);
  const m = new THREE.Mesh(g, pg.mat); m.name = 'spine';
  return m;
}

// ---------------------------------------------------------------- the shelf
const NEAR = 1.0; // closer than this (to a bookcase) the stand-ins use the full models, further away plain boxes
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
function tinted(g) { // a plain box in the shape's own colour (its colours live in the shape: js/fuse.js)
  const b = unitBox.clone(), c = g.attributes.color, o = new Float32Array(72); for (let i = 0; i < 24; i++) { o[i * 3] = c.getX(0); o[i * 3 + 1] = c.getY(0); o[i * 3 + 2] = c.getZ(0); }
  b.setAttribute('color', new THREE.BufferAttribute(o, 3)); return b;
}

export function createShelf(scene) {
  const holder = new THREE.Group(); holder.name = 'shelf-holder'; // deliberately never added to the scene
  const parked = new Set();   // carts standing on a shelf
  let bays = [];              // one per bookcase: { box, hi: Group, lo: Group }
  const _m = new THREE.Matrix4(), _b = new THREE.Box3(), _v = new THREE.Vector3(), _hit = new THREE.Vector3();

  const keyOf = (mesh) => { // meshes with the same shape and material share a batch
    const g = mesh.geometry;
    return (g.userData.shapeKey || (g.parameters ? g.type + JSON.stringify(g.parameters) : g.uuid)) + '|' + matKey(mesh.material);
  };
  const matKey = (m) => m.userData.shareKey || m.uuid;

  /** Batches these carts. bayOf(cart) says which bookcase each one stands in. Call once, when the library is shelved. */
  function build(carts, bayOf) {
    const byBay = new Map();
    for (const c of carts) {
      c.group.updateMatrixWorld(true);
      const i = bayOf(c); if (!byBay.has(i)) byBay.set(i, []); byBay.get(i).push(c);
    }
    for (const list of byBay.values()) {
      const bay = { box: new THREE.Box3(), hi: new THREE.Group(), lo: new THREE.Group() };
      const groups = new Map(), spines = new Map();
      for (const c of list) {
        c.slots = []; c.bounds = new THREE.Box3().setFromObject(c.group); bay.box.union(c.bounds);
        c.group.traverse((o) => {
          if (!o.isMesh) return;
          const map = o.name === 'spine' ? spines : groups, k = o.name === 'spine' ? o.material.uuid : keyOf(o);
          if (!map.has(k)) map.set(k, []);
          map.get(k).push({ c, o });
        });
      }
      for (const list2 of groups.values()) {
        const { geometry: g, material } = list2[0].o;
        const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
        const hi = new THREE.InstancedMesh(g, material, list2.length);
        const heavy = tris > 24;
        const lo = heavy ? new THREE.InstancedMesh(material.vertexColors ? tinted(g) : unitBox, material, list2.length) : hi;
        if (!g.boundingBox) g.computeBoundingBox();
        const s = g.boundingBox.getSize(new THREE.Vector3()), ctr = g.boundingBox.getCenter(new THREE.Vector3());
        const fit = new THREE.Matrix4().makeTranslation(ctr.x, ctr.y, ctr.z).multiply(new THREE.Matrix4().makeScale(s.x || 1e-5, s.y || 1e-5, s.z || 1e-5));
        list2.forEach(({ c, o }, i) => {
          const m = o.matrixWorld.clone(); c.slots.push({ mesh: hi, i, m }); hi.setMatrixAt(i, m);
          if (heavy) { const l = _m.multiplyMatrices(m, fit).clone(); c.slots.push({ mesh: lo, i, m: l }); lo.setMatrixAt(i, l); }
        });
        if (heavy) { bay.hi.add(hi); bay.lo.add(lo); } else scene.add(hi);
        for (const x of heavy ? [hi, lo] : [hi]) { x.computeBoundingSphere(); x.name = 'shelf-batch'; x.matrixAutoUpdate = false; }
      }
      for (const list2 of spines.values()) { // one mesh of quads per atlas page
        const pos = new Float32Array(list2.length * 12), nor = new Float32Array(list2.length * 12), uv = new Float32Array(list2.length * 8), idx = [];
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        list2.forEach(({ c, o }, i) => {
          const p = o.geometry.attributes.position, n = _v.set(0, 0, 1).transformDirection(o.matrixWorld).clone(), quad = new Float32Array(12);
          for (let k = 0; k < 4; k++) { new THREE.Vector3().fromBufferAttribute(p, k).applyMatrix4(o.matrixWorld).toArray(quad, k * 3); n.toArray(nor, (i * 4 + k) * 3); }
          pos.set(quad, i * 12); uv.set(o.geometry.attributes.uv.array, i * 8);
          idx.push(...Array.from(o.geometry.index.array, (x) => x + i * 4));
          c.slots.push({ quad, at: i * 12, attr: g.attributes.position });
        });
        g.setIndex(idx); g.computeBoundingSphere();
        const m = new THREE.Mesh(g, list2[0].o.material); m.name = 'shelf-batch'; m.matrixAutoUpdate = false; scene.add(m);
      }
      bay.lo.visible = false; scene.add(bay.hi, bay.lo); bays.push(bay);
      for (const c of list) { holder.add(c.group); parked.add(c); }
    }
  }
  function show(c, on) {
    for (const s of c.slots) {
      if (s.quad) { if (on) s.attr.array.set(s.quad, s.at); else s.attr.array.fill(0, s.at, s.at + 12); s.attr.needsUpdate = true; }
      else { s.mesh.setMatrixAt(s.i, on ? s.m : ZERO); s.mesh.instanceMatrix.needsUpdate = true; }
    }
  }
  /** Back in its place on the shelf. False when this cart has no stand-in (it isn't part of the shelved library). */
  function park(c) {
    if (!c.slots) return false;
    holder.add(c.group); c.group.updateMatrixWorld(true);
    if (!parked.has(c)) { parked.add(c); show(c, true); }
    return true;
  }
  const isParked = (c) => c.group.parent === holder;
  /** Games that don't fit on the shelves wait here, out of the scene, until they're taken out of the menu. */
  const stash = (c) => holder.add(c.group);
  /** Every frame, before drawing: hide the stand-ins of carts that were taken, and pick near / far models. */
  function update(eye) {
    for (const c of parked) if (c.group.parent !== holder) { parked.delete(c); show(c, false); }
    for (const b of bays) { const near = b.box.distanceToPoint(eye) < NEAR; b.hi.visible = near; b.lo.visible = !near; }
  }
  /** The first shelved cart along a ray, as { cart, distance, point } (tests each cart's box: no mesh raycasts). */
  function raycast(ray, maxD = Infinity) {
    let best = null, bd = maxD;
    for (const b of bays) {
      if (!ray.intersectBox(b.box, _hit)) continue;
      for (const c of parked) {
        if (!b.box.containsPoint(c.group.position)) continue;
        if (!ray.intersectBox(c.bounds, _hit)) continue;
        const d = _hit.distanceTo(ray.origin);
        if (d < bd) { bd = d; best = { cart: c, distance: d, point: _hit.clone() }; }
      }
    }
    return best;
  }
  return { build, park, stash, isParked, update, raycast, holder, parked };
}
