// RetroDen VR mode (WebXR, Meta Quest Touch controllers), EmuVR-style:
//  - left stick: smooth locomotion (head or left-hand direction), right stick: snap/smooth turn,
//    right stick up/down: teleport arc (or, holding a TV: make it bigger/smaller), right stick click: seated mode (+0.5 m)
//  - GRIP grabs (near: the hand touching an item; far: the hand's ray pulls it into the hand),
//    releasing drops it straight down onto whatever is below; carts/discs released at a console's
//    slot are inserted, the AV plug released at a TV is plugged in, records go onto the turntable
//  - TRIGGER presses things (power, reset, lid, TV, turntable button/arm, the VR menu)
//  - A / X: the desktop E action, B / Y: put back on shelf / TV channel, Y hold or left-stick click: VR menu
//  - holding a running console's controller (or a handheld) turns the Touch controllers into that game pad
// Locomotion moves an offset reference space, so `camera.position` stays the head's world position.
import * as THREE from 'three';
import { GUN_SIGHT } from './lightgun.js';
import { QUEST, QUEST_N64, controlsFor } from './controls.js';

const UP = new THREE.Vector3(0, 1, 0);
const BTN = { trigger: 0, grip: 1, stick: 3, a: 4, b: 5 }; // xr-standard mapping (Touch: A/X = 4, B/Y = 5)
const PAD = { B: 0, Y: 1, SELECT: 2, START: 3, UP: 4, DOWN: 5, LEFT: 6, RIGHT: 7, A: 8, X: 9, L: 10, R: 11 };
const NEAR_GRAB = 0.07, TOUCH = 0.03, SLOT_RELEASE = 0.12, SLOT_PUSH = 0.05, MOVE_SPEED = 2.0, SMOOTH_TURN = 2.2;
const SCALE_SPEED = 0.9; // resizing a held TV: full stick doubles it in about 0.8 s
const SEAT_LIFT = 0.5;
const GRAB_WORDS = /^(Pick up|Eject|Unplug|Take record off|Move )/;

function pulse(src, s = 0.3, ms = 20) { try { src?.gamepad?.hapticActuators?.[0]?.pulse?.(s, ms); } catch { /* no haptics */ } }
const visibleChain = (o) => { while (o) { if (!o.visible) return false; o = o.parent; } return true; };
const yawOfQuat = (q) => new THREE.Euler().setFromQuaternion(q, 'YXZ').y;

/**
 * setupXR({ renderer, scene, camera, settings, saveSettings, api, menuData })
 * api: room(), surfaces, items, tvs, turntable(), pick(origin, dir), actionsFor(t), actionsFree(t), getHeld(), getSit(),
 *      hold(item), placeAt(item, pos, rotY), returnOrDrop(item), ejectCart(con), takeFromTurntable(), loadLabel(cart),
 *      plugIn(con, tv, input), playingWith(), clearSit(), poseHeldDesktop(item), cycleChannel(tv, dir), nextEpisode(tv, dir),
 *      keys, isBlowing(), helperOk(), onSessionStart(), onSessionEnd(), toast(msg, err), setToastHook(fn), systemLabel(sys)
 */
export function setupXR({ renderer, scene, camera, settings, saveSettings, api, menuData }) {
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  for (const [k, v] of Object.entries({ vrTurn: 'snap', vrSnapDeg: 30, vrMoveDir: 'head', vrSeated: false })) if (settings[k] === undefined) settings[k] = v;

  let session = null, on = false, baseRef = null, refType = 'local-floor', xrFrames = 0, placed = false;
  let menu = null, menuLoading = null, modelFactory = null;
  let desktopPose = null; // where the desktop camera was when VR started
  const rig = { yaw: 0, pos: new THREE.Vector3() }; // world = R(yaw) * base + pos
  let headBase = new THREE.Vector3(); // head in base space this frame

  // ---------------------------------------------------------------- reference-space rig
  const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _p = new THREE.Vector3();
  let seatLift = null; // sitting on furniture: how far the floor moves so your eyes are at seat height
  const floorY = () => seatLift !== null ? seatLift : (refType === 'local' ? 1.62 : 0) + (settings.vrSeated ? SEAT_LIFT : 0);
  function applyRig() {
    if (!baseRef) return;
    rig.pos.y = floorY();
    _q.setFromAxisAngle(UP, rig.yaw); _qi.copy(_q).invert();
    _p.copy(rig.pos).applyQuaternion(_qi).negate();
    const xf = new XRRigidTransform({ x: _p.x, y: _p.y, z: _p.z, w: 1 }, { x: _qi.x, y: _qi.y, z: _qi.z, w: _qi.w });
    renderer.xr.setReferenceSpace(baseRef.getOffsetReferenceSpace(xf));
  }
  const headWorld = (out = new THREE.Vector3()) => out.copy(headBase).applyAxisAngle(UP, rig.yaw).add(rig.pos);
  function roomClamp(p, margin = 0.25) {
    const r = api.room(); if (!r) return p;
    const W = r.W / 2 - margin, D = r.D / 2 - margin;
    p.x = Math.max(-W, Math.min(W, p.x)); p.z = Math.max(-D, Math.min(D, p.z));
    return p;
  }
  function moveHead(dx, dz) { // world delta, clamped so the head stays inside the room
    const h = headWorld(), to = roomClamp(new THREE.Vector3(h.x + dx, 0, h.z + dz));
    rig.pos.x += to.x - h.x; rig.pos.z += to.z - h.z; applyRig();
  }
  function placeHead(x, z, yaw) { // put the head at x,z (world), optionally facing yaw
    if (yaw != null) {
      const localYaw = yawOfQuat(camera.quaternion) - rig.yaw;
      rig.yaw = yaw - localYaw;
    }
    const hb = headBase.clone().applyAxisAngle(UP, rig.yaw);
    const to = roomClamp(new THREE.Vector3(x, 0, z), 0.15);
    rig.pos.x = to.x - hb.x; rig.pos.z = to.z - hb.z;
    applyRig();
  }
  function turn(a) { // rotate the player about the head
    const h = headWorld();
    rig.yaw += a;
    const hb = headBase.clone().applyAxisAngle(UP, rig.yaw);
    rig.pos.x = h.x - hb.x; rig.pos.z = h.z - hb.z;
    applyRig();
  }

  // ---------------------------------------------------------------- hands
  const lineGeo = () => new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  const hands = [0, 1].map((index) => {
    const ctrl = renderer.xr.getController(index), grip = renderer.xr.getControllerGrip(index);
    scene.add(ctrl); scene.add(grip); for (const o of [ctrl, grip]) o.userData.noBake = o.userData.noMirror = true;
    const laser = new THREE.Line(lineGeo(), new THREE.LineBasicMaterial({ color: 0x37c6ff, transparent: true, opacity: 0.8, depthTest: false }));
    laser.renderOrder = 7; laser.visible = false; laser.frustumCulled = false; scene.add(laser);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
    dot.renderOrder = 8; dot.visible = false; scene.add(dot);
    const h = { index, ctrl, grip, laser, dot, src: null, hand: '', btn: {}, prev: {}, evt: {}, axes: [0, 0], holding: null, follow: null, armed: false, grabPos: new THREE.Vector3(), near: null, touch: null, ray: null, target: null, hoverKey: null, yDown: 0, model: null };
    ctrl.addEventListener('connected', (e) => { h.src = e.data; h.hand = e.data.handedness || ''; if (modelFactory && !h.model && e.data.gamepad) addModel(h); });
    ctrl.addEventListener('disconnected', () => { h.src = null; h.btn = {}; h.prev = {}; h.evt = {}; h.axes = [0, 0]; }); // a held item is let go in update()
    // sources without a usable gamepad (hands) only report pinch / squeeze as events
    for (const [ev, k, v] of [['selectstart', 'trigger', true], ['selectend', 'trigger', false], ['squeezestart', 'grip', true], ['squeezeend', 'grip', false]]) ctrl.addEventListener(ev, () => { h.evt[k] = v; });
    return h;
  });
  const handBy = (side) => hands.find((h) => h.hand === side && h.src) || null;
  let activeHand = null, pending = null;
  function addModel(h, late) {
    try {
      h.model = modelFactory.createControllerModel(h.grip); h.grip.add(h.model);
      if (late && h.src) h.grip.dispatchEvent({ type: 'connected', data: h.src }); // the model listens for 'connected', which already fired
    } catch { /* offline */ }
  }

  // ---------------------------------------------------------------- per-hand geometry
  const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4(), _box = new THREE.Box3(), _wp = new THREE.Vector3();
  function rayOf(h) {
    const o = new THREE.Vector3().setFromMatrixPosition(h.ctrl.matrixWorld);
    _m.extractRotation(h.ctrl.matrixWorld);
    const d = new THREE.Vector3(0, 0, -1).applyMatrix4(_m).normalize();
    return { origin: o, direction: d };
  }
  const gripPos = (h, out = new THREE.Vector3()) => out.setFromMatrixPosition(h.grip.matrixWorld);
  function tipPos(h) { const r = rayOf(h); return r.origin.addScaledVector(r.direction, 0.05); }
  const isBig = (it) => it.kind === 'tv' || it.kind === 'turntable' || (it.kind === 'console' && it.m.kind !== 'handheld');
  const isUnder = (o, anc) => { while (o) { if (o === anc) return true; o = o.parent; } return false; };
  const insideHeld = (it) => { let o = it.group.parent; while (o) { const u = o.userData?.item; if (u && u.held) return true; o = o.parent; } return false; };
  function meshDist(mesh, p) {
    const g = mesh.geometry; if (!g || !g.attributes?.position) return Infinity;
    if (!g.boundingBox) g.computeBoundingBox();
    _box.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld);
    return _box.distanceToPoint(p);
  }
  // The item (and mesh) closest to point p, within maxD of its mesh bounds. Small things win over the big thing they sit in.
  function nearest(p, maxD) {
    let best = null, bestScore = Infinity;
    for (const it of api.items) {
      if (it.held || !it.group.parent || !it.group.visible) continue;
      const big = isBig(it);
      if (api.isParked(it)) _wp.copy(it.group.position); // on the shelf: already in world space, no matrix work for hundreds of games
      else it.group.getWorldPosition(_wp);
      if (_wp.distanceToSquared(p) > (big ? 4 : 0.16)) continue;
      if (!visibleChain(it.group) || insideHeld(it)) continue;
      const disc = it.kind === 'console' ? it.cart?.discMesh : null;
      it.group.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        const owner = o.userData.item;
        if (owner && owner !== it) return; // a cart sitting in this console etc. is its own item
        const d = meshDist(o, p);
        if (d > maxD) return;
        const inDisc = disc && isUnder(o, disc); // a disc in a tray is its cart: gripping it ejects the disc
        const score = d + (big && !inDisc ? 0.03 : 0);
        if (score < bestScore) { bestScore = score; best = { item: inDisc ? it.cart : it, mesh: o, d }; }
      });
    }
    return best;
  }

  // ---------------------------------------------------------------- grab / hold / release
  function worldOf(it) {
    if (it.kind === 'cart' && it.inConsole && !it.group.visible) return it.inConsole.m.slot.matrixWorld.clone(); // disc in a tray
    it.group.updateMatrixWorld(true);
    return it.group.matrixWorld.clone();
  }
  function grab(h, it, near) {
    activeHand = h;
    pending = { hand: h, near, world: near ? worldOf(it) : null };
    try {
      if (it.kind === 'cart' && it.inConsole) api.ejectCart(it.inConsole);
      else if (it.kind === 'record' && it.onTurntable) api.takeFromTurntable();
      else { if (it.kind === 'cart' && !it.labelState) api.loadLabel(it); api.hold(it); }
    } finally { pending = null; }
    pulse(h.src, 0.5, 30);
  }
  // Called by main.js hold(): parent the item to the hand instead of the camera. Returns false outside VR.
  function attach(item) {
    if (!on) return false;
    const h = pending?.hand || activeHand || handBy('right') || hands.find((x) => x.src) || hands[0];
    for (const x of hands) if (x.holding === item) { x.holding = null; x.follow = null; }
    const g = item.group;
    if (pending?.world) { scene.add(g); pending.world.decompose(g.position, g.quaternion, g.scale); g.updateMatrixWorld(true); }
    h.holding = item; h.armed = false; h.playGrip = false;
    h.grip.updateMatrixWorld(true);
    const gp = gripPos(h), gy = yawOfQuat(h.grip.getWorldQuaternion(new THREE.Quaternion()));
    if (isBig(item)) { // big things stay upright and follow the hand
      scene.attach(g);
      if (pending?.near) {
        const off = g.getWorldPosition(new THREE.Vector3()).sub(gp).applyAxisAngle(UP, -gy);
        h.follow = { off, yaw: yawOfQuat(g.quaternion) - gy, near: true };
      } else {
        const s = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
        const cab = item.kind === 'console' && item.m.kind === 'cabinet';
        const dist = cab ? 1.3 : item.kind === 'tv' ? Math.max(0.7, s.z + 0.45) : item.kind === 'turntable' ? 0.55 : 0.32;
        h.follow = { off: new THREE.Vector3(0, -s.y * (cab ? 0.65 : 0.5), -dist), yaw: 0 };
      }
      updateFollow(h);
    } else {
      h.follow = null;
      if (pending?.near && item.kind !== 'remote') h.grip.attach(g);
      else {
        h.grip.add(g);
        const k = item.kind, hh = k === 'console';
        g.position.set(0, k === 'record' ? 0.0 : hh ? 0.03 : k === 'pad' ? -0.01 : -0.02, k === 'record' ? -0.17 : k === 'sleeve' ? -0.14 : hh ? -0.09 : k === 'plug' ? -0.03 : -0.05);
        g.rotation.set(k === 'record' ? Math.PI / 2 : k === 'sleeve' ? 0.2 : hh ? -0.35 : 0, 0, 0);
        if (k === 'remote') { h.ctrl.updateMatrixWorld(true); g.quaternion.copy(h.grip.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(h.ctrl.getWorldQuaternion(_q)); g.position.set(0, 0, -0.03); } // points where the hand points
      }
    }
    h.grabPos.copy(centerOf(item));
    return true;
  }
  function updateFollow(h) {
    if (!h.follow || !h.holding) return;
    const gp = gripPos(h), gy = yawOfQuat(h.grip.getWorldQuaternion(_q));
    const g = h.holding.group;
    g.position.copy(h.follow.off).applyAxisAngle(UP, gy).add(gp);
    g.rotation.set(0, gy + h.follow.yaw, 0);
    if (h.holding.kind === 'tv' && g.position.y < 0) g.position.y = 0; // a big one rests on the floor instead of sinking into it
  }
  function scaleHeld(h, y, dt) { // right stick up/down while holding a TV
    const tv = h.holding, was = tv.scale, now = api.setTVScale(tv, was * Math.exp(y * SCALE_SPEED * dt));
    if (now === was) { if (!scaleStop) { scaleStop = true; pulse(h.src, 0.7, 50); } return; } // as big (or small) as it goes
    scaleStop = false;
    if (h.follow) {
      if (h.follow.near) h.follow.off.multiplyScalar(now / was); // grows around the spot your hand is holding
      else { h.follow.off.y *= now / was; h.follow.off.z = -Math.max(0.7, tv.baseSize.z * now + 0.45, tv.baseSize.y * now * 0.7); }
    }
    if (Math.floor(now * 10) !== Math.floor(was * 10)) pulse(h.src, 0.25, 12); // a tick every 10%
  }
  function centerOf(it, out = new THREE.Vector3()) {
    it.group.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(it.group).getCenter(out);
  }
  const _dn = new THREE.Raycaster(); _dn.far = 4;
  function groundBelow(p, self) { // top of the furniture or item under p (never the dropped item itself)
    _dn.set(new THREE.Vector3(p.x, p.y + 0.08, p.z), new THREE.Vector3(0, -1, 0));
    const objs = [...api.surfaces];
    for (const it of api.items) if (it !== self && it.kind !== 'plug' && !it.held && it.group.parent && it.group.visible && !insideHeld(it)) objs.push(it.group);
    const n = new THREE.Vector3();
    for (const x of _dn.intersectObjects(objs, true)) {
      if (x.object.name === 'glass' || !visibleChain(x.object) || (self && isUnder(x.object, self.group))) continue;
      if (x.face) { n.copy(x.face.normal).transformDirection(x.object.matrixWorld); if (n.y < 0.55) continue; }
      return x.point.y;
    }
    return 0;
  }
  // Something that takes the held item here: a console slot, the turntable, the record's sleeve, a TV's AV input.
  function receiverFor(item, maxD) {
    const c = centerOf(item);
    let best = null;
    const consider = (d, fn, label) => { // something that takes it beats a closer one that refuses it
      if (d >= maxD) return;
      if (!best || (fn && !best.fn) || (!fn === !best.fn && d < best.d)) best = { d, fn, label };
    };
    const fake = (it, obj) => ({ item: it, hit: { point: c.clone(), object: obj || it.group }, normal: new THREE.Vector3(0, 0, 1), part: '' });
    if (item.kind === 'cart') {
      for (const con of api.items) {
        if (con.kind !== 'console' || con.held || !con.group.parent) continue;
        const d = con.m.slot.getWorldPosition(_wp).distanceTo(c);
        if (d > maxD) continue;
        const A = api.actionsFor(fake(con));
        if (A.click?.[1]) consider(d, A.click[1], A.click[0]);
        else if (A.click) consider(d, null, A.click[0]);
      }
    } else if (item.kind === 'record') {
      const tt = api.turntable();
      if (tt && !tt.held) {
        const d = tt.parts.recordMount.getWorldPosition(_wp).distanceTo(c);
        const A = api.actionsFor(fake(tt));
        if (A.click) consider(d - 0.08, A.click[1], A.click[0]); // the platter is wide
      }
      for (const s of api.items) if (s.kind === 'sleeve' && !s.held && s.group.parent && s.rec?.id === item.rec?.id) {
        const d = centerOf(s).distanceTo(c), A = api.actionsFor(fake(s));
        if (A.click?.[1]) consider(d, A.click[1], A.click[0]);
      }
    } else if (item.kind === 'plug') {
      for (const tv of api.tvs) {
        if (tv.held || !tv.group.parent) continue;
        tv.jacks?.forEach((j, i) => {
          const busy = tv.inputs?.[i] && tv.inputs[i] !== item.console; // a free jack next to it wins
          const d = j.getWorldPosition(_wp).distanceTo(c) + (busy ? 0.06 : 0);
          consider(d, () => api.plugIn(item.console, tv, i), `Plug into ${tv.m.name} · AV ${i + 1}`);
        });
        if (maxD < SLOT_RELEASE) continue; // pushing in only works at a jack, not anywhere near a TV
        const bb = new THREE.Box3().setFromObject(tv.group).expandByScalar(0.06);
        if (bb.containsPoint(c)) { const A = api.actionsFor(fake(tv)); if (A.click?.[1]) consider(maxD * 0.9, A.click[1], A.click[0]); }
      }
    }
    return best;
  }
  function release(h, { putAway = false } = {}) {
    const item = h.holding; if (!item) return;
    h.holding = null; h.follow = null;
    if (api.getHeld() !== item) return; // already inserted / placed by something else
    const r = !putAway && receiverFor(item, SLOT_RELEASE);
    if (r && r.fn) { r.fn(); pulse(h.src, 0.6, 40); return; }
    drop(item);
    pulse(h.src, 0.25, 15);
  }
  // Let go where it is: straight down onto the surface below, keeping its yaw, inside the room.
  function drop(item) {
    for (const x of hands) if (x.holding === item) { x.holding = null; x.follow = null; }
    const g = item.group;
    g.updateMatrixWorld(true);
    const pos = g.getWorldPosition(new THREE.Vector3());
    const yaw = yawOfQuat(g.getWorldQuaternion(new THREE.Quaternion()));
    const r = api.room();
    if (r) { // keep the whole footprint inside the walls, not just the origin
      const b = new THREE.Box3().setFromObject(g), W = r.W / 2 - 0.02, D = r.D / 2 - 0.02;
      pos.x = Math.min(W - (b.max.x - pos.x), Math.max(-W - (b.min.x - pos.x), pos.x));
      pos.z = Math.min(D - (b.max.z - pos.z), Math.max(-D - (b.min.z - pos.z), pos.z));
    }
    roomClamp(pos, 0.05);
    // a TV hangs low in your hand, more so when it's big: look for the surface from higher up, so it lands on a stand and not inside it
    if (item.kind === 'tv') pos.y += Math.min(0.6, item.baseSize.y * item.scale * 0.5);
    pos.y = groundBelow(pos, item);
    if (item.kind === 'tv') { // on a table there's less height to grow into
      const was = item.scale;
      if (api.setTVScale(item, was, pos.y) < was - 0.005) api.toast('Made it a bit smaller so it fits under the ceiling. On the floor it can be bigger.');
    }
    api.placeAt(item, pos, yaw);
  }

  // ---------------------------------------------------------------- game pad (playing in VR)
  const padSent = new Map(); let padEmu = null;
  function padSet(emu, idx, val) { if ((padSent.get(idx) || 0) === val) return; padSent.set(idx, val); emu.input(idx, val); }
  function padRelease() { if (padEmu) for (const [idx, v] of padSent) if (v) padEmu.input(idx, 0); padSent.clear(); padEmu = null; }
  function padUpdate(emu, system, gunHand = null) {
    if (emu !== padEmu) { padRelease(); padEmu = emu; try { emu.resumeAudio(); } catch { /* */ } if (!emu._card && settings.controlsCard !== false) { emu._card = true; showControls(emu, system); } }
    const L = handBy('left'), R = handBy('right');
    const pr = (h, b) => !!h?.btn[b] && !(b === 'trigger' && onPanel(h)); // (a menu click isn't for the game)
    const ax = (h, i) => (onPanel(h) ? 0 : h?.axes[i] || 0);
    const q = system === 'n64' ? QUEST_N64 : QUEST, set = (k, on) => { if (q[k] >= 0) padSet(emu, q[k], on ? 1 : 0); }; // js/controls.js: the same table the controls card shows
    set('a', pr(R, 'a')); set('b', pr(R, 'b')); set('x', pr(L, 'a')); set('y', pr(L, 'b'));
    set('lt', gunHand !== L && pr(L, 'trigger')); set('rt', gunHand !== R && pr(R, 'trigger'));
    set('ls', pr(L, 'stick')); set('rs', pr(R, 'stick'));
    const lx = ax(L, 0), ly = ax(L, 1), rx = ax(R, 0), ry = ax(R, 1);
    const an = (v) => (Math.abs(v) < 0.15 ? 0 : Math.round(Math.min(1, Math.abs(v)) * 16) / 16 * 0x7fff | 0);
    if (system === 'n64') {
      padSet(emu, 16, lx > 0 ? an(lx) : 0); padSet(emu, 17, lx < 0 ? an(lx) : 0);
      padSet(emu, 18, ly > 0 ? an(ly) : 0); padSet(emu, 19, ly < 0 ? an(ly) : 0);
    } else {
      padSet(emu, PAD.RIGHT, lx > 0.5 ? 1 : 0); padSet(emu, PAD.LEFT, lx < -0.5 ? 1 : 0);
      padSet(emu, PAD.DOWN, ly > 0.5 ? 1 : 0); padSet(emu, PAD.UP, ly < -0.5 ? 1 : 0);
    }
    padSet(emu, 20, rx > 0 ? an(rx) : 0); padSet(emu, 21, rx < 0 ? an(rx) : 0);
    padSet(emu, 22, ry > 0 ? an(ry) : 0); padSet(emu, 23, ry < 0 ? an(ry) : 0);
  }

  // ---------------------------------------------------------------- light gun
  // Held, or put into your hand when you sit down to a light gun game. It shoots exactly where the hand points.
  let prop = null, gunSide = 'right', kick = 0; // prop: the gun you get while sitting
  const _tilt = new THREE.Quaternion(), _te = new THREE.Euler();
  const gunBusy = new Set(); // hands whose trigger went down on a menu
  function gunUpdate(dt, sit, menuOpen) {
    const heldGun = hands.find((h) => h.holding?.kind === 'gun') || null;
    const seated = sit?.kind === 'play' && !!sit.console?.emu?.gun;
    if (seated && !heldGun) for (const h of hands) if (h.src && down(h, 'trigger') && !onPanel(h)) gunSide = h.hand || gunSide; // the hand that shoots has the gun
    const free = (x) => (x && x.holding?.kind !== 'remote' ? x : null); // the remote keeps its hand
    const h = heldGun || (seated ? free(handBy(gunSide)) || hands.find((x) => x.src && free(x)) : null);
    if (prop) prop.group.visible = !!h && !heldGun;
    for (const x of hands) if (x.model) x.model.visible = x !== h;
    if (!h) { api.releaseGun(); return null; }
    if (!heldGun && !prop) { prop = api.makeGun(); prop.group.userData.noBake = prop.group.userData.noMirror = true; scene.add(prop.group); }
    const m = heldGun ? heldGun.holding.m : prop, g = m.group;
    if (heldGun && g.parent !== scene) scene.attach(g);
    kick = Math.max(0, kick - dt * 9);
    h.ctrl.matrixWorld.decompose(g.position, g.quaternion, _wp); // (_wp: scale, unused)
    if (settings.gunPitch || settings.gunYaw) g.quaternion.multiply(_tilt.setFromEuler(_te.set((settings.gunPitch || 0) * Math.PI / 180, -(settings.gunYaw || 0) * Math.PI / 180, 0))); // your own aim correction
    const up = _o.set(0, 1, 0).applyQuaternion(g.quaternion), dir = new THREE.Vector3(0, 0, -1).applyQuaternion(g.quaternion);
    const from = g.position.clone().addScaledVector(up, GUN_SIGHT);
    g.position.addScaledVector(dir, -0.012 * kick); g.scale.setScalar(1);
    m.trigger.position.z = h.btn.trigger ? -0.019 : -0.024;
    g.updateMatrixWorld(true);
    if (!h.btn.trigger) gunBusy.delete(h); else if (onPanel(h)) gunBusy.add(h);
    const shot = menuOpen && onPanel(h) ? (api.releaseGun(), null) : api.aimGun(from, dir, h.btn.trigger && !gunBusy.has(h));
    h.gunPoint = shot ? shot.point : null;
    if (shot?.fired || (!shot && down(h, 'trigger') && !onPanel(h))) { kick = 1; const r = settings.gunRumble ?? 1; if (r) pulse(h.src, (shot ? 0.9 : 0.3) * r, 45); }
    return h;
  }

  // ---------------------------------------------------------------- visuals: teleport arc, hint label
  const ARC_N = 90;
  const arc = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARC_N * 3), 3)), new THREE.LineBasicMaterial({ color: 0x37c6ff, transparent: true, opacity: 0.9 }));
  arc.frustumCulled = false; arc.visible = false; scene.add(arc);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.22, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x37c6ff, transparent: true, opacity: 0.85 }));
  ring.visible = false; scene.add(ring);
  let arcHit = null, arcHand = null;
  const _arcRay = new THREE.Raycaster();
  function updateArc(h) {
    const r = api.room(); const { origin, direction } = rayOf(h);
    const pos = arc.geometry.attributes.position;
    const p = origin.clone(), v = direction.clone().multiplyScalar(7);
    let n = 0, hit = null, bad = false;
    pos.setXYZ(n++, p.x, p.y, p.z);
    for (let i = 1; i < ARC_N; i++) {
      const q = p.clone().addScaledVector(v, 0.02); v.y -= 9.8 * 0.02;
      if (q.y <= 0) { const t = p.y / (p.y - q.y); hit = p.clone().lerp(q, t); hit.y = 0; pos.setXYZ(n++, hit.x, 0.005, hit.z); break; }
      if (r && (Math.abs(q.x) > r.W / 2 - 0.05 || Math.abs(q.z) > r.D / 2 - 0.05 || q.y > r.H)) { bad = true; pos.setXYZ(n++, q.x, q.y, q.z); break; }
      pos.setXYZ(n++, q.x, q.y, q.z); p.copy(q);
    }
    pos.needsUpdate = true; arc.geometry.setDrawRange(0, n); arc.visible = true;
    if (hit && !bad && r) { // only the open floor: not under or onto furniture, not hugging a wall
      _arcRay.set(new THREE.Vector3(hit.x, r.H - 0.05, hit.z), new THREE.Vector3(0, -1, 0));
      const first = _arcRay.intersectObjects(api.surfaces, true).find((x) => x.object.visible);
      if (!first || first.object.name !== 'floor' || Math.abs(hit.x) > r.W / 2 - 0.25 || Math.abs(hit.z) > r.D / 2 - 0.25) bad = true;
    }
    arcHit = hit && !bad ? hit : null;
    const col = arcHit ? 0x37c6ff : 0xff5a5a;
    arc.material.color.setHex(col); ring.material.color.setHex(col);
    ring.visible = !!hit; if (hit) ring.position.set(hit.x, 0.01, hit.z);
  }
  function hideArc() { arc.visible = false; ring.visible = false; arcHit = null; arcHand = null; }

  const label = (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 256;
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.06), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    mesh.renderOrder = 9; mesh.visible = false; mesh.frustumCulled = false; scene.add(mesh);
    let last = '';
    return {
      mesh,
      set(lines, h) {
        const key = lines.join('\n');
        if (!key || !h) { mesh.visible = false; return; }
        if (key !== last) {
          last = key;
          const g = c.getContext('2d'); g.clearRect(0, 0, 1024, 256);
          g.fillStyle = 'rgba(5,4,7,0.86)'; g.beginPath(); (g.roundRect ? g.roundRect(4, 4, 1016, 248, 28) : g.rect(4, 4, 1016, 248)); g.fill();
          g.strokeStyle = 'rgba(255,176,0,0.5)'; g.lineWidth = 4; g.stroke();
          g.textAlign = 'left'; g.textBaseline = 'middle';
          lines.slice(0, 3).forEach((l, i) => {
            g.font = i === 0 ? '700 54px system-ui, sans-serif' : '500 44px system-ui, sans-serif';
            g.fillStyle = i === 0 ? '#ffb000' : '#ece6f5';
            let s = l; while (s.length > 4 && g.measureText(s).width > 970) s = s.slice(0, -2);
            g.fillText(s === l ? s : s + '…', 26, 52 + i * 76);
          });
          t.needsUpdate = true;
        }
        const gp = gripPos(h);
        mesh.position.copy(gp).add(new THREE.Vector3(0, 0.11, 0));
        mesh.lookAt(camera.position);
        mesh.visible = true;
      },
    };
  })();

  // ---------------------------------------------------------------- input helpers
  function readHand(h) {
    h.prev = h.btn; h.btn = {};
    const gp = h.src?.gamepad; if (!gp) { h.axes = [0, 0]; if (h.src) { h.btn.trigger = !!h.evt.trigger; h.btn.grip = !!h.evt.grip; } return; }
    for (const [k, i] of Object.entries(BTN)) h.btn[k] = !!gp.buttons[i]?.pressed;
    h.axes = gp.axes.length >= 4 ? [gp.axes[2] || 0, gp.axes[3] || 0] : [gp.axes[0] || 0, gp.axes[1] || 0];
  }
  const down = (h, b) => h.btn[b] && !h.prev[b];
  const up = (h, b) => !h.btn[b] && h.prev[b];
  const runAction = (a, h) => { if (a?.[1]) { activeHand = h; a[1](); pulse(h.src, 0.4, 25); return true; } return false; };
  function triggerActions(h) { // what the trigger does for this hand
    if (h.holding) { const A = api.actionsFor(h.target); return A.click && A.click[0] !== 'Place' ? A : {}; }
    const A = api.actionsFree(h.target);
    if (A.click && GRAB_WORDS.test(A.click[0])) A.click = null;
    if (h.target?.item && ['cart', 'plug', 'pad', 'sleeve'].includes(h.target.item.kind)) A.click = null;
    return A;
  }
  const eAction = (h) => (h.holding ? api.actionsFor(h.target) : api.actionsFree(h.target)).e;

  // ---------------------------------------------------------------- modes
  let sitState = null; // { sit, saved: { yaw, pos } }
  let stickScaled = false, scaleStop = false; // the stick is still pushed from resizing a TV; the TV is at its size limit
  let saveT = 0, saveOpened = false;
  let snapArmed = true, chanArmed = true, bothGripT = 0, playGripSeen = false, wasPlaying = null, powerT = 0;
  function sitTeleport(s) {
    const scr = s.tv?.m?.screen; if (!scr) return;
    if (s.tv.kind === 'console' && s.tv.m.kind === 'handheld') return;
    scr.updateMatrixWorld(true);
    const c = scr.getWorldPosition(new THREE.Vector3());
    const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(scr.getWorldQuaternion(new THREE.Quaternion())); nrm.y = 0; nrm.normalize();
    const cab = s.tv.kind === 'console';
    const d = cab ? 0.55 : Math.min(2.2 * Math.max(1, s.tv.scale || 1), Math.max(0.9, Math.max(s.tv.m.sw || 0.4, (s.tv.m.sh || 0.3) * 1.33) * (s.tv.scale || 1) * 2.2)); // a TV you made bigger is watched from further back
    const to = c.clone().addScaledVector(nrm, d), other = api.peerHead?.();
    if (other && !cab && Math.hypot(other.x - to.x, other.z - to.z) < 0.6) { // the other player is in that spot: sit down next to them
      const side = new THREE.Vector3(nrm.z, 0, -nrm.x).multiplyScalar(0.75), a = to.clone().add(side), b = to.clone().sub(side), r = api.room();
      to.copy(!r || Math.abs(a.x) < r.W / 2 - 0.3 && Math.abs(a.z) < r.D / 2 - 0.3 ? a : b);
    }
    placeHead(to.x, to.z, Math.atan2(nrm.x, nrm.z));
  }
  function syncSit() {
    const s = api.getSit(), active = s && !s.back ? s : null;
    if (active && (!sitState || sitState.sit !== active)) {
      if (active.tv?.kind === 'console' && active.tv.m.kind === 'handheld') { // handhelds are played in your hand
        const con = active.tv; api.clearSit(); activeHand = activeHand || handBy('right');
        if (api.getHeld() !== con) api.hold(con);
        return;
      }
      const saved = sitState ? sitState.saved : { yaw: rig.yaw, pos: rig.pos.clone() };
      sitState = { sit: active, saved };
      for (const h of hands) if (h.holding && h.holding.kind === 'pad') h.holding = null;
      if (!api.getSeat()) sitTeleport(active); // on the couch you stay on the couch
      bothGripT = 0;
    } else if (!active && sitState) {
      if (!api.getSeat()) { rig.yaw = sitState.saved.yaw; rig.pos.copy(sitState.saved.pos); applyRig(); }
      standArmed = false; // the stick that ended the game doesn't also get you off the couch
      sitState = null; padRelease();
    }
  }

  const onPanel = (h) => !!h && !!menu?.isHovering?.(h.index); // pointing at the menu or the keyboard
  // the TV you're sitting at (and the console you're playing on it) stays put: gripping there isn't meant for it
  const seatedAt = (it) => !!sitState && !!it && (it === sitState.sit.tv || it === sitState.sit.console);
  const reach = (h) => { const n = nearest(gripPos(h), NEAR_GRAB); return n && !seatedAt(n.item) ? n : null; };
  function gripDown(h) {
    activeHand = h;
    const other = hands.find((x) => x !== h && x.holding);
    if (!h.holding && other && centerOf(other.holding).distanceTo(gripPos(h)) < 0.15) { // hand to hand
      const it = other.holding; other.holding = null; other.follow = null;
      pending = { hand: h, near: true, world: null }; try { attach(it); } finally { pending = null; }
      pulse(h.src, 0.4, 25);
    } else if (!h.holding && other) { // one thing at a time (main.js keeps a single held item): don't drop the other hand's
      const near = reach(h);
      if (near || h.ray?.item) { pulse(h.src, 0.8, 60); api.toast(`Your other hand is holding ${nameOf(other.holding)}. Let go of it first.`); }
    } else if (!h.holding) {
      const near = reach(h);
      if (near) grab(h, near.item, true);
      else if (h.ray?.item && !onPanel(h)) {
        const con = h.ray.item, disc = con.kind === 'console' ? con.cart?.discMesh : null;
        grab(h, disc && isUnder(h.ray.hit.object, disc) ? con.cart : con, false); // pointing at a disc in a tray takes the disc
      }
    }
  }

  // ---------------------------------------------------------------- the TV remote
  // In your hand, its trigger and buttons belong to the remote, also while you sit, watch or play.
  function remoteKeys() {
    for (const h of hands) {
      if (h.holding?.kind !== 'remote') { h.rem = null; continue; }
      const was = h.rem || { trigger: true, a: true, b: true, stick: true }, now = { trigger: !!h.btn.trigger, a: !!h.btn.a, b: !!h.btn.b, stick: !!h.btn.stick }; // (what was already down when you took it doesn't count)
      h.rem = now; if (onPanel(h)) continue; // a menu click
      const A = api.actionsFor(null);
      if (now.trigger && !was.trigger) runAction(A.click, h);
      if (now.a && !was.a) runAction(A.e, h);
      if (now.b && !was.b) runAction(A.g, h);
      if (now.stick && !was.stick) { api.cycleLights(); pulse(h.src, 0.4, 20); }
      h.btn.trigger = h.btn.a = h.btn.b = h.btn.stick = false;
    }
  }
  const pointing = (item) => { const h = hands.find((x) => x.holding === item); return h ? rayOf(h) : null; };

  // ---------------------------------------------------------------- sitting on furniture
  let seatNow = null, standArmed = false, walkArmed = true; // the push that gets you up doesn't also walk you off
  function syncSeat() {
    const s = api.getSeat(); if (s === seatNow) return;
    const was = seatNow; seatNow = s;
    if (s) { seatLift = s.eye.y - headBase.y; standArmed = false; placeHead(s.eye.x, s.eye.z, s.yaw); hideArc(); }
    else { seatLift = null; if (was) placeHead(was.stand.x, was.stand.z); else applyRig(); }
  }

  // ---------------------------------------------------------------- typing on a web TV
  let kbTv = null, kbSit = null, kbAuto = false; const kbHead = new THREE.Vector3();
  function keyboard(tv, auto = false) {
    kbTv = tv; kbAuto = auto; kbSit = api.getSit();
    if (!tv) return menu?.keyboard(null);
    kbHead.copy(camera.position);
    menu?.keyboard({ key: (key) => api.webSend(tv, { t: 'key', key }), text: (text) => api.webSend(tv, { t: 'text', text }), close: () => keyboard(null) });
  }
  /** The page on a TV reports whether a text box is selected; `mine` = you're sitting at it or just clicked on it. */
  function webFocus(tv, editable, mine) {
    if (!on) return;
    if (editable && mine && !kbTv) keyboard(tv, true);
    else if (!editable && kbTv === tv && kbAuto) keyboard(null);
  }

  // ---------------------------------------------------------------- per frame
  let target = null, blowKey = false;
  function update(dt) {
    if (!on) return;
    renderer.xr.updateCamera(camera);
    camera.updateMatrixWorld(true);
    headBase.copy(camera.position).sub(rig.pos).applyAxisAngle(UP, -rig.yaw);
    xrFrames++;
    if (!placed && xrFrames > 2 && (refType === 'local' || camera.position.y > 0.2 || xrFrames > 30)) {
      placed = true;
      if (desktopPose) placeHead(desktopPose.x, desktopPose.z, desktopPose.yaw); else applyRig();
    }
    for (const h of hands) { h.ctrl.updateMatrixWorld(true); h.grip.updateMatrixWorld(true); readHand(h); }
    // a controller that went away (put down, asleep, switched to hands) lets go of what it held
    for (const h of hands) if (h.holding && !h.src) {
      const it = h.holding; h.holding = null; h.follow = null;
      if (h.grip.children.includes(it.group)) scene.attach(it.group);
      if (api.getHeld() === it) { if (it.kind === 'pad') { padRelease(); api.returnOrDrop(it); } else drop(it); }
    }
    // main.js may have dropped / inserted what a hand held
    const heldNow = api.getHeld();
    for (const h of hands) if (h.holding && h.holding !== heldNow) {
      if (h.grip.children.includes(h.holding.group)) scene.attach(h.holding.group);
      h.holding = null; h.follow = null;
    }
    if (heldNow && !hands.some((h) => h.holding === heldNow)) { // held from the desktop or a menu with no hand known
      const h = activeHand || handBy('right') || hands[0];
      if (heldNow.group.parent === camera) { scene.attach(heldNow.group); }
      pending = { hand: h, near: false, world: null }; try { attach(heldNow); } finally { pending = null; }
    }
    if (api.isBlowing()) { const L = handBy('left'), R = handBy('right'); api.keys.KeyB = !!(L?.btn.b || R?.btn.b); blowKey = true; }
    else if (blowKey) { api.keys.KeyB = false; blowKey = false; }

    remoteKeys();
    syncSeat();
    syncSit();
    const sit = sitState?.sit || null;
    const pw = api.playingWith();
    const menuOpen = !!menu?.isOpen();
    const L = handBy('left'), R = handBy('right');
    if (kbTv && (!kbTv.web || api.getSit() !== kbSit || pw || (!sit && kbHead.distanceTo(camera.position) > 1))) keyboard(null); // you walked off

    // ---------- playing: Touch controllers are the game pad
    const playEmu = pw?.emu || (sit && sit.kind === 'play' ? sit.console?.emu : null) || null;
    if (pw !== wasPlaying) { playGripSeen = hands.some((h) => h.btn.grip); wasPlaying = pw; if (!pw && !sit) padRelease(); }
    const gunHand = gunUpdate(dt, sit, menuOpen);
    if (playEmu) { // hold the left stick down: the Save menu
      saveT = L?.btn.stick && !R?.btn.stick ? saveT + dt : 0; if (!saveT) saveOpened = false;
      if (saveT > 0.7 && !saveOpened) { saveOpened = true; L.btn.stick = false; toggleMenu('save'); }
      if (saveOpened) L.btn.stick = false;
      for (const h of hands) if (h.src && down(h, 'trigger') && onPanel(h)) menu.handleSelect(h.index);
    } else { saveT = 0; saveOpened = false; }
    if (playEmu) padUpdate(playEmu, (pw || sit.console).system, gunHand);
    else if (padEmu) padRelease();

    if (pw) {
      // holding the pad / handheld: let go of both grips (after holding one) to put it down
      const anyGrip = hands.some((h) => h.btn.grip);
      // handhelds: hold both stick clicks for a second to switch it off (the desktop E action)
      const bothSticks = !!(L?.btn.stick && R?.btn.stick) && pw.m.kind === 'handheld';
      powerT = bothSticks ? powerT + dt : 0;
      if (powerT > 1) { powerT = 0; padRelease(); const A = api.actionsFor(null); if (A.e?.[1]) runAction(A.e, R || L); }
      if (anyGrip) playGripSeen = true;
      else if (playGripSeen) {
        const item = api.getHeld(); padRelease();
        for (const h of hands) { h.holding = null; h.follow = null; }
        if (item?.kind === 'pad') api.returnOrDrop(item); else if (item) drop(item);
        wasPlaying = null;
      }
      hideArc();
    } else if (sit) {
      // sitting at a TV / cabinet: hold both grips for a second to stand up
      const both = L?.btn.grip && R?.btn.grip;
      bothGripT = both ? bothGripT + dt : 0;
      if (bothGripT > 1) { bothGripT = 0; api.exitSit(); }
      // letting go of the grip still puts down what that hand carried in
      for (const h of hands) {
        if (!h.src) continue;
        if (down(h, 'grip')) gripDown(h); // things within reach, or pointed at
        if (up(h, 'grip') && h.holding) release(h);
        if (sit.kind !== 'play' && down(h, 'trigger') && !onPanel(h) && !h.webPoint && (h.holding || h.target?.item)) { activeHand = h; runAction(triggerActions(h).click, h); }
      }
      if (sit.kind === 'browse' && sit.tv.web) { // a web TV: the lasers are the mouse, the right stick scrolls
        for (const h of hands) {
          if (!h.src) continue;
          if (onPanel(h)) { if (down(h, 'trigger')) menu.handleSelect(h.index); continue; }
          const p = h.webPoint;
          if (p && (h.webMoved || 0) + 0.033 < performance.now() / 1000) { h.webMoved = performance.now() / 1000; api.webSend(sit.tv, { t: 'move', b: h.btn.trigger ? 1 : 0, ...p }); }
          if (p && down(h, 'trigger')) { h.webDown = true; api.webSend(sit.tv, { t: 'down', ...p }); pulse(h.src, 0.3, 15); }
          if (up(h, 'trigger') && h.webDown) { h.webDown = false; api.webSend(sit.tv, { t: 'up', ...(p || h.lastWebPoint || { x: 0.5, y: 0.5 }) }); } // only clicks that began on the page (not on a keyboard key)
          if (p) h.lastWebPoint = p;
        }
        const ry = menuOpen ? 0 : R?.axes[1] || 0;
        if (Math.abs(ry) > 0.25) api.webSend(sit.tv, { t: 'wheel', ...(R?.webPoint || { x: 0.5, y: 0.5 }), dx: 0, dy: ry * 900 * dt });
        if ((R && down(R, 'b')) || (L && down(L, 'b'))) api.exitSit();
        if (R && down(R, 'a')) api.webNav(sit.tv, 'back');
        if (L && down(L, 'a')) keyboard(kbTv ? null : sit.tv);
        if (L && down(L, 'stick')) toggleMenu();
        const lx = L?.axes[0] || 0, ly = L?.axes[1] || 0;
        if (Math.hypot(lx, ly) > 0.6 && !menuOpen) api.exitSit();
      }
      if (sit.kind === 'watch') {
        const rx = menuOpen ? 0 : R?.axes[0] || 0; // the menu owns the right stick (scrolling)
        if (Math.abs(rx) > 0.7 && chanArmed) { chanArmed = false; api.cycleChannel(sit.tv, rx > 0 ? 1 : -1); pulse(R?.src, 0.3, 15); }
        if (Math.abs(rx) < 0.3) chanArmed = true;
        if ((R && down(R, 'b')) || (L && down(L, 'b'))) api.exitSit();
        if (R && down(R, 'a')) { const v = sit.tv.video; if (v && sit.tv.source.startsWith('show:')) (v.paused ? v.play() : v.pause()); }
        if (L && down(L, 'a') && sit.tv.source.startsWith('show:')) api.nextEpisode(sit.tv, 1);
        const lx = L?.axes[0] || 0, ly = L?.axes[1] || 0;
        if (Math.hypot(lx, ly) > 0.6 && !menuOpen) api.exitSit(); // walking away stands you up
        if (L && down(L, 'stick')) toggleMenu();
        for (const h of hands) if (menuOpen && down(h, 'trigger')) menu.handleSelect(h.index);
      }
      hideArc();
    } else {
      // ---------- buttons
      for (const h of hands) {
        if (!h.src) continue;
        if (down(h, 'trigger')) {
          activeHand = h;
          if (menu?.handleSelect(h.index)) { /* menu or keyboard click */ }
          else if (!runAction(triggerActions(h).click, h)) { /* nothing to press */ }
        }
        if (down(h, 'grip')) gripDown(h);
        if (up(h, 'grip') && h.holding) release(h);
        if (down(h, 'a')) runAction(eAction(h), h);
        if (down(h, 'b')) h.yDown = performance.now();
        if (up(h, 'b') && h.yDown) {
          const long = performance.now() - h.yDown > 600; h.yDown = 0;
          if (!long && !api.isBlowing()) {
            const tgt = h.target?.item;
            if (h.holding) { const A = api.actionsFor(h.target); if (A.q && /^Put back/.test(A.q[0])) { h.holding = null; h.follow = null; runAction(A.q, h); } }
            else if (tgt?.kind === 'tv') { api.cycleChannel(tgt, h.hand === 'left' ? -1 : 1); pulse(h.src, 0.3, 15); }
          }
        }
        if (h.hand === 'left' && h.btn.b && h.yDown && performance.now() - h.yDown > 600) { h.yDown = 0; toggleMenu(); }
        if (h.hand === 'left' && down(h, 'stick')) toggleMenu();
        if (h.hand === 'right' && down(h, 'stick')) setComfort('vrSeated', !settings.vrSeated, true);
      }
      // ---------- locomotion
      if (L && !(menuOpen && menu.isHovering?.(L.index))) { // a stick on a hand pointing at the menu scrolls it instead
        const [x, y] = L.axes, mag = Math.hypot(x, y);
        if (seatNow) { if (mag < 0.3) standArmed = true; else if (mag > 0.7 && standArmed) { api.standUp(); syncSeat(); walkArmed = false; pulse(L.src, 0.3, 20); } }
        else if (!walkArmed) { if (mag < 0.3) walkArmed = true; }
        else if (mag > 0.15) {
          const yaw = settings.vrMoveDir === 'hand' ? yawOfQuat(L.ctrl.getWorldQuaternion(_q)) : yawOfQuat(camera.quaternion);
          const s = MOVE_SPEED * Math.min(1, (mag - 0.15) / 0.85) * dt / mag;
          const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
          moveHead((rx * x + fx * -y) * s, (rz * x + fz * -y) * s);
        }
      }
      if (R && menuOpen) { if (arcHand) hideArc(); snapArmed = false; } // the menu owns the right stick (scrolling)
      else if (R) {
        const [x, y] = R.axes;
        const tvHand = hands.find((h) => h.holding?.kind === 'tv');
        if (Math.abs(y) < 0.25) stickScaled = false;
        if (tvHand) {
          if (arcHand) hideArc();
          if (Math.abs(y) > 0.25 && Math.abs(y) > Math.abs(x)) { stickScaled = true; scaleHeld(tvHand, -Math.sign(y) * (Math.abs(y) - 0.25) / 0.75, dt); }
        }
        // push the stick up/down to aim the arc; it stays up (sideways roll included) until the stick is back near centre
        if (!arcHand && !tvHand && !stickScaled && Math.abs(y) > 0.6 && Math.abs(y) > Math.abs(x)) arcHand = R;
        if (arcHand && Math.hypot(x, y) >= 0.3) updateArc(R);
        else if (arcHand) { // stick released: go
          if (arcHit) { if (seatNow) { const to = arcHit.clone(); api.standUp(); syncSeat(); arcHit.copy(to); } placeHead(arcHit.x, arcHit.z); pulse(R.src, 0.3, 20); }
          hideArc(); snapArmed = false;
        } else {
          if (settings.vrTurn === 'smooth') { if (Math.abs(x) > 0.2) turn(-x * SMOOTH_TURN * dt); }
          else {
            if (Math.abs(x) > 0.7 && snapArmed) { snapArmed = false; turn(-Math.sign(x) * THREE.MathUtils.degToRad(+settings.vrSnapDeg || 30)); }
            if (Math.abs(x) < 0.3) snapArmed = true;
          }
        }
      }
    }

    // ---------- targets, lasers, hover, holding
    let hint = null;
    for (const h of hands) {
      h.laser.visible = h.dot.visible = false;
      if (!h.src) { h.target = null; continue; }
      const r = rayOf(h);
      h.ray = pw ? null : api.pick(r.origin, r.direction);
      if (seatedAt(h.ray?.item)) h.ray = null;
      h.near = h.holding || pw ? null : reach(h);
      const touch = h.holding || pw || sit ? null : nearest(tipPos(h), TOUCH);
      h.touch = touch;
      h.target = touch ? { item: touch.item, hit: { object: touch.mesh, point: tipPos(h) }, normal: new THREE.Vector3(0, 1, 0), part: touch.mesh.name } : h.ray;
      if (h.holding) { updateFollow(h); h.grip.updateMatrixWorld(true); }
      const menuHover = onPanel(h);
      // laser: only when it points at something to grab or press, and nothing is in reach
      if (!menuHover && !pw && (h.ray?.item || h.ray?.seat) && !h.near && !touch && !h.holding) {
        const A = sit?.kind === 'play' ? {} : triggerActions(h); // while playing the trigger is a game button
        h.laser.material.color.setHex(A.click?.[1] ? 0xffb000 : 0x37c6ff);
        const pos = h.laser.geometry.attributes.position;
        pos.setXYZ(0, r.origin.x, r.origin.y, r.origin.z);
        const p = h.ray.hit.point; pos.setXYZ(1, p.x, p.y, p.z); pos.needsUpdate = true;
        h.laser.geometry.computeBoundingSphere();
        h.laser.visible = h.dot.visible = true; h.dot.position.copy(p);
      }
      // sitting at a web TV: the laser points at the page
      h.webPoint = null;
      if (sit?.kind === 'browse' && sit.tv.web && !menuHover) {
        const hit = api.webHit(sit.tv, r.origin, r.direction);
        if (hit) {
          h.webPoint = hit.page;
          h.laser.material.color.setHex(h.btn.trigger ? 0xffb000 : 0x37c6ff);
          const pos = h.laser.geometry.attributes.position;
          pos.setXYZ(0, r.origin.x, r.origin.y, r.origin.z); pos.setXYZ(1, hit.point.x, hit.point.y, hit.point.z); pos.needsUpdate = true;
          h.laser.geometry.computeBoundingSphere();
          h.laser.visible = h.dot.visible = true; h.dot.position.copy(hit.point);
        }
      }
      // a light gun puts a small dot where it's aimed
      if (h === gunHand) {
        h.laser.visible = h.dot.visible = false;
        if (h.gunPoint) { h.dot.position.copy(h.gunPoint); h.dot.visible = settings.gunDot !== false; }
      }
      // hover haptics
      const hk = h.near?.item || (touch ? touch.item.key + ':' + touch.mesh.name : null) || h.ray?.item || null;
      if (hk && hk !== h.hoverKey) pulse(h.src, 0.15, 10);
      h.hoverKey = hk;
      // pushing a cart into a slot / a plug into a jack while still holding it
      if (h.holding && !pw && (h.holding.kind === 'cart' || h.holding.kind === 'plug')) {
        if (!h.armed && centerOf(h.holding).distanceTo(h.grabPos) > 0.2) h.armed = true;
        if (h.armed) { const rc = receiverFor(h.holding, SLOT_PUSH); if (rc?.fn) { h.holding = null; h.follow = null; rc.fn(); pulse(h.src, 0.7, 40); } }
      }
    }
    target = (activeHand && activeHand.target) || R?.target || L?.target || null;

    // ---------- hint label (right hand first)
    if (pw) hint = [{ lines: [`Playing ${pw.cart?.game.name || pw.m.name}`, 'Buttons: Save tab → Controls',
      (playGripSeen ? 'Let go of the grips to put it down' : 'Squeeze and release a grip to put it down') + (pw.m.kind === 'handheld' ? ' · hold both stick clicks: power off' : ' · hold left stick: save menu')], h: R || L }];
    else if (sit && [R, L].some((h) => h && (h.holding || h.near?.item || h.target?.item))) {
      const h = [R, L].find((x) => x && (x.holding || x.near?.item || x.target?.item)), lines = describe(h);
      if (lines) hint = [{ lines, h }];
    } else if (sit?.kind === 'browse') hint = [{ lines: ['Browsing', 'Trigger click · right stick scroll · X keyboard', 'A back · B stand up'], h: R || L }];
    else if (sit) hint = [{ lines: sit.kind === 'play' ? [`Playing ${sit.console?.cart?.game.name || ''}`, sit.console?.emu?.tip || (sit.console?.emu?.gun ? 'Aim and pull the trigger · right stick click: Start' : 'Buttons: Save tab → Controls'), `Hold both grips: ${seatNow ? 'stop playing' : 'stand up'} · hold left stick: save menu`] : ['Watching', `Right stick ←/→ channel · B ${seatNow ? 'stop watching' : 'stand up'}`, 'A pause · X next episode'], h: R || L }];
    else if (api.isBlowing()) hint = [{ lines: ['Blowing in the cartridge…', 'Hold B / Y (or blow into the mic)'], h: hands.find((x) => x.holding) || R }];
    else {
      for (const h of [R, L]) {
        if (!h) continue;
        const lines = describe(h);
        if (lines) { hint = [{ lines, h }]; break; }
      }
    }
    if (hint) label.set(hint[0].lines, hint[0].h); else label.set([], null);

    // ---------- menu
    if (menu) {
      const ctrls = hands.filter((h) => h.src).map((h) => ({ index: h.index, ray: rayOf(h), gamepad: h.src.gamepad, handedness: h.hand }));
      menu.update(dt, ctrls);
    }
  }
  function describe(h) {
    if (h.holding) {
      const it = h.holding, A = api.actionsFor(h.target), lines = [A.title || nameOf(it)];
      if (it.kind === 'remote') return [A.title, `Trigger: channel up · ${h.hand === 'left' ? 'X' : 'A'}: channel down · ${h.hand === 'left' ? 'Y' : 'B'}: ${A.g[0]} · stick click: lights`];
      const rc = receiverFor(it, SLOT_RELEASE);
      const acts = [];
      if (it.kind === 'tv' && !sitState) acts.push(`Right stick ↑/↓: size ${Math.round(it.scale * 100)}%`);
      if (rc) acts.push('Let go: ' + rc.label);
      if (A.click && A.click[0] !== 'Place' && A.click[1]) acts.push('Trigger: ' + A.click[0]);
      if (A.e?.[1] && !sitState) acts.push('A: ' + A.e[0]);
      if (A.q && /^Put back/.test(A.q[0]) && !sitState) acts.push('B: ' + A.q[0]);
      lines.push(acts.length ? acts.join(' · ') : 'Let go of the grip to put it down');
      return lines;
    }
    const near = h.near?.item, t = h.target;
    if (!near && !t?.item && t?.seat && !sitState) { const A = triggerActions(h); return A.click ? [A.title, 'Trigger: ' + A.click[0]] : null; }
    if (!near && !t?.item) return null;
    const it = near || t.item;
    const A = triggerActions(h), Ae = eAction(h);
    const title = (t?.item === it && api.actionsFree(t).title) || nameOf(it);
    const acts = [];
    if (near || t?.item) acts.push('Grip: ' + (it.kind === 'cart' && it.inConsole ? 'pull out' : 'grab'));
    if (A.click?.[1] && sitState?.sit.kind !== 'play') acts.push('Trigger: ' + A.click[0]);
    if (Ae?.[1] && !sitState) acts.push('A: ' + Ae[0]);
    if (it.kind === 'tv' && !sitState) acts.push('B/Y: channel');
    return [title, acts.join(' · ')];
  }
  function nameOf(it) {
    if (it.kind === 'cart') return `${it.game.name} · ${api.systemLabel(it.system)}`;
    if (it.kind === 'record' || it.kind === 'sleeve') return it.rec?.name || 'Record';
    if (it.kind === 'plug') return `AV cable · ${it.console.m.name}`;
    if (it.kind === 'pad') return `${it.console.m.name} · controller ${it.index + 1}`;
    if (it.kind === 'turntable') return 'Turntable';
    if (it.kind === 'gun') return 'Light gun';
    return it.m?.name || it.kind;
  }

  // ---------------------------------------------------------------- menu, comfort
  async function ensureMenu() {
    if (menu) return menu;
    if (!menuLoading) menuLoading = import('./vrmenu.js').then((m) => { menu = m.createVRMenu({ THREE, renderer, scene, camera, data: menuData }); return menu; }).catch((e) => { console.warn('[xr] VR menu unavailable', e); menuLoading = null; return null; });
    return menuLoading;
  }
  /** The card of which Touch button does what for this game (js/controls.js). */
  function showControls(emu, system) {
    const rows = controlsFor(system, emu); if (!rows) return false;
    ensureMenu().then((m) => m?.showCard(`Controls · ${api.systemLabel(system)}`, rows));
    return true;
  }
  function toggleMenu(tab) { if (menu) { menu.toggle(tab); const h = handBy('left'); pulse(h?.src, 0.3, 20); } }
  function setComfort(key, value, announce) {
    settings[key] = value; saveSettings();
    if (key === 'vrSharp') api.toast('The picture changes the next time you enter VR.');
    if (key === 'vrSeated') { applyRig(); if (announce) api.toast(value ? 'Seated mode on: you stand 50 cm taller.' : 'Seated mode off.'); }
  }

  // ---------------------------------------------------------------- session
  const btn = document.getElementById('enter-vr');
  const REENTER = 'retroden.reenterVR';
  let supported = false;
  if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    supported = ok;
    document.body.classList.toggle('xr-ok', ok);
    if (btn) { btn.hidden = !ok; if (sessionStorage.getItem(REENTER)) btn.textContent = 'Back to VR'; }
  }).catch(() => {});
  if (btn) btn.addEventListener('click', () => enter(false));

  async function enter(quiet) {
    if (session || entering || !navigator.xr) return;
    entering = true;
    try { return await startSession(quiet); } finally { entering = false; }
  }
  let entering = false;
  async function startSession(quiet) {
    const cp = camera.position;
    desktopPose = { x: cp.x, z: cp.z, yaw: yawOfQuat(camera.quaternion) };
    api.unlockAudio(); // still inside the user gesture: start audio before the session takes over
    let s = null;
    try {
      // one request (it needs the user's gesture); pick the floor space on that session before handing it to three
      s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      renderer.xr.setFramebufferScaleFactor(+settings.vrSharp || 1);
      let type = 'local-floor';
      try { await s.requestReferenceSpace('local-floor'); } catch { type = 'local'; }
      renderer.xr.setReferenceSpaceType(type); refType = type;
      session = s;
      await renderer.xr.setSession(s);
      try { if (s.supportedFrameRates?.length) await s.updateTargetFrameRate([...s.supportedFrameRates].filter((r) => r >= 72).sort((a, b) => a - b)[0]); } catch { /* keeps its own rate */ } // a steady 72 beats an uneven 90
      sessionStorage.removeItem(REENTER);
      return true;
    } catch (e) {
      session = null;
      try { await s?.end(); } catch { /* already gone */ }
      if (!quiet) api.toast('Could not start VR: ' + (e?.message || e), true, 6000);
      if (btn) btn.hidden = !supported;
      return false;
    }
  }
  renderer.xr.addEventListener('sessionstart', async () => {
    on = true; xrFrames = 0; placed = false; sitState = null; wasPlaying = null; seatNow = null; seatLift = null; walkArmed = true;
    renderer.xr.setReferenceSpace(null); // forget a previous session's offset space
    baseRef = renderer.xr.getReferenceSpace();
    api.onSessionStart();
    rig.yaw = 0; rig.pos.set(0, 0, 0);
    applyRig();
    api.setToastHook((msg, err) => menu?.toast(msg, err));
    if (!modelFactory) import('three/addons/webxr/XRControllerModelFactory.js').then((m) => { modelFactory = new m.XRControllerModelFactory(); for (const h of hands) if (h.src?.gamepad && !h.model) addModel(h, true); }).catch(() => {});
    const m = await ensureMenu();
    libStatus();
    m?.toast('Grip grabs · trigger presses · left stick moves · right stick turns / teleports / resizes a TV you hold · Y (hold) or left stick click: menu');
    // held from the desktop: into the right hand
    const held = api.getHeld();
    if (held) { scene.attach(held.group); activeHand = handBy('right') || hands[0]; pending = { hand: activeHand, near: false, world: null }; try { attach(held); } finally { pending = null; } }
  });
  renderer.xr.addEventListener('sessionend', () => {
    if (!on) { session = null; return; } // a session that failed to start: three still reports its end
    on = false; session = null; baseRef = null; padRelease(); hideArc(); label.set([], null); api.releaseGun(); if (prop) prop.group.visible = false;
    renderer.xr.setReferenceSpace(null);
    for (const h of hands) { h.laser.visible = h.dot.visible = false; h.holding = null; h.follow = null; }
    keyboard(null); menu?.close();
    api.setToastHook(null);
    if (api.getSit()) api.clearSit();
    sitState = null;
    const held = api.getHeld();
    if (held) api.poseHeldDesktop(held);
    // back to a level desktop camera where your head was
    const yaw = yawOfQuat(camera.quaternion);
    camera.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
    camera.position.y = 1.62; camera.scale.set(1, 1, 1);
    camera.fov = settings.fov || 70; camera.zoom = 1; camera.aspect = innerWidth / innerHeight; // three wrote the headset's lens in
    camera.updateProjectionMatrix();
    api.onSessionEnd();
  });

  // The helper's state is only known once main.js has booted; say so in VR when it is offline.
  let libKnown = false;
  function libStatus() {
    if (!on || !menu || !libKnown) return;
    if (!api.helperOk()) {
      const msg = 'Library offline — connect Google Drive in Settings (or turn on Quest over Wi-Fi on the Mac)';
      menu.setStatus(msg); menu.toast(msg, true);
    } else menu.setStatus('');
  }
  // Quest Browser can hand a page a session after a navigation / reload (no gesture needed)
  if (navigator.xr?.addEventListener) navigator.xr.addEventListener('sessiongranted', () => { if (!session) enter(true); });

  // ?vr=1 (the Quest app) or coming back from a room-style reload: try to go straight in.
  // main.js calls this as soon as the module loads, while the launch's user activation is still fresh.
  async function boot() {
    const want = new URLSearchParams(location.search).get('vr') === '1' || !!sessionStorage.getItem(REENTER);
    if (!want || !navigator.xr) return;
    const ok = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
    if (!ok) return;
    if (btn) { btn.hidden = false; btn.textContent = sessionStorage.getItem(REENTER) ? 'Back to VR' : 'Enter VR'; }
    await enter(true); // fails without a user gesture in a plain browser tab: the button stays up
  }

  return {
    get on() { return on; },
    get target() { return target; }, pointing,
    /** Hands for the other player to see: l, r (and n: the gun, g: which hand has it, d: where it's aimed). */
    handPoses(pack) {
      const out = {}, p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      for (const h of hands) { if (!h.src) continue; h.grip.matrixWorld.decompose(p, q, s); out[h.hand === 'left' ? 'l' : 'r'] = pack(p, q);
        if (prop?.group.visible && h.model && !h.model.visible || (prop?.group.visible && !h.model && h.gunPoint)) { out.n = pack(prop.group.position, prop.group.quaternion); out.g = h.hand === 'left' ? 'l' : 'r'; }
        if (h.gunPoint) out.d = h.gunPoint.toArray().map((n) => +n.toFixed(3)); }
      return out;
    },
    get menu() { return menu; }, ensureMenu, showControls, update, attach, drop: (item) => drop(item), boot, enter, webFocus,
    libraryReady: () => { libKnown = true; libStatus(); },
    exit: () => session?.end(),
    setComfort: (k, v) => setComfort(k, v),
    markReenter: () => sessionStorage.setItem(REENTER, '1'),
  };
}
