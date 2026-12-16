// Runs libretro cores in hidden same-origin iframes and turns their output into textures.
import * as THREE from 'three';

const instances = new Map();
let seq = 0;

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
  constructor({ core, romUrl, name, onExit, onStart, onToast }) {
    this.id = 'emu' + ++seq;
    this.onExit = onExit; this.onStart = onStart; this.onToast = onToast;
    this.texture = null; this.aspect = 4 / 3;
    const f = document.createElement('iframe');
    f.className = 'emu-frame';
    f.allow = 'autoplay; gamepad; fullscreen';
    f.src = `emu.html?id=${this.id}&core=${encodeURIComponent(core)}&rom=${encodeURIComponent(romUrl)}&name=${encodeURIComponent(name)}`;
    document.getElementById('emu-host').appendChild(f);
    this.frame = f;
    instances.set(this.id, this);
  }
  _attach() {
    const doc = this.frame.contentDocument;
    const canvas = doc && doc.querySelector('#game canvas');
    if (!canvas) return;
    this.canvas = canvas;
    const stream = canvas.captureStream(60);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = stream;
    v.play().catch(() => {});
    this.video = v;
    this.texture = new THREE.VideoTexture(v);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.onStart?.(this);
  }
  send(m) { try { this.frame.contentWindow.postMessage({ ...m, to: 'retroden-emu' }, '*'); } catch {} }
  input(index, value) { this.send({ type: 'input', index, value }); }
  reset() { this.send({ type: 'reset' }); }
  saveState() { this.send({ type: 'saveState' }); }
  loadState() { this.send({ type: 'loadState' }); }
  // write in-game saves to storage before the core is torn down
  flush() { return new Promise((res) => { this._flushed = res; this.send({ type: 'flush' }); setTimeout(res, 1200); }); }
  get emulator() { try { return this.frame.contentWindow.EJS_emulator; } catch { return null; } }
  updateAspect() {
    if (this.video && this.video.videoWidth) this.aspect = this.video.videoWidth / this.video.videoHeight;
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
    try { this.emulator?.setVolume(v); } catch {}
  }
  pause(p) { try { const e = this.emulator; if (!e) return; p ? e.pause?.() : e.play?.(); } catch {} }
  destroy() {
    instances.delete(this.id);
    try { this.video?.srcObject?.getTracks().forEach((t) => t.stop()); } catch {}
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
