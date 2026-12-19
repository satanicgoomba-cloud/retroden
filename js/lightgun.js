// Light gun games: which ones they are and which gun they expect, the gun itself, and the built-in light gun room.
import * as THREE from 'three';
import * as M from './models.js';

// `gun` is the gun emu.html plugs in (and the port it goes to); `pad`: also a controller game, so it only gets the gun
// when you ask for it (the light gun filter or the light gun room): on this system the gun takes the controller's place.
const CORE = { sms: 'genesis_plus_gx', genesis: 'genesis_plus_gx', snes: 'snes9x', nes: 'fceumm' };
const GAMES = {
  sms: ['phaser', /^(assault city|gangster town|laser ghost|marksman shooting|missile defense|operation wolf|rambo iii|rescue mission|safari hunt|shooting gallery|space gun|trap shooting|wanted)\b/, /^(hang on safari hunt|hang on and safari hunt)\b/],
  nes: ['zapper', /^(adventures of bayou billy|baby boomer|barker bill|chiller|day dreamin davey|duck hunt|freedom force|gotcha|gumshoe|hogan s alley|laser invasion|lone ranger|mechanized attack|operation wolf|shooting range|super mario bros duck hunt|super mario bros world class|to the earth|track field ii|wild gunman)\b/],
  snes: ['scope', /^(battle ?clash|bazooka blitzkrieg|hunt for red october|lamborghini american challenge|metal combat|operation thunderbolt|super scope|t2 the arcade game|tin star|x zone|yoshi s safari)\b/],
  genesis: ['menacer', /^(body count|menacer|t2 the arcade game)\b/],
  wii: ['', /^(house of the dead|ghost squad|link s crossbow|resident evil the (umbrella|darkside)|dead space extraction|gunblade|big buck|wild west guns|target terror|attack of the movies|nerf n strike)\b/],
};
const plain = (name) => name.toLowerCase().replace(/\s*[([].*$/, '').replace(/^the /, '').replace(/, the$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** null, or { gun, core, pad }: gun '' means it's a light gun game that only runs in the Mac's own emulator. */
export function gunFor(system, name) {
  const g = GAMES[system]; if (!g || /\(joypad\)|\bbios\b/i.test(name)) return null;
  const n = plain(name), pad = !!g[2]?.test(n);
  return pad || g[1].test(n) ? { gun: g[0], core: CORE[system], pad } : null;
}

// ---------------------------------------------------------------- the gun (an original design)
// The group's origin is in the palm, the barrel points along -Z.
export const GUN_SIGHT = 0.047; // how high above the palm it shoots from
export function makeLightGun(color = 0xff6a1a) {
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const shell = M.mat(color, { roughness: 0.42 }), grey = M.mat(0x3a3d44, { roughness: 0.5 }), dark = M.mat(0x121316, { roughness: 0.35 });
  M.rbox(0.03, 0.036, 0.2, 0.007, shell, 0, 0.04, -0.075, body);
  M.rbox(0.024, 0.02, 0.09, 0.005, grey, 0, 0.018, -0.1, body);
  const tip = M.cyl(0.0125, 0.0145, 0.03, grey, 0, 0.042, -0.187, body, 20); tip.rotation.x = Math.PI / 2;
  const lens = M.cyl(0.008, 0.008, 0.002, M.mat(0x10202a, { roughness: 0.05, emissive: 0x2070a0, emissiveIntensity: 0.5 }), 0, 0.042, -0.203, body, 20); lens.rotation.x = Math.PI / 2;
  const grip = M.rbox(0.026, 0.1, 0.04, 0.009, grey, 0, -0.018, 0.012, body); grip.rotation.x = 0.28;
  for (let i = 0; i < 5; i++) M.box(0.0275, 0.002, 0.026, dark, 0, -0.002 - i * 0.012, 0.004 + i * 0.0035, body).rotation.x = 0.28;
  const trigger = M.rbox(0.008, 0.022, 0.007, 0.003, dark, 0, 0.004, -0.024, body); trigger.name = 'trigger';
  M.box(0.006, 0.003, 0.045, grey, 0, -0.012, -0.033, body); M.box(0.006, 0.022, 0.003, grey, 0, -0.001, -0.055, body);
  M.box(0.004, 0.008, 0.006, dark, 0, 0.061, -0.165, body); // sights
  for (const s of [-1, 1]) { M.box(0.004, 0.008, 0.006, dark, s * 0.006, 0.061, 0.018, body); M.box(0.001, 0.012, 0.07, dark, s * 0.0155, 0.042, -0.07, body); }
  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group, body, trigger, name: 'Light gun' };
}
/** In the hand it points forward; put down, it lies on its side. */
export function poseGun(m, inHand) {
  m.body.rotation.set(0, 0, inHand ? 0 : Math.PI / 2); m.body.position.set(0, inHand ? 0 : 0.0165, 0);
}

// ---------------------------------------------------------------- the light gun room
const tex = (w, h, draw, key) => M.canvasTex(w, h, draw, 'range-' + key);
function bullseye(c, x, y, r, a, b) { for (let i = 5; i > 0; i--) { c.fillStyle = i % 2 ? a : b; c.beginPath(); c.arc(x, y, r * i / 5, 0, 7); c.fill(); } }
export const RANGE_ID = 'builtin:lightgun';
export function rangeStyle() {
  const wall = tex(512, 512, (c, w, h) => {
    c.fillStyle = '#131a33'; c.fillRect(0, 0, w, h); c.globalAlpha = 0.16;
    for (const [x, y] of [[128, 128], [384, 384]]) bullseye(c, x, y, 84, '#e84a3a', '#f3e6c8');
    c.globalAlpha = 0.5; c.fillStyle = '#ffb000'; for (const [x, y] of [[384, 128], [128, 384]]) for (let i = 0; i < 4; i++) { c.save(); c.translate(x, y); c.rotate(i * Math.PI / 4); c.fillRect(-20, -1.5, 40, 3); c.restore(); }
    c.globalAlpha = 1;
  }, 'wall');
  const wood = tex(512, 256, (c, w, h) => {
    for (let i = 0; i < 8; i++) { c.fillStyle = ['#6e2018', '#7a261c', '#641a14', '#722219'][i % 4]; c.fillRect(i * 64, 0, 64, h); c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(i * 64, 0, 3, h); c.fillStyle = 'rgba(255,255,255,.04)'; for (let k = 0; k < 5; k++) c.fillRect(i * 64 + 9 + k * 11, 0, 2, h); }
    c.fillStyle = '#e8c070'; c.fillRect(0, 0, w, 10);
  }, 'planks');
  const floor = tex(512, 512, (c, w, h) => {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { c.fillStyle = (x + y) % 2 ? '#24262e' : '#a9a294'; c.fillRect(x * 128, y * 128, 128, 128); c.fillStyle = 'rgba(0,0,0,.06)'; for (let i = 0; i < 14; i++) c.fillRect(x * 128 + (i * 53) % 120, y * 128 + (i * 37) % 120, 18, 2); }
  }, 'tiles');
  return {
    id: RANGE_ID, name: 'Light gun gallery', layout: 'lightgun', hide: ['couch', 'rug', 'posters'], decor: [], posters: [],
    wall: { map: wall, repeat: [5, 1.75], roughness: 0.9 }, wainscot: { map: wood, repeat: [4, 1], height: 0.95, roughness: 0.6 },
    floor: { map: floor, repeat: [4, 3.5], roughness: 0.45 }, ceiling: '#1b1d29', baseboard: '#14100e', rug: false, light: { color: '#ffd9b0', intensity: 0.95 },
  };
}
/** Sign, targets, cans and bulbs. `stand` gets what things can be put on. */
export function buildRange(scene, stand) {
  const plane = (w, h, map, x, y, z, ry, glow = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.7, ...(glow ? { emissive: 0xffffff, emissiveMap: map, emissiveIntensity: glow } : {}) })); m.position.set(x, y, z); m.rotation.y = ry; scene.add(m); return m; };
  plane(3.5, 0.62, tex(1400, 248, (c, w, h) => {
    c.clearRect(0, 0, w, h); c.fillStyle = '#5c130d'; c.beginPath(); c.roundRect(6, 6, w - 12, h - 12, 46); c.fill(); c.strokeStyle = '#ffb000'; c.lineWidth = 8; c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '900 128px "Arial Black", Impact, sans-serif'; c.fillStyle = '#fff1c9'; c.shadowColor = '#ffb000'; c.shadowBlur = 26; c.fillText('LIGHT GUNS', w / 2, h / 2 + 6); c.shadowBlur = 0;
    for (const x of [118, w - 118]) bullseye(c, x, h / 2, 66, '#e84a3a', '#fff1c9');
  }, 'sign'), 0, 2.36, -3.47, 0, 0.85);
  // bulbs round the sign (one mesh)
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.018, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff0c0, emissive: 0xffc860, emissiveIntensity: 1.6 }), 44), mx = new THREE.Matrix4();
  for (let i = 0; i < 22; i++) for (const s of [0, 1]) bulbs.setMatrixAt(i * 2 + s, mx.makeTranslation(-1.73 + i * 3.46 / 21, s ? 2.685 : 2.035, -3.45));
  scene.add(bulbs);
  const target = tex(512, 512, (c, w) => { c.clearRect(0, 0, w, w); bullseye(c, 256, 256, 250, '#d93a2b', '#f6ecd2'); c.fillStyle = '#111'; for (const [x, y] of [[238, 270], [300, 214], [190, 226], [268, 330], [356, 290]]) { c.beginPath(); c.arc(x, y, 8, 0, 7); c.fill(); } }, 'target');
  for (const [y, z, s] of [[1.75, -1.9, 0.9], [1.95, -0.75, 0.6], [1.6, 0.25, 0.75]]) plane(s, s, target, 3.985, y, z, -Math.PI / 2);
  // tin cans on a shelf under the targets
  const shelfG = new THREE.Group(); shelfG.position.set(3.72, 0, -0.85); shelfG.rotation.y = -Math.PI / 2; scene.add(shelfG);
  const top = M.makeLowStand(1.9, 0.85, 0.42); shelfG.add(top); shelfG.updateMatrixWorld(true); stand(shelfG);
  const can = tex(256, 128, (c, w, h) => { c.fillStyle = '#c9ccd2'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8321f'; c.fillRect(0, 22, w, 84); c.fillStyle = '#fff1c9'; c.font = '900 46px "Arial Black", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('BEANS', 64, 66); c.fillText('BEANS', 192, 66); }, 'can');
  const cans = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.036, 0.036, 0.1, 18), new THREE.MeshStandardMaterial({ map: can, roughness: 0.4, metalness: 0.25 }), 20); let n = 0;
  for (const x of [-0.5, 0.5]) for (let row = 0; row < 4; row++) for (let i = 0; i < 4 - row; i++) cans.setMatrixAt(n++, mx.makeRotationY(i + row).setPosition(x + (i - (3 - row) / 2) * 0.08, 0.9 + row * 0.1, 0));
  cans.castShadow = true; shelfG.add(cans);
  const glow = new THREE.PointLight(0xffc070, 2.2, 4.5, 1.6); glow.position.set(0, 2.3, -2.9); glow.castShadow = false; scene.add(glow);
}
