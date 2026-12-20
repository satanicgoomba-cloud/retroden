// TV micro browsers (client side). A TV that goes online through a dial-up modem gets its own hidden Chrome tab on
// the Mac (helper/web.js). The tab's picture and sound arrive here over WebRTC and play on that TV, through the
// same screen shader (scanlines, curve, bleed) and spatial sound as everything else. Clicks, scrolling and typing
// aimed at the screen go back to the tab.
import * as THREE from 'three';

export const DEFAULT_BOOKMARKS = [
  { name: 'Search', url: 'https://duckduckgo.com/' },
  { name: 'YouTube', url: 'https://www.youtube.com/' },
  { name: 'Internet Archive · Cartoons', url: 'https://archive.org/details/animationandcartoons' },
  { name: 'Pluto TV', url: 'https://pluto.tv/' },
  { name: 'Tubi', url: 'https://tubitv.com/' },
];
export const HOME = 'https://duckduckgo.com/';

/** The browser size for a TV: 4:3 sets get 1024×768, wide ones 1280×720. */
export function sizeFor(tv) { const a = (tv.m.sw || 4) / (tv.m.sh || 3); return a > 1.5 ? [1280, 720] : [1024, 768]; }

export function createWebTV({ helper, ensureAudio, toast }) {
  const post = (p, b) => helper.post('/api/web/' + p, b);

  async function connect(tv) {
    const w = tv.web;
    const r = await post('offer', { tv: tv.key, view: w.view });
    if (r.error) throw new Error(r.error);
    if (tv.web !== w) return;
    if (w.pc) w.pc.close();
    const pc = w.pc = new RTCPeerConnection();
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (w.stream === stream) return;
      w.stream = stream; w.video.srcObject = stream; w.video.play().catch(() => {});
      w.audioSrc = null; // rebuilt for the new stream in updateAudio
    };
    pc.onconnectionstatechange = () => {
      if (tv.web !== w) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') { w.ready = false; setTimeout(() => { if (tv.web === w && w.pc === pc) connect(tv).catch(() => {}); }, 1500); }
    };
    await pc.setRemoteDescription(JSON.parse(r.sdp));
    await pc.setLocalDescription(await pc.createAnswer());
    await new Promise((ok) => { if (pc.iceGatheringState === 'complete') return ok(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && ok()); setTimeout(ok, 2500); });
    const a = await post('answer', { tv: tv.key, view: w.view, sdp: JSON.stringify(pc.localDescription) });
    if (a.error) throw new Error(a.error);
    w.size = [r.w, r.h];
  }

  /** Watch (and use) the page another player has open on this TV. */
  async function join(tv) {
    if (tv.web) return;
    start(tv); tv.web.view = 'p2-' + crypto.getRandomValues(new Uint32Array(2)).join('-'); tv.web.guest = true;
    try { await connect(tv); refreshState(tv); } catch (e) { await offline(tv); throw e; }
  }
  /** Put this TV online (opens its tab on the Mac, or reconnects to the one it already has). */
  async function online(tv, url) {
    if (!tv.web) start(tv, url);
    const [w, h] = sizeFor(tv);
    const r = await post('open', { tv: tv.key, url, w, h });
    if (r.error) throw new Error(r.error);
    await connect(tv);
    refreshState(tv);
  }
  function start(tv, url) {
      const video = document.createElement('video');
      video.playsInline = true; video.autoplay = true; video.muted = true; // sound goes through Web Audio (spatial)
      const texture = new THREE.VideoTexture(video); texture.colorSpace = THREE.SRGBColorSpace;
      tv.web = { video, texture, pc: null, stream: null, size: sizeFor(tv), url: url || HOME, title: '', queue: [], last: 0 };
  }
  /** Hang up: closes the tab on the Mac. */
  async function offline(tv) {
    const w = tv.web; if (!w) return;
    tv.web = null;
    try { w.pc?.close(); } catch {}
    w.video.srcObject = null; w.texture.dispose();
    try { w.audioSrc?.disconnect(); } catch {}
    if (!w.guest) await post('close', { tv: tv.key }).catch(() => {});
  }
  const ready = (tv) => !!tv.web && tv.web.video.readyState >= 2 && tv.web.video.videoWidth > 0;

  // ---- sound: Chrome only plays a remote WebRTC track through Web Audio when it comes from a MediaStream source
  function updateAudio(tv, vol, pan, playing) {
    const w = tv.web; if (!w || !w.stream || !w.stream.getAudioTracks().length) return;
    if (!w.audioSrc) {
      try {
        const ctx = ensureAudio();
        w.audioSrc = ctx.createMediaStreamSource(w.stream);
        w.gain = ctx.createGain(); w.pan = ctx.createStereoPanner();
        w.audioSrc.connect(w.gain).connect(w.pan).connect(ctx.destination);
      } catch { return; }
    }
    const ctx = ensureAudio();
    w.gain.gain.setTargetAtTime(playing ? vol : 0, ctx.currentTime, 0.08);
    w.pan.pan.setTargetAtTime(pan, ctx.currentTime, 0.08);
  }

  // ---- pointing: where on the page is this point of the (curved, letterboxed) screen?
  function pagePoint(tv, uv) {
    const u = tv.m.screen.material.uniforms;
    // the shader warps the screen first (CRT curve) …
    let x = uv.x * 2 - 1, y = uv.y * 2 - 1;
    const ox = Math.abs(y) / 5, oy = Math.abs(x) / 4, c = u.curve.value;
    x = x + x * ox * ox * c; y = y + y * oy * oy * c;
    let tx = x * 0.5 + 0.5, ty = y * 0.5 + 0.5;
    // … then fits the picture inside it
    const sa = u.scrAspect.value.x / u.scrAspect.value.y, ta = u.texAspect.value.x / u.texAspect.value.y;
    if (u.fit.value > 0.5) { if (ta > sa) ty = (ty - 0.5) / (sa / ta) + 0.5; else tx = (tx - 0.5) / (ta / sa) + 0.5; }
    if (tx < 0 || tx > 1 || ty < 0 || ty > 1) return null;
    return { x: tx, y: 1 - ty };
  }
  /** A hit on the TV (three.js intersection) → page point, or null when it's not on the picture. */
  function hitToPage(tv, hit) {
    if (!hit || !hit.uv || hit.object !== tv.m.screen) return null;
    return pagePoint(tv, hit.uv);
  }

  // ---- input, batched so a moving mouse doesn't flood the Mac
  function send(tv, ev) {
    const w = tv.web; if (!w) return;
    if (ev.t === 'move' && w.queue.length && w.queue[w.queue.length - 1].t === 'move') w.queue[w.queue.length - 1] = ev;
    else w.queue.push(ev);
    if (!w.flushing) flush(tv);
  }
  async function flush(tv) {
    const w = tv.web; if (!w) return;
    w.flushing = true;
    while (w.queue.length && tv.web === w) {
      const events = w.queue.splice(0, 40);
      await post('input', { tv: tv.key, events }).catch(() => {});
      if (events.some((e) => e.t === 'up')) setTimeout(() => refreshState(tv), 250); // a text box may have been clicked
      if (events.some((e) => e.t === 'up' || e.t === 'key')) setTimeout(() => refreshState(tv), 900);
    }
    w.flushing = false;
  }
  async function nav(tv, action, url) {
    if (!tv.web) return;
    const r = await post('nav', { tv: tv.key, action, url });
    if (r.error) toast(r.error, true);
    setTimeout(() => refreshState(tv), 1200);
  }
  async function refreshState(tv) {
    if (!tv.web) return;
    const s = await post('state', { tv: tv.key }).catch(() => null);
    if (s && !s.error && tv.web) { tv.web.url = s.url; tv.web.title = s.title; tv.web.editable = !!s.editable; tv.web.back = s.back; tv.web.forward = s.forward; tv.web.onState?.(); }
  }

  return { online, join, offline, ready, updateAudio, hitToPage, pagePoint, send, nav, refreshState };
}

// ---------------------------------------------------------------- dial-up sound
// Synthesised (no recording): off-hook dial tone, DTMF digits, ringback, the answer tone with its phase flips,
// then the screeching handshake: probing tones, scrambled noise and warbling carriers, cut off when it "connects".
export function playDialup(ctx, out) {
  const t0 = ctx.currentTime + 0.05;
  const master = ctx.createGain(); master.gain.value = 0.32; master.connect(out);
  const tone = (freqs, start, dur, vol = 0.2, type = 'sine') => {
    const g = ctx.createGain(); g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(vol, start + 0.01);
    g.gain.setValueAtTime(vol, start + dur - 0.02); g.gain.linearRampToValueAtTime(0, start + dur); g.connect(master);
    return freqs.map((f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, start); o.connect(g); o.start(start); o.stop(start + dur + 0.05); return o; });
  };
  const noiseBuf = (() => { const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })();
  const noise = (start, dur, vol, lo, hi) => {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = (lo + hi) / 2; f.Q.value = (lo + hi) / 2 / (hi - lo);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(vol, start + 0.02); g.gain.setValueAtTime(vol, start + dur - 0.03); g.gain.linearRampToValueAtTime(0, start + dur);
    s.connect(f).connect(g).connect(master); s.start(start); s.stop(start + dur + 0.05);
  };
  let t = t0;
  tone([350, 440], t, 1.1, 0.16); t += 1.25;                        // dial tone
  const DTMF = { 1: [697, 1209], 2: [697, 1336], 3: [697, 1477], 4: [770, 1209], 5: [770, 1336], 6: [770, 1477], 7: [852, 1209], 8: [852, 1336], 9: [852, 1477], 0: [941, 1336] };
  for (const d of '5550199') { tone(DTMF[d], t, 0.09, 0.18); t += 0.16; } // a 555 number, like on TV
  t += 0.35;
  for (let i = 0; i < 2; i++) { tone([440, 480], t, 1.0, 0.12); t += 2.0; } // ringback
  t -= 0.9;
  // answer tone 2100 Hz with phase reversals (heard as little clicks)
  for (let i = 0; i < 6; i++) { tone([2100], t, 0.43, 0.14); t += 0.45; }
  // V.8 / V.34-ish probing: two-tone bursts, then the "bong" sweep and warbling
  tone([1375, 2002], t, 0.35, 0.1); t += 0.4;
  tone([980, 1180], t, 0.25, 0.1, 'square'); t += 0.3;
  for (let i = 0; i < 5; i++) { const f = 600 + i * 300; tone([f, f * 1.5], t, 0.12, 0.08); t += 0.13; }
  noise(t, 0.7, 0.35, 300, 3400); t += 0.75;                          // scrambled training
  const warble = tone([1200, 2400], t, 1.6, 0.07, 'sawtooth');
  warble.forEach((o, k) => { const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 7 + k * 3; lg.gain.value = 180; lfo.connect(lg).connect(o.frequency); lfo.start(t); lfo.stop(t + 1.7); });
  noise(t + 0.2, 1.4, 0.22, 900, 3000); t += 1.7;
  noise(t, 1.1, 0.4, 200, 3600); t += 1.1;                             // the final hiss, then silence: connected
  return t - t0; // seconds until "connected"
}
