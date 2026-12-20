// Two players in one room (helper/party.js passes the messages). Player 2 opens the same address, pairs with the same
// code and joins. You see each other's headset and hands, whatever one of you moves moves for both, and a game one of
// you starts is played by both: whoever started it is player 1.
import * as THREE from 'three';
import * as M from './models.js';
import * as LG from './lightgun.js';

const KEY = 'retroden.me', JOIN = 'retroden.join';
const store = (k, v) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch {} };
const stored = (k) => { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch { return null; } };
/** The room of the player you joined, while you're their guest (joining can mean loading another room). */
export const joinedRoom = () => stored(JOIN)?.room;

export const COLORS = [['Auto', 0], ['Blue', 0x2a8fff], ['Orange', 0xff7a2a], ['Green', 0x35c46a], ['Pink', 0xff5aa8], ['Purple', 0x9a5cff], ['Yellow', 0xf2c230], ['Red', 0xe23b3b]];
export function deviceName() {
  const u = navigator.userAgent, q = /Quest(?: Pro| \d\w*)?/.exec(u);
  return q ? q[0] : /OculusBrowser/.test(u) ? 'Quest' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows PC' : /Android/.test(u) ? 'Android' : 'Computer';
}

// ---------------------------------------------------------------- what the other player looks like
function makeAvatar(scene, color, name) {
  const group = new THREE.Group(), head = new THREE.Group(), shell = M.mat(0xe8e6ea, { roughness: 0.5 }), dark = M.mat(0x15161a, { roughness: 0.25 }), tint = M.mat(color, { roughness: 0.5, emissive: color, emissiveIntensity: 0.35 });
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.095, 24, 18), tint); skull.scale.set(0.92, 1.15, 1.02); skull.position.z = 0.06; head.add(skull);
  M.rbox(0.185, 0.1, 0.085, 0.025, shell, 0, 0.005, -0.045, head); M.rbox(0.165, 0.08, 0.01, 0.01, dark, 0, 0.005, -0.088, head);
  for (const x of [-0.045, 0.045]) M.rbox(0.012, 0.045, 0.004, 0.003, tint, x, 0.005, -0.094, head);
  M.box(0.2, 0.025, 0.16, dark, 0, 0.01, 0.06, head);
  const hand = (side) => { const g = new THREE.Group(); M.rbox(0.034, 0.034, 0.1, 0.014, shell, 0, 0, 0.02, g); M.rbox(0.052, 0.018, 0.052, 0.008, dark, side * 0.004, 0.02, -0.035, g); M.rbox(0.014, 0.008, 0.014, 0.003, tint, side * 0.004, 0.032, -0.035, g); g.visible = false; return g; };
  const hands = [hand(-1), hand(1)], gun = LG.makeLightGun(color); LG.poseGun(gun, true); gun.group.visible = false;
  const tagTex = M.canvasTex(512, 128, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(5,4,7,0.8)'; g.beginPath(); g.roundRect ? g.roundRect(6, 20, w - 12, 88, 30) : g.rect(6, 20, w - 12, 88); g.fill(); g.fillStyle = '#' + new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.25).getHexString(); g.font = '700 50px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, w / 2, 66, w - 50); }, 'tag-' + color + name);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthWrite: false })); tag.scale.set(0.34, 0.085, 1);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), new THREE.MeshBasicMaterial({ color: 0x37a0ff, depthTest: false })); dot.renderOrder = 8; dot.visible = false;
  group.add(head, ...hands, gun.group, tag, dot); group.visible = false; group.userData.noBake = group.userData.noMirror = true; scene.add(group);
  group.traverse((o) => { o.raycast = () => {}; }); // rays go through the other player
  const want = new Map(), parts = { h: head, l: hands[0], r: hands[1], n: gun.group };
  return {
    group, head,
    pose(p) {
      for (const k in parts) { const v = p[k]; if (!v) { want.delete(k); if (k !== 'h') parts[k].visible = false; continue; } const first = !want.has(k); want.set(k, v); if (first) { parts[k].position.fromArray(v); parts[k].quaternion.fromArray(v, 3); } if (k !== 'h') parts[k].visible = true; }
      if (p.n) hands[p.g === 'l' ? 0 : 1].visible = false; // that hand has the gun
      dot.visible = !!p.d; if (p.d) dot.position.fromArray(p.d);
    },
    update(k, eye, seen) {
      group.visible = seen && want.has('h'); if (!group.visible) return;
      for (const [n, v] of want) { parts[n].position.lerp(_v.fromArray(v), k); parts[n].quaternion.slerp(_q.fromArray(v, 3), k); }
      tag.position.copy(head.position); tag.position.y += 0.22;
      head.visible = tag.visible = head.position.distanceTo(eye) > 0.3; // standing in the same spot: don't look at the inside of a head
    },
    dispose() { scene.remove(group); group.traverse((o) => { if (o.isMesh) o.geometry.dispose?.(); }); },
  };
}
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
const pack = (p, q) => [p.x, p.y, p.z].map((n) => +n.toFixed(3)).concat([q.x, q.y, q.z, q.w].map((n) => +n.toFixed(4)));

// ---------------------------------------------------------------- the connection and the shared room
/**
 * room: { scene, camera, id(), has(id), keys(), itemsNow() → [key, record or null (in its usual place) or undefined (leave it alone)],
 *         apply(records), held(), peerHold(key, pose), peerDrop(), hands() → { l, r, n (gun), g, d (aim dot) }, reload() }
 */
export function createTogether({ helper, me: myself, room, toast, onChange, onMessage, onBinary }) {
  let ws = null, tries = 0, on = false, me = null, peer = null, guest = false, visited = false, away = false, inside = false, vr = false, wantJoin = null;
  let avatar = null, lastPose = 0, poseT = 0, syncT = 0, holding = null, askAll = false;
  const sent = new Map(); // item key → its record as both sides know it
  let key = stored(KEY); if (!key) { key = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); store(KEY, key); }

  const raw = (s) => { if (ws?.readyState === 1) ws.send(s); };
  const tell = (o) => raw(JSON.stringify(o));
  const send = (o) => { if (peer) raw('>' + JSON.stringify(o)); };

  function connect() {
    if (!on || ws) return;
    const s = ws = new WebSocket(helper.base.replace(/^http/, 'ws') + '/api/party'); s.binaryType = 'arraybuffer';
    s.onopen = () => { tries = 0; tell({ t: 'hello', key, ...myself(), room: room.id(), vr, inside }); };
    s.onmessage = (e) => { if (ws !== s) return; if (typeof e.data !== 'string') return void (peer && onBinary(new Uint8Array(e.data))); let o; try { o = JSON.parse(e.data); } catch { return; } got(o); };
    s.onclose = () => { if (ws === s) ws = null; if (on) setTimeout(connect, Math.min(8000, 700 * 2 ** tries++)); };
  }
  const look = (p) => p.name + p.color;
  function dress() { avatar?.dispose(); avatar = peer ? makeAvatar(room.scene, COLORS[peer.color]?.[1] || (guest ? 0xff7a2a : 0x2a8fff), peer.name) : null; lastPose = 0; }
  function setPeer(p, isGuest) {
    const was = peer; peer = p; guest = !!p && isGuest; visited ||= guest; away = false; lastPose = 0;
    if (was?.id !== p?.id) dress();
    if (!p) { sent.clear(); room.peerDrop(); store(JOIN, null); }
    onChange({ peer, guest, was });
  }
  function got(o) {
    switch (o.t) {
      case 'you': // connected, or back after a break
        me = o.id;
        if (o.peer) { setPeer(o.peer, o.guest); start(); } else { if (peer) setPeer(null); if (wantJoin) tell({ t: 'join', to: wantJoin }); else if (stored(JOIN)) tell({ t: 'join', to: stored(JOIN).id }); }
        break;
      case 'join':
        wantJoin = null;
        if (o.error) { store(JOIN, null); toast(o.error, true, 6000); onChange({ peer, guest }); break; }
        setPeer(o.peer, true); toast(`You joined ${o.peer.name}. Whoever starts a game is player 1.`, false, 6000); start();
        break;
      case 'joined': setPeer(o.peer, false); toast(`${o.peer.name} joined your room as a second player.`, false, 6000); start(); break;
      case 'card': { const was = peer; peer = o.peer; if (was && look(was) !== look(peer)) dress(); onChange({ peer, guest, was }); break; }
      case 'back': { const p = o.peer, was = peer; peer = p; if (was && look(was) !== look(p)) dress(); away = false; onChange({ peer, guest, back: true }); start(); break; }
      case 'away': away = true; break;
      case 'gone': { const g = guest; setPeer(null); toast(g ? `${o.name} left. You're on your own in this room now.` : `${o.name} left.`, false, 5000); break; }
      // ---- from the other player
      case 'all?': sent.clear(); flushItems(true); break;
      case 'all': applyAll(o.items); break;
      case 'items': flushItems(); accept(o.items); break; // (what I moved myself goes out first)
      case 'pose': lastPose = performance.now(); avatar?.pose(o); if (o.k) { room.peerHold(o.k, o.o); } else room.peerDrop(); break;
      default: onMessage(o);
    }
  }
  function start() { // the guest takes over the host's room as it is
    if (!guest) return;
    if (peer.room !== room.id() && !room.has(peer.room)) { const n = peer.name; tell({ t: 'leave' }); setPeer(null); return toast(`${n} is in a room this device doesn't have.`, true, 8000); }
    if (peer.room !== room.id()) { store(JOIN, { id: peer.id, room: peer.room }); return room.reload(); }
    store(JOIN, { id: peer.id, room: peer.room }); askAll = true; send({ t: 'all?' });
  }
  function flushItems(all = false) {
    if (guest && askAll) return; // nothing goes out before the host's room has come in
    const out = [];
    for (const [k, r] of room.itemsNow()) {
      if (r === undefined) continue;
      const s = r ? JSON.stringify(r) : '';
      if (sent.get(k) === s || (!sent.has(k) && !r && !all)) { if (!sent.has(k)) sent.set(k, s); continue; }
      sent.set(k, s); if (r || !all) out.push(r || { key: k, home: 1 });
    }
    if (all) return send({ t: 'all', items: out });
    const now = new Set(room.keys()); for (const k of [...sent.keys()]) if (!now.has(k)) { sent.delete(k); out.push({ key: k, gone: 1 }); }
    if (out.length) send({ t: 'items', items: out });
  }
  const known = () => { sent.clear(); for (const [k, r] of room.itemsNow()) if (r !== undefined) sent.set(k, r ? JSON.stringify(r) : ''); };
  let queue = Promise.resolve();
  const accept = (items) => { queue = queue.then(() => room.apply(items)).then(() => { for (const [k, r] of room.itemsNow()) if (r !== undefined) sent.set(k, r ? JSON.stringify(r) : ''); }).catch((e) => console.warn('[together]', e)); return queue; };
  function applyAll(items) {
    const has = new Set(items.map((i) => i.key));
    for (const [k, r] of room.itemsNow()) if (r && !has.has(k) && r.kind === 'cart') items.push({ key: k, home: 1 });
    queue = queue.then(() => room.apply(items)).then(() => { askAll = false; known(); }).catch((e) => { askAll = false; console.warn('[together]', e); });
  }

  return {
    get peer() { return peer && !away ? peer : null; }, get paired() { return !!peer; }, get guest() { return guest; },
    /** This page has shown somebody else's room, so it must never be saved as yours. */
    get visited() { return visited; }, get id() { return me; },
    /** Where the other player's head is, or null. */
    get head() { return peer && avatar?.group.visible ? avatar.head.position : null; },
    start() { if (on) return; on = true; connect(); },
    /** You're in the room (others can join you), in VR or not. */
    enter(o) { if (o.inside !== undefined) inside = o.inside; if (o.vr !== undefined) vr = o.vr; tell({ t: 'me', inside, vr, room: room.id() }); },
    /** Your name or colour changed. */
    rename() { tell({ t: 'me', ...myself() }); },
    join(p) { if (!room.has(p.room)) return toast(`${p.name} is in a room this device doesn't have.`, true, 8000); if (p.room !== room.id()) { store(JOIN, { id: p.id, room: p.room }); return room.reload(); } wantJoin = p.id; if (me) tell({ t: 'join', to: p.id }); },
    leave() { tell({ t: 'leave' }); const g = guest; setPeer(null); return g; },
    list: () => helper.get('/api/party').then((r) => r.players.filter((p) => p.id !== me && !p.full)).catch(() => []),
    send, sendBinary(b) { if (peer && !away && ws?.readyState === 1 && (b[0] !== 1 || ws.bufferedAmount < 150000)) { ws.send(b); return true; } return false; },
    /** This item has to be sent again, even if it ends up where it was. */
    touch(k) { sent.delete(k); },
    update(dt, now) {
      if (!peer) return;
      avatar?.update(1 - Math.exp(-dt * 16), room.camera.position, !away && lastPose > 0 && now - lastPose < 3000);
      if (away) return;
      if ((poseT += dt) > 0.05) {
        poseT = 0; room.camera.getWorldPosition(_v); room.camera.getWorldQuaternion(_q);
        const p = { t: 'pose', h: pack(_v, _q), ...room.hands() }, it = room.held();
        if (it) { it.group.getWorldPosition(_v); it.group.getWorldQuaternion(_q); p.k = it.key; p.o = pack(_v, _q); if (holding !== it.key) sent.delete(it.key); }
        holding = it?.key || null; send(p);
      }
      if ((syncT += dt) > 0.2) { syncT = 0; flushItems(); }
    },
    pack,
  };
}
