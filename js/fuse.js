// A console or a TV is built from dozens of little boxes, and a headset pays for every one of them, twice, on every frame.
// fuse() joins the parts that never move by themselves: plain colours go into the shape itself, parts with a picture are
// joined per picture. Anything with a name (screen, power, led, slot, lid, …), see-through or glowing stays separate.
import * as THREE from 'three';

const shared = new Map();
function paint(rough, metal, side) {
  const k = `${rough}|${metal}|${side}`;
  if (!shared.has(k)) shared.set(k, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal, side }));
  return shared.get(k);
}
const plain = (m) => m && !Array.isArray(m) && m.type === 'MeshStandardMaterial' && !m.transparent && !m.vertexColors && !m.emissiveMap && !m.aoMap && !m.map?.channel && m.emissive.getHex() === 0 && !m.normalMap && !m.roughnessMap && !m.metalnessMap;

/** keep: which names mark a part that stays separate (default: any name). */
export function fuse(root, keep = null) {
  const buckets = new Map(), gone = [], apart = [], M = new THREE.Matrix4();
  const walk = (o, m) => {
    for (const c of o.children) {
      c.updateMatrix(); const w = new THREE.Matrix4().multiplyMatrices(m, c.matrix);
      if ((keep ? keep.test(c.name) : c.name) || c.isInstancedMesh || c.isSkinnedMesh || c.isLight || !c.visible) { apart.push([c, w, o]); if (c.children.length && !c.isSkinnedMesh) fuse(c, keep); continue; }
      if (c.isMesh) {
        if (!plain(c.material)) { apart.push([c, w, o]); continue; }
        const mat = c.material.map ? c.material : paint(Math.round(c.material.roughness * 4) / 4, Math.round(c.material.metalness * 2) / 2, c.material.side) // coarse steps: fewer draws, no visible change on plastic;
        if (!buckets.has(mat)) buckets.set(mat, []); buckets.get(mat).push([c, w]); gone.push(c);
      }
      walk(c, w);
    }
  };
  walk(root, new THREE.Matrix4());
  if (gone.length < 2) return root;
  // parts that stay separate but hung under one that goes: up to the root, in the same place
  for (const [c, w, parent] of apart) if (parent !== root) { let p = parent, under = false; while (p && p !== root) { if (gone.includes(p)) under = true; p = p.parent; } if (under) { root.add(c); w.decompose(c.position, c.quaternion, c.scale); } }
  for (const c of gone) c.removeFromParent();
  const V = new THREE.Vector3(), N = new THREE.Matrix3();
  for (const [mat, list] of buckets) {
    let nv = 0, ni = 0; for (const [c] of list) { const g = c.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), extra = mat.map ? new Float32Array(nv * 2) : new Float32Array(nv * 3), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni); let v = 0, i = 0;
    for (const [c, w] of list) {
      const g = c.geometry, p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, k = c.material.color, flip = w.determinant() < 0; N.getNormalMatrix(w);
      for (let j = 0; j < p.count; j++) {
        V.fromBufferAttribute(p, j).applyMatrix4(w).toArray(pos, (v + j) * 3); V.fromBufferAttribute(n, j).applyMatrix3(N).normalize().toArray(nor, (v + j) * 3);
        if (mat.map) { extra[(v + j) * 2] = u.getX(j); extra[(v + j) * 2 + 1] = u.getY(j); } else { extra[(v + j) * 3] = k.r; extra[(v + j) * 3 + 1] = k.g; extra[(v + j) * 3 + 2] = k.b; }
      }
      const cnt = g.index ? g.index.count : p.count; for (let j = 0; j < cnt; j++) { const q = flip ? j - (j % 3) + [0, 2, 1][j % 3] : j; idx[i++] = v + (g.index ? g.index.getX(q) : q); }
      v += p.count;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute(mat.map ? 'uv' : 'color', new THREE.BufferAttribute(extra, mat.map ? 2 : 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    root.add(new THREE.Mesh(g, mat));
  }
  return root;
}
