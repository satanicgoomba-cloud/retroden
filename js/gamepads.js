// Bluetooth and USB controllers, read here for the whole room. In the headset the cores can't read them on their own
// (and Dolphin on the Mac never can), so their buttons are passed to the game you're playing, the first controller as
// player 1, the next as player 2… On a monitor the browser cores still read controllers themselves, as before.
// In a light gun game the stick moves the aim and the right trigger shoots, if you'd rather not use the gun.
const BUTTONS = [0, 8, 1, 9, 10, 11, 12, 13, 2, 3, 14, 15, 4, 5, 6, 7]; // standard controller button → libretro pad
const WII = [8, 0, null, 0, null, null, null, null, 2, 3, null, null, 4, 5, 6, 7]; // south: the Wii's A, east or north: skip
const DEAD = 0.18;

/** target(): { emu, system } of the game being played, or null. remote(emu): true when the game can't read pads itself. */
export function createGamepads({ target, remote, onConnect, onStandUp }) {
  const sent = new Map(); // 'player:index' → value
  let cur = null, both = 0;
  const aims = new WeakMap(); // emu → { x, y } while a controller has the aim
  const isPad = (p) => p && p.connected !== false && p.mapping !== 'xr-standard' && !/oculus|meta quest|touch (pro|plus)|hand tracking/i.test(p.id); // not the headset's own controllers
  const list = () => { try { return [...navigator.getGamepads()].filter(isPad).slice(0, 4); } catch { return []; } };
  const set = (player, index, v) => { const k = player + ':' + index; if ((sent.get(k) || 0) === v) return; sent.set(k, v); cur.input(index, v, player); };
  function release() { if (cur) for (const [k, v] of sent) if (v) { const [p, i] = k.split(':'); cur.input(+i, 0, +p); } if (cur && aims.get(cur)?.pull) cur.aim(aims.get(cur).x, aims.get(cur).y, false); sent.clear(); cur = null; both = 0; }

  addEventListener('gamepadconnected', (e) => { if (isPad(e.gamepad)) onConnect?.(e.gamepad.id.replace(/\s*\(.*$/, '').trim() || 'Controller'); });

  function update(dt) {
    const pads = list(), t = pads.length ? target() : null;
    if (!t || !remote(t.emu)) { if (cur) release(); return; }
    if (cur !== t.emu) { release(); cur = t.emu; cur.resumeAudio?.(); }
    const gun = !!cur.gun, map = cur.gun === 'wii' ? WII : BUTTONS;
    let stand = false;
    pads.forEach((p, player) => {
      const ax = (i) => { const v = p.axes[i] || 0; return Math.abs(v) < DEAD ? 0 : Math.max(-1, Math.min(1, v)); };
      const btn = (i) => (p.buttons[i]?.pressed || p.buttons[i]?.value > 0.5 ? 1 : 0);
      const want = new Map();
      map.forEach((to, i) => { if (to !== null && !(gun && player === 0 && i === 7)) want.set(to, (want.get(to) || 0) | btn(i)); });
      const pair = (a, pos, neg) => { const v = Math.round(Math.abs(ax(a)) * 24) / 24 * 0x7fff | 0; want.set(pos, ax(a) > 0 ? v : 0); want.set(neg, ax(a) < 0 ? v : 0); };
      if (gun && player === 0) steer(p, ax, btn, dt);
      else if (t.system === 'n64') { pair(0, 16, 17); pair(1, 18, 19); pair(2, 20, 21); pair(3, 22, 23); }
      else { // the left stick also works as the d-pad
        if (ax(0) > 0.5) want.set(7, 1); if (ax(0) < -0.5) want.set(6, 1); if (ax(1) > 0.5) want.set(5, 1); if (ax(1) < -0.5) want.set(4, 1);
        pair(0, 16, 17); pair(1, 18, 19); pair(2, 20, 21); pair(3, 22, 23);
      }
      for (const [i, v] of want) set(player, i, v);
      if (btn(8) && btn(9)) stand = true;
    });
    both = stand ? both + dt : 0;
    if (both > 0.7) { release(); onStandUp?.(); }
  }
  function steer(p, ax, btn, dt) {
    const x = ax(0) || ax(2), y = ax(1) || ax(3), pull = !!btn(7), off = !!(btn(6) || btn(2)); // left trigger or west: point away (reload)
    let a = aims.get(cur);
    if (!a && (x || y || pull || off)) aims.set(cur, a = { x: 0.5, y: 0.5, pull: false });
    if (!a) return;
    const sp = (v) => v * (0.35 + Math.abs(v) * 0.75) * dt; // gentle near the middle of the stick
    a.x = Math.max(0.01, Math.min(0.99, a.x + sp(x))); a.y = Math.max(0.01, Math.min(0.99, a.y + sp(y) * 1.2));
    if (off) { if (cur.aimOff) cur.aimOff(); else cur.aim(-0.05, a.y, pull); a.pull = false; a.off = true; return; }
    if (x || y || pull !== a.pull || a.off) { a.off = false; a.pull = pull; cur.aim(a.x, a.y, pull); }
  }
  return { update, release, list, aimOf: (emu) => aims.get(emu) || null, dropAim: (emu) => aims.delete(emu) };
}
