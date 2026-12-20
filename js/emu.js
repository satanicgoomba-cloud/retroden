// Runs libretro cores in hidden same-origin iframes and turns their output into textures.
import * as THREE from 'three';
import { coinsAndStart } from './streamed.js';

const instances = new Map();
let seq = 0;
// In VR the browser stops the page's frame clock, so cores would load and then never draw. While `manual` is on the
// room runs them from the headset's frame loop (tick) and copies their canvas straight onto the TV.
let manual = false;
export function driveEmus(on) {
  manual = window.__emuManual = !!on;
  for (const i of instances.values()) { i._last = 0; i._show(); try { i.frame.contentWindow.__rearm?.(); } catch {} }
}
export function tickEmus(now) { if (manual) for (const i of instances.values()) i._tick(now); }

window.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.src !== 'retroden-emu') return;
  const inst = instances.get(d.id);
  if (!inst) return;
  if (d.type === 'started') inst._attach();
  else if (d.type === 'exit') inst.onExit?.();
  else if (d.type === 'error') console.warn('[emu]', d.message);
  else if (d.type === 'toast') inst.onToast?.(d.text);
  else if (d.type === 'flushed') { inst._flushed?.(); inst._flushed = null; }
});

export class EmuInstance {
  constructor({ core, romUrl, name, gun, ext, rom, extra, reload, oldSave, onExit, onStart, onToast }) {
    this.gun = gun || '';
    this.id = 'emu' + ++seq;
    this.onExit = onExit; this.onStart = onStart; this.onToast = onToast;
    this.texture = null; this.aspect = 4 / 3;
    const f = document.createElement('iframe');
    f.className = 'emu-frame';
    f.allow = 'autoplay; gamepad; fullscreen';
    f.src = `emu.html?id=${this.id}&core=${encodeURIComponent(core)}&rom=${encodeURIComponent(romUrl)}&name=${encodeURIComponent(name)}${gun ? `&gun=${gun}&ext=${encodeURIComponent(ext || '')}` : ''}`;
    if (oldSave) f.src += '&oldsave=1';
    this.arcade = !!rom;
    // arcade: the zip must keep its own name, and its BIOS and parent zips go in beside it
    if (rom) f.src += `&file=${encodeURIComponent(rom)}&extra=${encodeURIComponent(JSON.stringify(extra || []))}`;
    if (gun === 'arcade') { this.tip = 'Trigger shoots · right stick click: coins and Start'; this.aimOff = () => { if (this._off) return; this._off = true; this.send({ type: 'gun', off: true, reload: !!reload }); }; }
    document.getElementById('emu-host').appendChild(f);
    this.frame = f;
    instances.set(this.id, this);
  }
  _attach() {
    const doc = this.frame.contentDocument;
    const canvas = doc && doc.querySelector('#game canvas');
    if (!canvas) return;
    this.canvas = canvas;
    this._show();
    this.onStart?.(this);
  }
  _show() { // the picture: a live copy of the canvas in VR, a captured video stream on a monitor
    if (!this.canvas) return;
    this._stopVideo(); this.texture?.dispose();
    const canvas = this.canvas;
    if (manual) {
      this.texture = new THREE.CanvasTexture(canvas); this._size = canvas.width + 'x' + canvas.height;
      this._filters(); return;
    }
    const stream = canvas.captureStream(60);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = stream;
    v.play().catch(() => {});
    this.video = v;
    this.texture = new THREE.VideoTexture(v);
    this._filters();
  }
  _stopVideo() { try { this.video?.srcObject?.getTracks().forEach((t) => t.stop()); } catch {} this.video = null; }
  _filters() {
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
  }
  _tick(now) { // run the core at 60 frames a second, whatever the headset's rate is
    const w = this.frame.contentWindow; if (!w?.__tick) return;
    this._due = Math.min(2, (this._due || 0) + (this._last ? now - this._last : 17) * 0.06); this._last = now;
    let n = Math.floor(this._due + 0.02); if (!n) return;
    this._due -= n;
    if (this._cost > 6) n = 1; // a heavy core: don't pile up extra frames
    const t = performance.now();
    for (let i = 0; i < n; i++) w.__tick();
    this._cost = (performance.now() - t) / n;
    if (!this.canvas || !this.texture) return;
    const size = this.canvas.width + 'x' + this.canvas.height;
    if (size !== this._size) { this._size = size; this.texture.dispose(); } // new resolution: new texture storage
    this.texture.needsUpdate = true;
  }
  send(m) { try { this.frame.contentWindow.postMessage({ ...m, to: 'retroden-emu' }, '*'); } catch {} }
  input(index, value, player = 0) {
    const press = (i, v) => this.send({ type: 'input', index: i, value: v, player });
    if (this.arcade && index === 3) { if (value) coinsAndStart(press); return; }
    press(index, value);
  }
  /** The game's sound for the other player: f(rate, samples), or null to stop. */
  tap(f) { try { return !!this.frame.contentWindow.__tap(f); } catch { return false; } }
  /** Light gun: aim at x, y of the picture (0…1 from the top left), trigger pulled or not. */
  aim(x, y, pull) { this._off = false; this.send({ type: 'gun', x, y, pull: !!pull }); }
  /** Players 1 and 2 trade controllers. */
  setSwap(on) { this.swapped = !!on; this.send({ type: 'swap', on: !!on }); }
  reset() { this.send({ type: 'reset' }); }
  saveState(slot = 1) { this.send({ type: 'saveState', slot }); }
  loadState(slot = 1) { this.send({ type: 'loadState', slot }); } // 1-3, 'auto' or 'last' (the newest)
  autosave() { this.send({ type: 'autosave' }); }
  get slots() { return true; }
  /** Three times the speed, for long talks and grinding. */
  setFast(on) { this.fast = !!on; this.send({ type: 'fast', on: this.fast }); }
  // write in-game saves to storage before the core is torn down
  flush() { return new Promise((res) => { this._flushed = res; this.send({ type: 'flush' }); setTimeout(res, 2500); }); }
  get emulator() { try { return this.frame.contentWindow.EJS_emulator; } catch { return null; } }
  updateAspect() {
    if (manual && this.canvas) this.aspect = this.canvas.width / this.canvas.height || 4 / 3;
    else if (this.video && this.video.videoWidth) this.aspect = this.video.videoWidth / this.video.videoHeight;
    return this.aspect;
  }
  setGamepad(on) { try { this.frame.contentWindow.__active = on; } catch {} }
  setActive(on) {
    try { this.frame.contentWindow.__active = on; } catch {}
    this.frame.classList.toggle('active', on);
    if (on) {
      try { this.frame.contentWindow.focus(); this.frame.contentDocument.querySelector('#game canvas')?.focus(); } catch {}
      this.resumeAudio();
    }
  }
  resumeAudio() {
    try {
      const w = this.frame.contentWindow;
      const ctx = w.EJS_emulator?.Module?.AL?.currentCtx?.audioCtx || w.EJS_emulator?.Module?.SDL2?.audioContext;
      ctx?.resume?.();
    } catch {}
  }
  setVolume(v) {
    if (Math.abs((this._vol ?? -1) - v) < 0.02) return;
    this._vol = v;
    try { if (!this.frame.contentWindow.__volume(v)) this._vol = -1; } catch {}
  }
  pause(p) { try { const e = this.emulator; if (!e) return; p ? e.pause?.() : e.play?.(); } catch {} }
  destroy() {
    instances.delete(this.id);
    this._stopVideo();
    this.texture?.dispose();
    this.frame.remove();
  }
}

// Native RetroArch window captured onto a TV.
export async function captureWindowTexture() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'window', frameRate: 60 }, audio: false, preferCurrentTab: false, selfBrowserSurface: 'exclude' });
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
  const t = new THREE.VideoTexture(v); t.colorSpace = THREE.SRGBColorSpace;
  return { texture: t, video: v, stop: () => stream.getTracks().forEach((x) => x.stop()), stream };
}
