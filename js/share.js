// A game that runs in one player's browser, played by two. Its picture and sound go to the other player as small JPEGs
// and raw sound through the Mac (js/together.js), and their buttons come back as controller 2.
import { StreamedGame } from './streamed.js';

/** The other player's game: to the room it's a console like any other. */
export class PeerGame extends StreamedGame {
  constructor(o) { super({ ...o, helper: null, api: 'peer', file: null }); this.peer = true; }
  _run() {}
  _flush() { if (this._dead || !this._ev?.length) return; const ev = this._ev; this._ev = []; this.send({ t: 'in', no: this.no, ev }); }
  feed(type, b) { if (type === 2) { const r = new DataView(b.buffer).getUint32(2, true); if (r !== this.rate) { this.audio?.close().catch(() => {}); this.audio = null; this.rate = r; } this._sound(b.slice(6)); } else this._got(1, b.slice(2)); }
  aim(x, y, pull) { this._off = false; this._push(['aim', +x.toFixed(4), +y.toFixed(4), pull ? 1 : 0]); }
  aimOff() { if (this._off) return; this._off = true; this._push(['off']); }
  input(index, value, player = 0) { if (!this._dead) this._push(['btn', index, value, player]); } // sticks need their full value
  setSwap(on) { this.swapped = !!on; } // (the other side trades the controllers)
  command(what) { this.send({ t: 'cmd', no: this.no, what }); }
  saveState() { this.command('saveState'); } loadState() { this.command('loadState'); } reset() { this.command('reset'); }
  _close() {}
}

const WORKER = `let c, g; onmessage = async ({ data: { im, w, h, id, q } }) => { try {
  if (!c) { c = new OffscreenCanvas(w, h); g = c.getContext('2d', { alpha: false }); } if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  g.drawImage(im, 0, 0, w, h); im.close(); const b = await (await c.convertToBlob({ type: 'image/jpeg', quality: q })).arrayBuffer(); postMessage({ id, b }, [b]);
} catch (e) { postMessage({ id, error: String(e) }); } };`;

/** Sends the games that run here. show(emu): the other player could be looking at it. */
export function createSender({ send, fps }) {
  const live = new Map(); // emu → { no, seq, busy, last }
  let worker = null, nextNo = 1;
  const byNo = (no) => { for (const [emu, s] of live) if (s.no === no) return [emu, s]; return []; };
  function head(type, no, n, data) { const b = new Uint8Array(6 + data.byteLength); b[0] = type; b[1] = no; new DataView(b.buffer).setUint32(2, n, true); b.set(new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength), 6); return b; }
  return {
    number(emu) { if (!live.has(emu)) { live.set(emu, { no: nextNo, seq: 0, busy: 0, last: 0, down: new Map(), aim: null }); nextNo = nextNo % 250 + 1; } return live.get(emu).no; },
    update(now, show) {
      for (const [emu, s] of live) {
        if (!show || !emu.frame?.isConnected) { if (s.tapped) { emu.tap(null); s.tapped = false; } this.letGo(emu, s); if (!emu.frame?.isConnected) live.delete(emu); continue; }
        if (!emu.canvas?.width) continue;
        if (!s.tapped) s.tapped = emu.tap((rate, pcm) => send(head(2, s.no, rate, pcm)));
        if (s.busy > 1 || now - s.last < 1000 / fps() - 3) continue;
        s.last = now; s.busy++;
        if (!worker) { worker = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }))); worker.onmessage = ({ data }) => { const [, t] = byNo(data.id); if (!t) return; t.busy = Math.max(0, t.busy - 1); if (data.b) send(head(1, data.id, ++t.seq, data.b)); else if (!t.err) { t.err = 1; console.warn('[share]', data.error); } }; }
        const c = emu.canvas, k = Math.min(1, 640 / c.width), w = Math.max(2, Math.round(c.width * k)), h = Math.max(2, Math.round(c.height * k));
        createImageBitmap(c).then((im) => worker.postMessage({ im, w, h, id: s.no, q: w > 400 ? 0.72 : 0.85 }, [im])).catch(() => { s.busy = Math.max(0, s.busy - 1); });
      }
    },
    /** Player 2's buttons and aim. aiming(emu): player 1 has the gun right now (these cores have one). */
    input(no, ev, aiming) {
      const [emu, s] = byNo(no); if (!emu || !Array.isArray(ev)) return;
      for (const e of ev) {
        if (e[0] === 'btn' && Number.isInteger(e[1]) && e[1] >= 0 && e[1] < 24) { const p = 1 + Math.min(2, e[3] | 0), v = +e[2] || 0; if (v) s.down.set(p + ':' + e[1], [e[1], p]); else s.down.delete(p + ':' + e[1]); emu.input(e[1], v, p); }
        else if (emu.gun && !aiming(emu)) { if (e[0] === 'aim') emu.aim(+e[1], +e[2], !!(s.pull = e[3])); else if (e[0] === 'off') emu.aimOff?.(); }
      }
    },
    command(no, what) { const [emu] = byNo(no); if (emu && ['saveState', 'loadState', 'reset'].includes(what)) emu[what](); },
    letGo(emu, s = live.get(emu)) { if (!s) return; for (const [i, p] of s.down.values()) emu.input(i, 0, p); s.down.clear(); },
  };
}
