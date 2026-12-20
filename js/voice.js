// Voice chat between the two players: a direct connection between the headsets (the Mac only passes the greeting on).
// Your microphone is off until you switch it on, and the other player hears you from where you stand.
import * as THREE from 'three';
const _f = new THREE.Vector3(), _d = new THREE.Vector3();

export function createVoice({ send, audio, toast, onChange }) {
  let pc = null, mic = null, on = false, host = false, peer = false, el = null, gain = null, pan = null, src = null, early = [];
  const track = () => (on && mic ? mic.getAudioTracks()[0] : null);

  function drop() { try { pc?.close(); } catch {} pc = null; early = []; try { src?.disconnect(); } catch {} src = null; if (el) el.srcObject = null; }
  function make() {
    drop(); const c = pc = new RTCPeerConnection();
    c.onicecandidate = (e) => { if (e.candidate && pc === c) send({ t: 'rtc', ice: e.candidate.toJSON() }); };
    c.ontrack = (e) => {
      const s = e.streams[0] || new MediaStream([e.track]), ctx = audio();
      el ||= Object.assign(document.createElement('audio'), { muted: true, autoplay: true }); el.srcObject = s; el.play?.().catch(() => {}); // (Chrome only feeds Web Audio from a stream that's also playing somewhere)
      src = ctx.createMediaStreamSource(s); gain ||= ctx.createGain(); pan ||= ctx.createStereoPanner(); src.connect(gain).connect(pan).connect(ctx.destination);
    };
    c.onconnectionstatechange = () => { if (pc !== c) return; onChange?.(); if (c.connectionState === 'failed') { drop(); if (on) toast('Voice chat lost its connection. Trying again…', true); if (on || host) setTimeout(begin, 1500); } };
    return c;
  }
  async function begin() { // the host always makes the offer, so the two sides can't cross
    if (!peer || pc) return;
    if (!host) return send({ t: 'rtc', go: 1 });
    const c = make(); const tr = c.addTransceiver('audio', { direction: 'sendrecv' }); await tr.sender.replaceTrack(track());
    await c.setLocalDescription(await c.createOffer()); send({ t: 'rtc', sdp: c.localDescription.toJSON() });
  }
  async function signal(o) {
    if (!peer) return;
    try {
      if (o.go) { drop(); return await begin(); }
      if (o.sdp?.type === 'offer') {
        const c = make(); await c.setRemoteDescription(o.sdp);
        const tr = c.getTransceivers()[0]; tr.direction = 'sendrecv'; await tr.sender.replaceTrack(track());
        await c.setLocalDescription(await c.createAnswer()); send({ t: 'rtc', sdp: c.localDescription.toJSON() });
      } else if (o.sdp && pc) await pc.setRemoteDescription(o.sdp);
      if (o.ice) { if (pc?.remoteDescription) await pc.addIceCandidate(o.ice); else early.push(o.ice); }
      if (pc?.remoteDescription) for (const i of early.splice(0)) await pc.addIceCandidate(i);
    } catch (e) { console.warn('[voice]', e); }
  }
  async function set(v) {
    if (v && !mic) {
      try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
      catch { toast('The microphone isn’t allowed. Outside VR, press “Microphone” on the start screen and choose Allow.', true, 8000); return false; }
    }
    on = !!v;
    if (!on) { mic?.getTracks().forEach((t) => t.stop()); mic = null; } // really off, not just quiet
    const s = pc?.getSenders()[0]; if (s) await s.replaceTrack(track()).catch(() => {});
    if (on && peer && !pc) begin().catch((e) => console.warn('[voice]', e));
    onChange?.(); return true;
  }
  /** How loud the other player is right now, 0 to 1 (for the tests). */
  let ear = null;
  function level() { if (!gain) return 0; if (!ear) { ear = gain.context.createAnalyser(); gain.connect(ear); } const b = new Float32Array(ear.fftSize); ear.getFloatTimeDomainData(b); return +b.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(3); }
  return {
    set, signal, level, get on() { return on; }, get state() { return pc?.connectionState || 'off'; },
    /** Somebody joined (or came back), or left: null. */
    peer(p, isHost) { drop(); peer = !!p; host = isHost; if (peer && on) begin().catch(() => {}); },
    update(camera, head) {
      if (!gain) return;
      let v = 1, side = 0;
      if (head) { _d.copy(head).sub(camera.position); const d = _d.length(); v = Math.max(0.35, Math.min(1, 1.6 / Math.max(1, d))); camera.getWorldDirection(_f); side = d > 0.2 ? Math.max(-0.8, Math.min(0.8, (_f.x * _d.z - _f.z * _d.x) / d)) : 0; }
      const t = gain.context.currentTime; gain.gain.setTargetAtTime(v, t, 0.08); pan.pan.setTargetAtTime(side, t, 0.08);
    },
  };
}
