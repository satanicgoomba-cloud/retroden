// A game running on the Mac (a Wii light gun game in Dolphin: helper/wii.js; an arcade game the browser can't run yet:
// helper/arcade.js) that behaves like a browser core (EmuInstance):
// its picture is a texture for the TV, its sound plays in the room, and aim and buttons go back to the Mac.
import * as THREE from 'three';

/** Start on an arcade game: two coins go in first. Extra coins never hurt, and most games start with one or two. */
export function coinsAndStart(press) {
  for (const [ms, i, v] of [[0, 2, 1], [100, 2, 0], [320, 2, 1], [420, 2, 0], [700, 3, 1], [840, 3, 0]]) setTimeout(() => press(i, v), ms);
}
const WII_TIP = 'Trigger shoots · point off the screen to reload · A: OK · B: skip';
export class StreamedGame {
  /** api: 'wii' or 'arcade'. reload: the pad button that reloads, pressed when you point off the screen.
   *  watch: the id of a game the other player started; you're player 2 in it. */
  constructor({ helper, file, api = 'wii', gun = 'wii', tip = WII_TIP, reload = null, watch = null, no = 0, send = null, onStart, onEnd, onNote }) {
    Object.assign(this, { watch, no, send, player: watch ? 1 : 0, view: watch ? crypto.getRandomValues(new Uint32Array(3)).join('-') : '', helper, api, onStart, onEnd, onNote, gun, tip, reload, rate: 32000, aspect: api === 'wii' ? 1.25 : 4 / 3, texture: null, canvas: null, frames: 0 });
    this._ev = []; this._ack = 0; this._run(file);
  }
  async _run(file) {
    try {
      const r = this.watch ? { ok: true, id: this.watch } : await this.helper.post(`/api/${this.api}/open`, { file, gun: !!this.gun });
      if (!r.ok) throw new Error(r.error || 'The Mac could not start the game');
      this.id = r.id;
      if (this._dead) return this._close();
      for (let tries = 0; !this._dead && tries < 5; tries++) { // the Wi-Fi dropped for a moment: pick the picture up again
        try { await this._read(); tries = 0; } catch (e) { if (e.gone || this._ended) break; }
        if (this._ended) break;
        await new Promise((r) => setTimeout(r, 500 + tries * 700));
      }
      if (!this._dead) this.onEnd?.(this._ended ? this._why || 'The game was closed on the Mac.' : 'Lost the connection to the Mac.');
    } catch (e) { if (!this._dead) this.onEnd?.(e.message); }
  }
  async _read() {
    this._abort = new AbortController();
    const r = await fetch(`${this.helper.base}/api/${this.api}/stream?id=${this.id}${this.view && '&view=' + this.view}`, { signal: this._abort.signal, cache: 'no-store' });
    if (!r.ok) throw Object.assign(new Error('stream ' + r.status), { gone: r.status === 404 });
    const rd = r.body.getReader(), head = new Uint8Array(5); let got = 0, body = null, at = 0;
    for (;;) {
      const { done, value } = await rd.read(); if (done) return;
      for (let p = 0; p < value.length;) {
        if (!body) {
          while (got < 5 && p < value.length) head[got++] = value[p++];
          if (got < 5) break;
          const n = new DataView(head.buffer).getUint32(1, true); if (n > 8e6) throw new Error('bad stream');
          body = new Uint8Array(n); at = 0;
        }
        const n = Math.min(body.length - at, value.length - p); body.set(value.subarray(p, p + n), at); at += n; p += n;
        if (at === body.length) { const b = body; body = null; got = 0; this._got(head[0], b); }
      }
    }
  }
  _got(type, b) {
    if (type === 1) { this._ack = new DataView(b.buffer).getUint32(0, true); this._newest = b; this._decode(); this._flush(); }
    else if (type === 2) this._sound(b);
    else if (type === 3) {
      const o = JSON.parse(new TextDecoder().decode(b));
      if (o.rate) this.rate = o.rate; if (o.note) this.onNote?.(o.note); if (o.aspect) this.aspect = this._shape = o.aspect;
      if (o.ended) { this._ended = true; this._why = o.error; }
    }
  }
  async _decode() { // always the newest frame; older ones are skipped if this device is behind
    if (this._busy || !this._newest) return; this._busy = true;
    const b = this._newest; this._newest = null;
    try {
      const img = await createImageBitmap(new Blob([b.subarray(4)], { type: 'image/jpeg' }));
      if (!this._dead) this._draw(img); img.close();
    } catch { /* a broken frame: the next one replaces it */ }
    this._busy = false; this._decode();
  }
  _draw(img) {
    const first = !this.canvas;
    if (first) { this.canvas = document.createElement('canvas'); this._ctx = this.canvas.getContext('2d', { alpha: false }); }
    const c = this.canvas;
    if (c.width !== img.width || c.height !== img.height || !this.texture) {
      c.width = img.width; c.height = img.height; this.aspect = this._shape || c.width / c.height; this.texture?.dispose();
      const t = this.texture ||= new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
    }
    this._ctx.drawImage(img, 0, 0); this.texture.needsUpdate = true; this.frames++;
    if (first) this.onStart?.(this);
  }
  // ---- sound: stereo pieces played back to back, a moment behind so that Wi-Fi hiccups don't crackle
  _sound(b) {
    if (!this.audio) { try { this.audio = new AudioContext({ sampleRate: this.rate, latencyHint: 'interactive' }); } catch { return; } this._gain = this.audio.createGain(); this._gain.gain.value = this._vol ?? 1; this._gain.connect(this.audio.destination); this._at = 0; }
    const a = this.audio; if (a.state !== 'running') { a.resume().catch(() => {}); return; }
    const n = b.length >> 2; if (!n) return;
    if (this._at < a.currentTime + 0.01) this._at = a.currentTime + 0.08;
    else if (this._at > a.currentTime + 0.3) return; // too far behind: drop a piece
    const s = new Int16Array(b.buffer, 0, n * 2), buf = a.createBuffer(2, n, this.rate), l = buf.getChannelData(0), r = buf.getChannelData(1);
    for (let i = 0; i < n; i++) { l[i] = s[i * 2] / 32768; r[i] = s[i * 2 + 1] / 32768; }
    const src = a.createBufferSource(); src.buffer = buf; src.connect(this._gain); src.start(this._at); this._at += n / this.rate;
  }
  // ---- aim and buttons: one request at a time, always carrying the latest aim
  async _flush() {
    if (this._sending || !this.id || this._dead) return; this._sending = true;
    const ev = this._ev; this._ev = []; const ack = this._ack;
    try { await this.helper.post(`/api/${this.api}/input`, { id: this.id, ack, ev, ...(this.view && { view: this.view }) }); } catch { /* the stream notices a lost connection */ }
    this._sending = false; if (this._ev.length || this._ack > ack) this._flush();
  }
  _push(e) {
    const last = this._ev[this._ev.length - 1];
    if (last && e[0] === 'aim' && last[0] === 'aim') this._ev.pop(); // only the newest aim, but never past a shot
    if (this._ev.length < 90) this._ev.push(e); this._flush();
  }
  aim(x, y, pull) { this._off = false; this._push(['aim', +x.toFixed(4), +y.toFixed(4), this._p()]); if (!!pull !== !!this._pull) { this._pull = !!pull; this._push(['pull', pull ? 1 : 0, this._p()]); } }
  aimOff() { if (this._off) return; this._off = true; if (this._pull) { this._pull = false; this._push(['pull', 0, this._p()]); } this._push(['off', this._p()]);
    if (this.reload !== null) { this.input(this.reload, 1); setTimeout(() => this.input(this.reload, 0), 120); } }
  input(index, value, player = 0) { if (this._dead || index > 15) return;
    const p = this._p(player); if (p > 1 && this.api === 'wii') return; // two Wii Remotes
    const press = (i, v) => this._push(['btn', i, v ? 1 : 0, p]);
    if (this.api === 'arcade' && index === 3) { if (value) coinsAndStart(press); return; }
    press(index, value); }
  /** Which controller on the Mac: players 1 and 2 can trade places. */
  _p(player = 0) { const p = Math.min(3, player + this.player); return this.swapped && p < 2 ? 1 - p : p; }
  setSwap(on) {
    if (!!on === !!this.swapped) return; const p = this._p(); // let go of everything first
    if (this._pull) { this._pull = false; this._push(['pull', 0, p]); } this._push(['off', p]); for (let i = 0; i < 16; i++) this._push(['btn', i, 0, p]);
    this.swapped = !!on; this._off = false;
  }
  get keeps() { return (this.helper?.status?.features || []).includes('states'); } // save states on the Mac
  reset() { this._push(['reset']); } saveState() { if (this.keeps) this._push(['save']); } loadState() { if (this.keeps) this._push(['load']); }
  flush() { return Promise.resolve(); } // the Mac keeps its saves
  updateAspect() { return this.aspect; }
  setGamepad() {} setActive(on) { if (on) this.resumeAudio(); }
  resumeAudio() { this.audio?.resume().catch(() => {}); }
  setVolume(v) { this._vol = v; if (this._gain) this._gain.gain.value = v; }
  pause() {}
  _close() { if (this.id && !this.watch) this.helper.post(`/api/${this.api}/close`, { id: this.id }).catch(() => {}); }
  destroy() { this._dead = true; this._abort?.abort(); this._close(); this.texture?.dispose(); this.audio?.close().catch(() => {}); }
}
