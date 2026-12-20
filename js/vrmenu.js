// RetroDen VR menu: canvas-textured panels driven by controller rays (WebXR).
// Same approach as Slicewave's ui3d.js / menu3d.js: draw on a <canvas>, register
// clickable rects while drawing, raycast the panel mesh, map the hit UV to a rect.
//
// createVRMenu({ THREE, renderer, scene, camera, data }) -> {
//   open(), close(), toggle(), isOpen(), update(dt, controllers), handleSelect(i) -> bool,
//   toast(text, err), setStatus(text), dispose(), isHovering(i) -> bool (extra) }
//
// Layout is written in "logical" pixels at 600 px per metre (so a 28 px font is ~4.7 cm
// tall); the canvases are rendered at RES x that for crisp text in the headset.

const PPM = 600;      // logical px per metre
const RES = 2;        // canvas oversampling
const FONT = (w, s) => `${w} ${s}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const C = {
  bg: 'rgba(5,4,7,0.94)', panel: 'rgba(24,21,31,0.96)', line: 'rgba(255,176,0,0.28)',
  text: '#ece6f5', mute: '#9a90ab', amber: '#ffb000', cyan: '#37c6ff', red: '#ff5a5a', green: '#4dff6a',
  hov: 'rgba(55,198,255,0.18)', sel: 'rgba(255,176,0,0.22)', row: 'rgba(255,255,255,0.05)',
};
const TOAST_LIFE = 4, TOAST_ERR_LIFE = 6, TOAST_FADE = 0.6, TOAST_MAX = 3;

function rr(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else { g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
}
function fitText(g, text, maxW) {
  text = String(text ?? '');
  if (g.measureText(text).width <= maxW) return text;
  while (text.length > 1 && g.measureText(text + '…').width > maxW) text = text.slice(0, -1);
  return text + '…';
}
/** Word-wrap into at most maxLines lines (last one ellipsised). */
function wrapLines(g, text, maxW, maxLines) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean), lines = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const t = cur ? cur + ' ' + words[i] : words[i];
    if (g.measureText(t).width <= maxW || !cur) { cur = t; continue; }
    lines.push(cur); cur = words[i];
    if (lines.length === maxLines - 1) { cur = words.slice(i).join(' '); break; }
  }
  if (cur) lines.push(cur);
  if (lines.length) lines[lines.length - 1] = fitText(g, lines[lines.length - 1], maxW);
  return lines.slice(0, maxLines);
}
function pulse(gp, s, ms) { try { gp?.hapticActuators?.[0]?.pulse?.(s, ms); } catch { /* not supported */ } }

export function createVRMenu({ THREE, renderer, scene, camera, data }) {
  /* ---------------- canvas panel ---------------- */
  class Panel {
    constructor(w, h, order) {
      this.w = w; this.h = h;
      this.W = Math.round(w * PPM); this.H = Math.round(h * PPM);
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.W * RES; this.canvas.height = this.H * RES;
      this.g = this.canvas.getContext('2d');
      this.tex = new THREE.CanvasTexture(this.canvas);
      this.tex.colorSpace = THREE.SRGBColorSpace;
      this.tex.anisotropy = Math.min(8, renderer.capabilities?.getMaxAnisotropy?.() || 4);
      this.mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, fog: false, depthWrite: false, depthTest: false, toneMapped: false });
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.mat);
      this.mesh.renderOrder = order; this.mesh.frustumCulled = false;
      this.mesh.visible = false; this.mesh.name = 'vrmenu-panel';
      this.buttons = []; this.draw = null;
      scene.add(this.mesh);
    }
    redraw(hover) {
      const g = this.g;
      g.setTransform(RES, 0, 0, RES, 0, 0);
      g.clearRect(0, 0, this.W, this.H);
      this.buttons = []; this.hover = hover || new Set();
      if (this.draw) this.draw(g, this);
      this.tex.needsUpdate = true;
    }
    /** Register + draw a button. style: 'ghost' | 'primary' | 'tab' | 'chip' | 'opt' | 'row' (row = hit area only). */
    button(id, x, y, w, h, label, fn, { style = 'ghost', selected = false, size = 28, color } = {}) {
      const g = this.g, hov = this.hover.has(id);
      this.buttons.push({ id, x, y, w, h, fn });
      if (style === 'row') return hov;
      const r = style === 'chip' ? h / 2 : Math.min(14, h / 2);
      rr(g, x, y, w, h, r);
      g.fillStyle = style === 'primary' ? (color || C.amber) : selected ? C.sel : hov ? C.hov : 'rgba(255,255,255,0.07)';
      g.fill();
      if (selected || hov || style === 'primary') {
        g.strokeStyle = style === 'primary' ? (hov ? '#fff' : 'rgba(0,0,0,0)') : selected ? C.amber : C.cyan;
        g.lineWidth = 3; g.stroke();
      }
      g.fillStyle = style === 'primary' ? '#050407' : selected ? C.amber : C.text;
      g.font = FONT(style === 'primary' || style === 'tab' || selected ? 800 : 600, size);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(fitText(g, label, w - 14), x + w / 2, y + h / 2 + 1);
      return hov;
    }
    hitAt(uv) {
      const px = uv.x * this.W, py = (1 - uv.y) * this.H;
      for (let i = this.buttons.length - 1; i >= 0; i--) {
        const b = this.buttons[i];
        if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return b;
      }
      return null;
    }
    dispose() { scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mat.dispose(); this.tex.dispose(); }
  }

  /* ---------------- state ---------------- */
  const menu = new Panel(1.0, 0.9, 1000);
  const toastPanel = new Panel(0.9, 0.44, 1001);
  const kb = new Panel(1.0, 0.44, 1001); // keyboard for web pages on the TVs
  const cardPanel = new Panel(0.74, 0.56, 1001); cardPanel.mat.opacity = 0; // which button does what, when a game starts
  let card = null; // { title, rows, age, life }
  let kbOn = null, kbShift = false, kbSym = false, kbHover = new Set();
  let open_ = false, tab = 'games', status = '', sysFilter = '', chipOff = 0, refreshT = 0;
  const scroll = { games: 0, live: 0, room: 0, web: 0, save: 0, status: 0 };
  let hoverIds = new Set();
  const toasts = [];

  // per-controller ray state (laser segment + dot drawn only while a ray hits the menu)
  const rays = new Map(); // index -> { line, dot, hit, lastId, gamepad }
  const raycaster = new THREE.Raycaster();
  function rayState(index) {
    let st = rays.get(index);
    if (st) return st;
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: index ? 0x37c6ff : 0xffb000, transparent: true, opacity: 0.9, depthTest: false }));
    line.renderOrder = 1002; line.frustumCulled = false; line.visible = false;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
    dot.renderOrder = 1003; dot.visible = false;
    scene.add(line, dot);
    st = { line, dot, hit: null, lastId: null, gamepad: null };
    rays.set(index, st);
    return st;
  }
  function hideRays() { for (const st of rays.values()) { st.line.visible = st.dot.visible = false; st.hit = null; st.lastId = null; } }

  const safe = (fn, fallback) => { try { return fn(); } catch (e) { console.warn('[vrmenu]', e); return fallback; } };
  const head = () => {
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    camera.getWorldPosition(p); camera.getWorldQuaternion(q);
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q); f.y = 0;
    if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
    f.normalize();
    return { p, q, f };
  };

  /* ---------------- drawing ---------------- */
  const TABS = [['games', 'Games'], ['live', 'Live TV'], ['web', 'Web'], ['room', 'Room'], ['comfort', 'Options'], ['exit', 'Exit VR']];
  const tabs = () => { const t = safe(() => data.game?.(), null) ? [['save', 'Save'], ...TABS.filter(([id]) => id !== 'web')] : TABS; if (tab !== 'status' && !t.some(([id]) => id === tab)) tab = 'games'; return t; }; // while a game is on, its Save tab takes the Web tab's place
  const LIST_ROWS = 5, ROW_H = 66, totals = {};

  function frame(g, p) {
    rr(g, 2, 2, p.W - 4, p.H - 4, 22); g.fillStyle = C.bg; g.fill();
    g.strokeStyle = C.line; g.lineWidth = 3; g.stroke();
    // faint scanlines for the CRT feel
    g.fillStyle = 'rgba(255,255,255,0.018)';
    for (let y = 6; y < p.H - 6; y += 4) g.fillRect(8, y, p.W - 16, 1);
  }

  function drawTabs(g, p) {
    const TABS = tabs();
    let size = 28; const wide = () => { g.font = FONT(800, size); return TABS.reduce((n, [, l]) => n + g.measureText(l).width + 16, 0) + 16 + 6 * (TABS.length - 1); };
    while (wide() > p.W && size > 18) size--;
    const pad = 8, gap = 6, avail = p.W - pad * 2 - gap * (TABS.length - 1);
    const ws = TABS.map(([, l]) => g.measureText(l).width + 16);
    const extra = Math.max(0, (avail - ws.reduce((a, b) => a + b, 0)) / TABS.length);
    let x = pad;
    TABS.forEach(([id, label], i) => {
      const w = ws[i] + extra;
      p.button('tab:' + id, x, 8, w, 52, label, () => { tab = id; redraw(); }, { style: 'tab', selected: tab === id, size });
      x += w + gap;
    });
  }

  function drawFooter(g, p, text, list) {
    const y0 = 470;
    g.fillStyle = 'rgba(255,176,0,0.25)'; g.fillRect(16, y0 - 6, p.W - 32, 2);
    const hasArrows = !!list && list.total > list.rows;
    const tw = p.W - 32 - (hasArrows ? 128 : 0);
    g.font = FONT(600, 28); g.textAlign = 'left'; g.textBaseline = 'top';
    const lines = status ? wrapLines(g, status, tw, 2) : wrapLines(g, text || '', tw, 2);
    g.fillStyle = status ? C.amber : C.mute;
    lines.forEach((l, i) => g.fillText(l, 18, y0 + 2 + i * 32));
    if (lines.length < 2) { const now = safe(() => data.clock?.(), ''); if (now) { g.fillStyle = C.mute; g.font = FONT(600, 24); g.fillText(now, 18, y0 + 38); } }
    if (hasArrows) {
      p.button('up', p.W - 128, y0 + 4, 56, 56, '▲', () => scrollBy(list.key, -(list.rows - 1), list.total, list.rows), { size: 28 });
      p.button('down', p.W - 66, y0 + 4, 56, 56, '▼', () => scrollBy(list.key, list.rows - 1, list.total, list.rows), { size: 28 });
    }
  }

  function scrollBy(key, d, total, rows) {
    const max = Math.max(0, total - rows);
    const next = Math.min(max, Math.max(0, scroll[key] + d));
    const changed = Math.floor(next) !== Math.floor(scroll[key]);
    scroll[key] = next;
    if (changed) redraw();
  }

  const GUNS = '*guns', FAVS = '*favs', RECENT = '*recent', DICE = '*dice'; // not systems
  let query = '', kbMine = false;
  function gameList() {
    const all = safe(() => data.games() || [], []);
    const systems = [...new Set(all.map((c) => c.system))];
    if (sysFilter && sysFilter[0] !== '*' && !systems.includes(sysFilter)) sysFilter = '';
    const guns = all.filter((c) => data.isGunGame?.(c));
    let list = sysFilter === GUNS ? guns : sysFilter === FAVS ? all.filter((c) => data.isFav(c)) : sysFilter === RECENT ? safe(() => data.recent(), []) : sysFilter ? all.filter((c) => c.system === sysFilter) : all;
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) list = list.filter((c) => { const n = (c.game?.name || '').toLowerCase(); return words.every((w) => n.includes(w)); });
    let lately = 0; // All, not searching: the last 5 you played come first
    if (!sysFilter && !words.length) { const r = safe(() => data.recent(), []).slice(0, 5); if (r.length) { const k = new Set(r.map((c) => c.key)); list = [...r, ...list.filter((c) => !k.has(c.key))]; lately = r.length; } }
    return { all, systems, list, guns, lately };
  }

  function drawGames(g, p) {
    const { all, systems, list, guns, lately } = gameList();
    // system chips (paged with ‹ ›)
    const chips = [['*find', query ? `“${query}”` : 'Search'], ['', 'All'], [RECENT, 'Recent'], [FAVS, '★'], ...(list.length > 1 ? [[DICE, '🎲']] : []), ...(guns.length ? [[GUNS, 'Light gun']] : []), ...systems.map((s) => [s, safe(() => data.systemLabel(s), s) || s])];
    chipOff = Math.min(chipOff, Math.max(0, chips.length - 1));
    g.font = FONT(600, 28);
    const cy = 70, ch = 46, left = 16 + 46, right = p.W - 16 - 46;
    let x = left, shown = 0;
    for (let i = chipOff; i < chips.length; i++) {
      const [sys, label] = chips[i];
      const w = Math.min(260, g.measureText(label).width + 30);
      if (x + w > right && shown) break;
      p.button('chip:' + sys, x, cy, Math.min(w, right - x), ch, label, () => { scroll.games = 0; if (sys === '*find') find(); else if (sys === DICE) { close(); safe(() => data.surprise(list, sysFilter === GUNS)); } else { sysFilter = sys; if (!sys) query = ''; redraw(); } }, { style: 'chip', selected: sys === '*find' ? !!query || kbMine : sysFilter === sys, size: 28 });
      x += w + 6; shown++;
    }
    const moreRight = chipOff + shown < chips.length;
    if (chipOff > 0) p.button('chips:prev', 12, cy, 44, ch, '‹', () => { chipOff = Math.max(0, chipOff - 2); redraw(); }, { size: 32 });
    if (moreRight) p.button('chips:next', p.W - 56, cy, 44, ch, '›', () => { chipOff = Math.min(chips.length - 1, chipOff + 2); redraw(); }, { size: 32 });

    const top = 126;
    const max = Math.max(0, list.length - LIST_ROWS);
    scroll.games = Math.min(scroll.games, max);
    const first = Math.floor(scroll.games);
    if (!list.length) {
      g.fillStyle = C.mute; g.font = FONT(600, 28); g.textAlign = 'left'; g.textBaseline = 'top';
      const msg = all.length ? (query ? `Nothing here called “${query}”.` : sysFilter === FAVS ? 'No favourites yet. The star next to a game adds it.' : sysFilter === RECENT ? 'Games you play show up here.' : 'No games for this system.') : (status || 'No games yet. Your library loads from the RetroDen helper.');
      wrapLines(g, msg, p.W - 64, 6).forEach((l, i) => g.fillText(l, 32, top + 16 + i * 36));
    }
    for (let i = 0; i < LIST_ROWS; i++) {
      const idx = first + i, cart = list[idx];
      if (!cart) break;
      const y = top + i * ROW_H, rowW = p.W - 32;
      rr(g, 16, y, rowW, ROW_H - 6, 12);
      const rowHov = hoverIds.has('take:' + cart.key) || hoverIds.has('play:' + cart.key);
      g.fillStyle = rowHov ? 'rgba(55,198,255,0.10)' : C.row; g.fill();
      const btnW = 84, bx = p.W - 16 - 8 - btnW * 2 - 8, fav = !!safe(() => data.isFav(cart));
      p.button('fav:' + cart.key, bx - 58, y + 6, 50, ROW_H - 18, fav ? '★' : '☆', () => { safe(() => data.toggleFav(cart)); redraw(); }, { size: 32, selected: fav });
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillStyle = C.text; g.font = FONT(700, 28);
      g.fillText(fitText(g, cart.game?.name || cart.key, bx - 92), 28, y + 1);
      g.fillStyle = C.cyan; g.font = FONT(500, 26);
      const played = safe(() => data.played?.(cart), '');
      g.fillText(fitText(g, (idx < lately ? '↺ Recently played · ' : '') + (safe(() => data.systemLabel(cart.system), cart.system) || cart.system) + (played ? ` · ${played} played` : ''), bx - 92), 28, y + 31);
      p.button('take:' + cart.key, bx, y + 6, btnW, ROW_H - 18, 'Take', () => { close(); safe(() => data.takeGame(cart)); }, { size: 28 });
      p.button('play:' + cart.key, bx + btnW + 8, y + 6, btnW, ROW_H - 18, 'Play', () => { close(); safe(() => data.playGame(cart, sysFilter === GUNS)); }, { style: 'primary', size: 28 });
    }
    const range = list.length ? `${first + 1}–${Math.min(list.length, first + LIST_ROWS)} of ${list.length}` : '';
    drawFooter(g, p, list.length > LIST_ROWS ? `${range} · right stick ↕ scrolls` : range ? `${range} · Take = into your hand` : '', { key: 'games', total: list.length, rows: LIST_ROWS });
  }

  /** Typing for the menu itself: search, your name. */
  function type(get, set) {
    const put = (v) => { set(v); redraw(); };
    keyboard({ key: (k) => { if (k === 'Enter') keyboard(null); else if (k === 'Backspace') put(get().slice(0, -1)); else if (k.length === 1) put((get() + k).slice(0, 24)); }, text: (t) => put((get() + t).slice(0, 24)), close: () => keyboard(null) }, true);
  }
  const find = () => { if (kbMine) return keyboard(null); query = ''; sysFilter = ''; type(() => query, (v) => { query = v; scroll.games = 0; }); redraw(); };

  /** Generic single-label list (Live TV, Room). items: [{ label, sub?, active?, fn }] */
  function drawList(g, p, key, items, emptyMsg, footer) {
    const top = 70, rows = 6, rh = 64; totals[key] = items.length;
    const max = Math.max(0, items.length - rows);
    scroll[key] = Math.min(scroll[key], max);
    const first = Math.floor(scroll[key]);
    if (!items.length) {
      g.fillStyle = C.mute; g.font = FONT(600, 28); g.textAlign = 'left'; g.textBaseline = 'top';
      wrapLines(g, emptyMsg, p.W - 64, 6).forEach((l, i) => g.fillText(l, 32, top + 16 + i * 36));
    }
    for (let i = 0; i < rows; i++) {
      const idx = first + i, it = items[idx];
      if (!it) break;
      const y = top + i * rh, id = `${key}:${idx}`;
      const hov = p.button(id, 16, y, p.W - 32, rh - 6, '', it.fn, { style: 'row' });
      rr(g, 16, y, p.W - 32, rh - 6, 12);
      g.fillStyle = it.active ? C.sel : hov ? C.hov : C.row; g.fill();
      if (it.active || hov) { g.strokeStyle = it.active ? C.amber : C.cyan; g.lineWidth = 3; g.stroke(); }
      g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillStyle = it.active ? C.amber : C.text; g.font = FONT(700, 30);
      g.font = FONT(600, 28); const rightW = it.sub ? Math.min(p.W * 0.5, g.measureText(it.sub).width + 12) : 20; g.font = FONT(700, 30);
      g.fillText(fitText(g, it.label, p.W - 64 - rightW), 32, y + (rh - 6) / 2 + 1);
      if (it.sub) { g.textAlign = 'right'; g.fillStyle = it.active ? C.amber : C.mute; g.font = FONT(600, 28); g.fillText(it.sub, p.W - 32, y + (rh - 6) / 2 + 1); }
    }
    const range = items.length > rows ? `${first + 1}–${Math.min(items.length, first + rows)} of ${items.length} · right stick ↕ scrolls` : '';
    drawFooter(g, p, footer || range, { key, total: items.length, rows });
  }

  function drawLive(g, p) {
    const chans = safe(() => data.channels() || [], []);
    drawList(g, p, 'live', chans.map((c) => ({ label: c.label, sub: 'Watch', fn: () => { close(); safe(() => c.select()); } })),
      'No live channels yet. Add channels from the Live TV tab on the desktop.', '');
  }

  // web TVs (dial-up modems): bookmarks plus back / forward / hang up for the TV you're at
  function drawWeb(g, p) {
    const w = safe(() => data.web?.(), null);
    if (!w) { drawList(g, p, 'web', [], 'Put a dial-up modem on top of a TV and click it to go online (the browsers run on the Mac).', ''); return; }
    const rows = [
      ...(w.controls || []).map((c) => ({ label: c.label, sub: c.sub || '', fn: () => { if (c.close) close(); safe(() => c.fn()); redraw(); } })),
      ...(w.bookmarks || []).map((b) => ({ label: b.name, sub: 'Open', fn: () => { close(); safe(() => w.open(b.url)); } })),
    ];
    drawList(g, p, 'web', rows, '', w.note || '');
  }

  function drawSave(g, p) {
    const s = safe(() => data.game(), null); if (!s) return;
    drawList(g, p, 'save', s.rows.map((r) => ({ label: r.label, sub: r.sub, fn: () => { close(); safe(() => r.fn()); } })), '', `${s.name}. ${s.note}`);
  }

  function drawRoom(g, p) {
    const styles = safe(() => data.roomStyles() || [], []), players = safe(() => data.players?.() || [], []);
    const rows = safe(() => data.roomRows?.() || [], []).map((r) => ({ label: r.label, sub: r.sub, fn: () => { if (r.type) return type(r.type.get, r.type.set); if (r.close) close(); safe(() => r.fn()); redraw(); } }));
    drawList(g, p, 'room', [...players.map((r) => ({ label: r.label, sub: r.sub, fn: () => { close(); safe(() => r.fn()); } })), ...rows, { label: 'Status', sub: 'Show', fn: () => { tab = 'status'; redraw(); } }, ...styles.map((s) => ({ label: 'Room: ' + s.name, sub: s.active ? '✓ Active' : '', active: !!s.active, fn: () => { if (!s.active) safe(() => data.setRoomStyle(s.id)); } }))],
      'No room styles installed.', 'Changing the room reloads the page. Press "Back to VR" after it loads.');
  }

  function drawStatus(g, p) {
    const rows = safe(() => data.status(), []);
    let y = 78;
    for (const r of rows) {
      const lines = (g.font = FONT(600, 24), wrapLines(g, r.value, p.W - 210, 2)), h = 10 + lines.length * 29; if (y + h > 466) break;
      g.textAlign = 'left'; g.textBaseline = 'top'; g.fillStyle = C.mute; g.font = FONT(600, 24); g.fillText(r.label, 20, y);
      g.fillStyle = r.ok === false ? '#ff9a9a' : r.ok ? C.green : C.text; lines.forEach((l, i) => g.fillText(l, 186, y + i * 29)); y += h;
    }
    p.button('st:back', p.W - 150, 474, 134, 54, 'Back', () => { tab = 'room'; redraw(); }, { size: 28 });
  }

  function drawComfort(g, p) {
    const s = safe(() => data.comfort() || {}, {});
    const rows = [
      ['Turning', 'vrTurn', [['snap', 'Snap'], ['smooth', 'Smooth']]],
      ['Snap angle', 'vrSnapDeg', [[30, '30°'], [45, '45°'], [90, '90°']]],
      ['Move with', 'vrMoveDir', [['head', 'Head'], ['hand', 'Hand']]],
      ['Seated mode', 'vrSeated', [[false, 'Off'], [true, 'On']]],
      ['Picture', 'vrSharp', [[0.8, 'Fast'], [1, 'Normal'], [1.2, 'Sharp']]],
      ['Gun: aim up/down', 'gunPitch', 'step'],
      ['Gun: aim left/right', 'gunYaw', 'step'],
      ['Gun: aiming dot', 'gunDot', [[true, 'On'], [false, 'Off']]],
      ['Gun: vibration', 'gunRumble', [[0, 'Off'], [0.5, 'Soft'], [1, 'Full']]],
    ];
    const top = 68, rh = 44, bw = 92, gap = 6, def = { vrSharp: 1, vrSeated: false, gunDot: true, gunRumble: 1 };
    rows.forEach(([label, key, opts], r) => {
      const y = top + r * rh, dim = key === 'vrSnapDeg' && s.vrTurn === 'smooth';
      rr(g, 16, y, p.W - 32, rh - 5, 10); g.fillStyle = C.row; g.fill();
      g.fillStyle = C.text; g.font = FONT(700, 25); g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(label, 30, y + (rh - 5) / 2 + 1);
      const put = (v) => () => { safe(() => data.setComfort(key, v)); redraw(); };
      if (opts === 'step') { // degrees; up and right are positive
        const v = +s[key] || 0, x = p.W - 24 - 3 * bw - 2 * gap, to = (d) => Math.max(-15, Math.min(15, v + d)), [less, more] = key === 'gunPitch' ? ['▼', '▲'] : ['◀', '▶'];
        p.button(`cf:${key}:-`, x, y + 3, bw, rh - 11, less, put(to(-0.5)), { size: 22 });
        p.button(`cf:${key}:0`, x + bw + gap, y + 3, bw, rh - 11, `${v > 0 ? '+' : ''}${v}°`, put(0), { size: 24 });
        p.button(`cf:${key}:+`, x + 2 * (bw + gap), y + 3, bw, rh - 11, more, put(to(0.5)), { size: 22 });
        return;
      }
      let x = p.W - 24 - opts.length * bw - (opts.length - 1) * gap;
      for (const [val, txt] of opts) {
        p.button(`cf:${key}:${val}`, x, y + 3, bw, rh - 11, txt, put(val), { style: 'opt', selected: (s[key] ?? def[key]) === val || +s[key] === val, size: txt.length > 5 ? 20 : 24 });
        x += bw + gap;
      }
      if (dim) { rr(g, 16, y, p.W - 32, rh - 5, 10); g.fillStyle = 'rgba(5,4,7,0.55)'; g.fill(); }
    });
    drawFooter(g, p, 'Gun lands too low? Press ▲ until the dot sits where you point. The number sets it back to 0.');
  }

  function drawExit(g, p) {
    g.fillStyle = C.text; g.font = FONT(700, 34); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('Leave VR?', p.W / 2, 140);
    g.fillStyle = C.mute; g.font = FONT(500, 28);
    wrapLines(g, 'Takes the headset back to the browser. Your room stays as it is.', p.W - 100, 2).forEach((l, i) => g.fillText(l, p.W / 2, 196 + i * 36));
    p.button('exit', p.W / 2 - 170, 280, 340, 84, 'Exit VR', () => { close(); safe(() => data.exitVR()); }, { style: 'primary', size: 34, color: C.amber });
    p.button('cancel', p.W / 2 - 110, 384, 220, 60, 'Back', () => { tab = 'games'; redraw(); }, { size: 28 });
    const drive = safe(() => data.drive?.(), null); // { label } when the library comes (or could come) from Google Drive
    if (drive) p.button('drive', p.W / 2 - 220, 470, 440, 64, drive.label, () => { close(); safe(() => data.driveLogin()); }, { size: 28 });
    drawFooter(g, p, drive?.note || '');
  }

  menu.draw = (g, p) => {
    frame(g, p);
    drawTabs(g, p);
    if (tab === 'save') return drawSave(g, p);
    if (tab === 'status') return drawStatus(g, p);
    if (tab === 'games') drawGames(g, p);
    else if (tab === 'live') drawLive(g, p);
    else if (tab === 'room') drawRoom(g, p);
    else if (tab === 'web') drawWeb(g, p);
    else if (tab === 'comfort') drawComfort(g, p);
    else drawExit(g, p);
  };
  function redraw() { if (open_) menu.redraw(hoverIds); }

  /* ---------------- toasts ---------------- */
  toastPanel.draw = (g, p) => {
    // newest at the bottom, stacked upward
    g.font = FONT(600, 28);
    let y = p.H - 6;
    for (let i = toasts.length - 1; i >= 0; i--) {
      const t = toasts[i];
      const lines = t.lines || (t.lines = wrapLines(g, t.text, p.W - 56, 2));
      const h = 24 + lines.length * 34;
      y -= h;
      if (y < 0) break;
      g.globalAlpha = t.alpha;
      rr(g, 6, y, p.W - 12, h - 6, 14); g.fillStyle = C.panel; g.fill();
      g.strokeStyle = t.err ? C.red : C.amber; g.lineWidth = 3; g.stroke();
      g.fillStyle = t.err ? '#ffb4b4' : C.text; g.textAlign = 'left'; g.textBaseline = 'top';
      lines.forEach((l, k) => g.fillText(l, 28, y + 10 + k * 34));
      g.globalAlpha = 1;
    }
  };
  let toastPlaced = false;
  function placeToast(dt) {
    const { p, f } = head();
    const target = p.clone().addScaledVector(f, 0.95); target.y = p.y - 0.42;
    if (!toastPlaced || dt <= 0) toastPanel.mesh.position.copy(target);
    else toastPanel.mesh.position.lerp(target, 1 - Math.exp(-dt * 6));
    toastPlaced = true;
    toastPanel.mesh.lookAt(p);
    toastPanel.mesh.updateMatrixWorld();
  }
  function updateToasts(dt) {
    if (!toasts.length) { toastPanel.mesh.visible = false; return; }
    let dirty = false;
    for (let i = toasts.length - 1; i >= 0; i--) {
      const t = toasts[i];
      t.age += dt;
      const life = t.err ? TOAST_ERR_LIFE : TOAST_LIFE;
      const a = t.age < 0.2 ? t.age / 0.2 : t.age > life ? Math.max(0, 1 - (t.age - life) / TOAST_FADE) : 1;
      if (Math.abs(a - t.alpha) > 0.04 || (a === 0) !== (t.alpha === 0) || (a === 1 && t.alpha !== 1)) { t.alpha = a; dirty = true; }
      if (t.age > life + TOAST_FADE) { toasts.splice(i, 1); dirty = true; }
    }
    if (!toasts.length) { toastPanel.mesh.visible = false; toastPlaced = false; return; }
    if (!toastPanel.mesh.visible) { toastPanel.mesh.visible = true; placeToast(0); }
    else placeToast(dt);
    if (dirty) toastPanel.redraw();
  }

  /* ---------------- controls card ---------------- */
  cardPanel.draw = (g, p) => {
    if (!card) return;
    rr(g, 3, 3, p.W - 6, p.H - 6, 20); g.fillStyle = C.panel; g.fill(); g.strokeStyle = C.cyan; g.lineWidth = 3; g.stroke();
    g.textBaseline = 'top'; g.textAlign = 'left'; g.fillStyle = C.amber; g.font = FONT(800, 28);
    g.fillText(fitText(g, card.title, p.W - 44), 22, 18);
    const n = card.rows.length, rowH = Math.min(36, (p.H - 110) / Math.max(1, n)), size = Math.round(Math.min(26, rowH - 6));
    card.rows.forEach(([k, v], i) => {
      const y = 66 + i * rowH;
      g.font = FONT(700, size); g.fillStyle = C.mute; g.fillText(fitText(g, k, p.W * 0.52 - 30), 22, y);
      g.font = FONT(700, size); g.fillStyle = C.text; g.fillText(fitText(g, v, p.W * 0.46 - 22), p.W * 0.52, y);
    });
    g.font = FONT(600, 20); g.fillStyle = C.mute; g.fillText(fitText(g, 'Save tab → Controls shows this again', p.W - 44), 22, p.H - 34);
  };
  function showCard(title, rows, life = 9) {
    if (!rows?.length) return;
    card = { title, rows, age: 0, life };
    const { p, f } = head(), left = new THREE.Vector3(f.z, 0, -f.x); // place it once, to the left of where you look, so the TV stays clear
    cardPanel.mesh.position.copy(p).addScaledVector(f, 0.85).addScaledVector(left, 0.5); cardPanel.mesh.position.y = p.y - 0.12;
    cardPanel.mesh.lookAt(p); cardPanel.mesh.updateMatrixWorld();
    cardPanel.mesh.visible = true; cardPanel.redraw();
  }
  function updateCard(dt) {
    if (!card) return;
    card.age += dt;
    const a = card.age < 0.25 ? card.age / 0.25 : card.age > card.life ? Math.max(0, 1 - (card.age - card.life) / TOAST_FADE) : 1;
    cardPanel.mat.opacity = a;
    if (card.age > card.life + TOAST_FADE) { card = null; cardPanel.mesh.visible = false; }
  }

  /* ---------------- open / close ---------------- */
  function open() {
    const { p, f } = head();
    const pos = p.clone().addScaledVector(f, 0.8); pos.y = p.y - 0.06;
    menu.mesh.position.copy(pos);
    menu.mesh.lookAt(p.x, pos.y, p.z);
    menu.mesh.updateMatrixWorld();
    open_ = true; menu.mesh.visible = true; hoverIds = new Set(); refreshT = 0;
    menu.redraw(hoverIds);
  }
  function close() { if (kbMine) keyboard(null); open_ = false; menu.mesh.visible = false; hideRays(); hoverIds = new Set(); }

  /* ---------------- keyboard ---------------- */
  const ROWS = { abc: ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm,.'], sym: ['1234567890', '!@#$%^&*()', '-_=+[]{};:', '"/\\|<>?~'] };
  kb.draw = (g, p) => {
    rr(g, 2, 2, p.W - 4, p.H - 4, 18); g.fillStyle = C.bg; g.fill(); g.strokeStyle = C.line; g.lineWidth = 2; g.stroke();
    const type = (key) => () => { kbOn?.key(key); if (kbShift) { kbShift = false; kb.redraw(kbHover); } };
    const K = (p.W - 24) / 10, H = (p.H - 24) / 5;
    const key = (id, col, row, span, label, fn, o) => p.button('k' + id, 12 + col * K + 2, 12 + row * H + 2, span * K - 4, H - 4, label, fn, { size: 24, ...o });
    ROWS[kbSym ? 'sym' : 'abc'].forEach((r, i) => [...r].forEach((ch, k) => { const c = kbShift && !kbSym ? ch.toUpperCase() : ch; key(i + '-' + k, k + (i === 3 ? (kbSym ? 0.5 : 1) : 0), i, 1, c, type(c)); }));
    if (!kbSym) key('shift', 0, 3, 1, '⇧', () => { kbShift = !kbShift; kb.redraw(kbHover); }, { selected: kbShift });
    key('sym', 0, 4, 1.4, kbSym ? 'abc' : '#+=', () => { kbSym = !kbSym; kb.redraw(kbHover); }, { size: 20 });
    key('space', 1.4, 4, 3.2, 'space', type(' '), { size: 20 });
    key('com', 4.6, 4, 1.2, '.com', () => kbOn?.text('.com'), { size: 20 });
    key('back', 5.8, 4, 1.2, '⌫', type('Backspace'));
    key('enter', 7, 4, 1.6, 'Enter', type('Enter'), { style: 'primary', size: 20 });
    key('hide', 8.6, 4, 1.4, 'Hide', () => kbOn?.close(), { size: 20 });
  };
  /** Shows the keyboard in front of you, below eye level. on = { key(name), text(string), close() }, or null to hide it. */
  function keyboard(on, mine = false) {
    kbMine = !!on && mine; if (open_) redraw();
    kbOn = on; kbShift = kbSym = false; kbHover = new Set(); kb.mesh.visible = !!on;
    if (!on) { for (const st of rays.values()) if (st.hit?.panel === kb) { st.hit = null; st.line.visible = st.dot.visible = false; } return; }
    const { p, f } = head();
    kb.mesh.position.copy(p).addScaledVector(f, 0.72); kb.mesh.position.y = p.y - (mine ? 0.66 : 0.46); // (the menu stays readable above it)
    kb.mesh.lookAt(p); kb.mesh.updateMatrixWorld();
    kb.redraw(kbHover);
  }

  /* ---------------- per-frame ---------------- */
  function update(dt, controllers) {
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    updateToasts(dt); updateCard(dt);
    if (!open_ && !kbOn) { hideRays(); return; }
    refreshT += dt;
    if (open_ && refreshT > 1) { refreshT = 0; menu.redraw(hoverIds); } // pick up data changes (library loading, etc.)
    const seen = new Set(), hov = new Set(), kHov = new Set(), shown = [...(open_ ? [menu] : []), ...(kbOn ? [kb] : [])];
    for (const c of controllers || []) {
      if (!c || !c.ray) continue;
      const st = rayState(c.index); seen.add(c.index);
      st.gamepad = c.gamepad || null;
      raycaster.set(c.ray.origin, c.ray.direction.clone().normalize());
      const hit = raycaster.intersectObjects(shown.map((x) => x.mesh), false)[0];
      if (!hit) { st.hit = null; st.lastId = null; st.line.visible = st.dot.visible = false; }
      else {
        const panel = hit.object === kb.mesh ? kb : menu, b = panel.hitAt(hit.uv);
        st.hit = { b, point: hit.point, panel };
        const pos = st.line.geometry.attributes.position;
        pos.setXYZ(0, c.ray.origin.x, c.ray.origin.y, c.ray.origin.z);
        pos.setXYZ(1, hit.point.x, hit.point.y, hit.point.z); pos.needsUpdate = true;
        st.line.geometry.computeBoundingSphere();
        st.line.visible = true; st.dot.visible = true; st.dot.position.copy(hit.point);
        const id = b ? b.id : null;
        if (id) (panel === kb ? kHov : hov).add(id);
        if (id && id !== st.lastId) pulse(c.gamepad, 0.15, 12);
        st.lastId = id;
      }
      // right thumbstick up/down scrolls the current list (any stick while that hand points at the menu)
      const ax = c.gamepad?.axes;
      const sy = ax ? (ax.length >= 4 ? ax[3] : ax[1]) || 0 : 0;
      if (open_ && st.hit?.panel !== kb && (c.handedness === 'right' || st.hit) && Math.abs(sy) > 0.35 && scroll[tab] !== undefined) {
        const total = tab === 'games' ? gameList().list.length : tab === 'live' ? safe(() => data.channels().length, 0) : tab === 'web' ? safe(() => { const w = data.web?.(); return w ? (w.controls || []).length + (w.bookmarks || []).length : 0; }, 0) : totals[tab] || 0;
        const rows = tab === 'games' ? LIST_ROWS : 6;
        scrollBy(tab, Math.sign(sy) * (Math.abs(sy) - 0.3) * dt * 12, total, rows);
      }
    }
    for (const [i, st] of rays) if (!seen.has(i)) { st.hit = null; st.line.visible = st.dot.visible = false; }
    const changed = hov.size !== hoverIds.size || [...hov].some((id) => !hoverIds.has(id));
    if (open_ && changed) { hoverIds = hov; menu.redraw(hoverIds); }
    if (kbOn && (kHov.size !== kbHover.size || [...kHov].some((id) => !kbHover.has(id)))) { kbHover = kHov; kb.redraw(kbHover); }
  }

  function handleSelect(index) {
    if (!open_ && !kbOn) return false;
    const st = rays.get(index);
    if (!st || !st.hit) return false;
    const b = st.hit.b;
    if (b && b.fn) { pulse(st.gamepad, 0.4, 25); safe(() => b.fn()); }
    return true; // consumed: the ray was on the menu
  }

  function toast(text, err = false) {
    if (!text) return;
    toasts.push({ text: String(text), err: !!err, age: 0, alpha: 0 });
    while (toasts.length > TOAST_MAX) toasts.shift();
    if (!toastPanel.mesh.visible) { toastPanel.mesh.visible = true; placeToast(0); }
    toastPanel.redraw();
  }

  function setStatus(text) { const t = text ? String(text) : ''; if (t !== status) { status = t; redraw(); } }

  function dispose() {
    close();
    menu.dispose(); kb.dispose(); toastPanel.dispose(); cardPanel.dispose(); card = null;
    for (const st of rays.values()) {
      scene.remove(st.line, st.dot);
      st.line.geometry.dispose(); st.line.material.dispose(); st.dot.geometry.dispose(); st.dot.material.dispose();
    }
    rays.clear(); toasts.length = 0;
  }

  return {
    open, close,
    /** For the tests: press a button by name, or list them. */
    press: (id) => { const b = [...(kbOn ? kb.buttons : []), ...menu.buttons].find((x) => x.id === id); b?.fn?.(); return !!b; }, ids: () => [...(kbOn ? kb.buttons : []), ...menu.buttons].map((b) => b.id),
    toggle(to) { if (open_) close(); else { if (to) tab = to; open(); } },
    isOpen: () => open_,
    update, handleSelect, toast, setStatus, dispose, showCard, hideCard: () => { if (card) card.life = Math.min(card.life, card.age); },
    /** Extra: true while controller `index`'s ray is on the open menu (hide your own laser / skip grab hints). */
    isHovering: (index) => !!((open_ || kbOn) && rays.get(index)?.hit),
    keyboard, keyboardOpen: () => !!kbOn,
  };
}
