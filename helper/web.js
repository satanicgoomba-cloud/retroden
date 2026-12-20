// RetroDen micro browsers: one hidden Chrome on this Mac, one tab per TV that has gone online through a dial-up modem.
// Each tab's picture and sound are captured by a small host page in the same Chrome and sent to the RetroDen page
// over WebRTC, so the TV shows a live site with its CRT look. Clicks, scrolling and typing come back through here.
// Chrome's own speaker output is off: sound only plays on the TVs. No dependencies (Node's built-in WebSocket).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CAPTURE_TITLE = 'RDCAPTURE-' + process.pid;
const IDLE_MS = 10 * 60 * 1000; // Chrome quits once no TV has been online for this long
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Links that open a new window open in the same tab (a TV has one screen)
const TAB_SCRIPT = `(() => {
  window.open = function (u) { if (u) location.href = new URL(u, location.href).href; return window; };
  document.addEventListener('click', (e) => { const a = e.target && e.target.closest && e.target.closest('a[target]'); if (a) a.target = '_self'; }, true);
})();`;

const HOST_PAGE = `<!doctype html><meta charset="utf-8"><title>RetroDen web host</title><script>
const caps = {};
async function capture(key, w, h) {
  const s = await navigator.mediaDevices.getDisplayMedia({
    video: { resizeMode: 'none', frameRate: { ideal: 30, max: 30 } }, // the tab's own pixels, following its size
    audio: { suppressLocalAudioPlayback: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
    preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude', systemAudio: 'exclude',
  });
  const v = s.getVideoTracks()[0]; if (v) v.contentHint = 'motion';
  stop(key); caps[key] = { stream: s, pcs: {} };
  return s.getTracks().map((t) => t.kind);
}
async function offer(key, view) { // view: '' is who dialled up, anything else another player watching the same tab
  const c = caps[key]; if (!c) throw new Error('not captured');
  if (c.pcs[view]) c.pcs[view].close();
  else if (Object.keys(c.pcs).length > 3) throw new Error('Too many viewers');
  const pc = c.pcs[view] = new RTCPeerConnection();
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { pc.close(); if (c.pcs[view] === pc) delete c.pcs[view]; } };
  for (const t of c.stream.getTracks()) {
    const snd = pc.addTrack(t, c.stream);
    if (t.kind === 'video') { // H.264 first: hardware encode on the Mac, hardware decode on the Quest
      const tr = pc.getTransceivers().find((x) => x.sender === snd), caps = RTCRtpSender.getCapabilities('video').codecs;
      const rank = (c) => /h264/i.test(c.mimeType) ? (/42e01f/.test(c.sdpFmtpLine || '') ? 0 : 1) : /vp8/i.test(c.mimeType) ? 2 : 3;
      try { tr.setCodecPreferences(caps.slice().sort((a, b) => rank(a) - rank(b))); } catch (e) {}
    }
    if (t.kind === 'video') { const p = snd.getParameters(); p.encodings = [{ maxBitrate: 6000000, maxFramerate: 30 }]; p.degradationPreference = 'maintain-framerate'; snd.setParameters(p).catch(() => {}); }
  }
  const o = await pc.createOffer();
  o.sdp = o.sdp.replace(/(a=fmtp:\\d+ .*useinbandfec=1)/g, '$1;stereo=1;sprop-stereo=1;maxaveragebitrate=192000');
  await pc.setLocalDescription(o);
  await new Promise((r) => { if (pc.iceGatheringState === 'complete') return r(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r()); setTimeout(r, 2500); });
  return JSON.stringify(pc.localDescription);
}
async function answer(key, a, view) {
  const c = caps[key]; if (!c || !c.pcs[view]) throw new Error('no offer');
  const d = JSON.parse(a);
  // start the video at a sharp bitrate instead of ramping up from ~300 kbps
  const BR = 'x-google-start-bitrate=4000;x-google-min-bitrate=1500;x-google-max-bitrate=8000';
  const vid = new Set([...d.sdp.matchAll(/a=rtpmap:(\\d+) (H264|VP8|VP9|AV1)\\/90000/g)].map((m) => m[1]));
  const lines = d.sdp.split('\\r\\n'), out = [];
  for (const l of lines) {
    const f = l.match(/^a=fmtp:(\\d+) (.*)$/);
    if (f && vid.has(f[1])) { out.push(l + ';' + BR); vid.delete('f' + f[1]); continue; }
    out.push(l);
    const r = l.match(/^a=rtpmap:(\\d+) (H264|VP8|VP9|AV1)\\/90000$/);
    if (r && !lines.some((x) => x.startsWith('a=fmtp:' + r[1] + ' '))) out.push('a=fmtp:' + r[1] + ' ' + BR);
  }
  d.sdp = out.join('\\r\\n');
  await c.pcs[view].setRemoteDescription(d); return true;
}
function stop(key) { const c = caps[key]; if (!c) return; for (const v in c.pcs) try { c.pcs[v].close(); } catch (e) {} c.stream.getTracks().forEach((t) => t.stop()); delete caps[key]; }
function size(key) { const c = caps[key]; const st = c && c.stream.getVideoTracks()[0]?.getSettings(); return st ? [Math.round(st.width / (st.screenPixelRatio || 1)), Math.round(st.height / (st.screenPixelRatio || 1))] : null; }
async function scale(key, w, h) { const t = caps[key]?.stream.getVideoTracks()[0]; if (t) await t.applyConstraints({ resizeMode: 'crop-and-scale', width: { max: w }, height: { max: h }, frameRate: { ideal: 30, max: 30 } }); return size(key); }
function alive(key) { const c = caps[key]; return !!c && c.stream.getTracks().some((t) => t.readyState === 'live'); }
</script>`;

const VK = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 };

// TV browsers may only visit the internet: never this Mac (the helper, its settings page, other local apps)
// or anything else on the home network. Checked on every address typed, and enforced inside each TV tab.
const PRIVATE_V4 = /^(0|10|127)\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^192\.168\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
function isLocalHost(host, extra = []) {
  host = String(host || '').toLowerCase().replace(/\.$/, '');
  return !host || host.startsWith('[') || host.includes(':') || PRIVATE_V4.test(host) || /^\d+$/.test(host)
    || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')
    || extra.includes(host);
}
function blockPatterns(extra = []) {
  const hosts = ['localhost', '*.localhost', '*.local', '*.internal', '0.*', '10.*', '127.*', '169.254.*', '192.168.*', '[*',
    ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*`), ...Array.from({ length: 64 }, (_, i) => `100.${64 + i}.*`), ...extra];
  return hosts.flatMap((h) => h.endsWith('*') ? [`*://${h}`] : [`*://${h}/*`, `*://${h}:*`]);
}

function createWeb({ stateDir, helperUrl, chromeApp, localHosts = () => [], log = console.log }) {
  const profile = path.join(stateDir, 'web-profile');
  let proc = null, ws = null, starting = null, seq = 0, ua = '', hostSession = null, idleTimer = null;
  const pending = new Map();
  const tabs = new Map(); // tv key -> { targetId, sessionId, w, h }

  const chromeBin = () => path.join(chromeApp(), 'Contents', 'MacOS', 'Google Chrome');
  function cmd(method, params = {}, sessionId) {
    if (!ws || ws.readyState !== 1) return Promise.reject(new Error('browser not running'));
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const t = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timed out')); }, 20000);
      pending.set(id, (d) => { clearTimeout(t); d.error ? reject(new Error(d.error.message)) : resolve(d.result); });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  async function evaluate(sessionId, expression, userGesture) {
    const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: !!userGesture }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }

  async function start() {
    if (ws && ws.readyState === 1) return;
    if (starting) return starting;
    starting = (async () => {
      if (!fs.existsSync(chromeBin())) throw new Error('Google Chrome is needed for the TV browsers: install it in /Applications');
      fs.mkdirSync(profile, { recursive: true });
      try { fs.unlinkSync(path.join(profile, 'DevToolsActivePort')); } catch {}
      proc = spawn(chromeBin(), ['--headless=new', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
        '--auto-select-tab-capture-source-by-title=' + CAPTURE_TITLE, '--autoplay-policy=no-user-gesture-required',
        '--disable-audio-output', // sound goes to the TVs only, never out of the Mac's speakers
        '--disable-features=WebRtcHideLocalIpsWithMdns', '--window-size=2200,1700', '--screen-info={0,0 2560x1600 devicePixelRatio=1}', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
      proc.on('exit', () => { proc = null; ws = null; hostSession = null; tabs.clear(); });
      let port = 0;
      for (let i = 0; i < 80 && !port; i++) { await sleep(150); try { port = +fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
      if (!port) throw new Error('Chrome did not start');
      const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      ua = (ver['User-Agent'] || '').replace('HeadlessChrome', 'Chrome');
      ws = new WebSocket(ver.webSocketDebuggerUrl);
      await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error('could not reach Chrome')); });
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
        // a page that opens its own window (not one of the TVs): close it, nobody could see or steer it
        // every page or frame load in a TV tab (links, redirects, scripts) passes through here: local addresses fail
        if (d.method === 'Fetch.requestPaused' && d.sessionId) {
          let local = true; try { const u = new URL(d.params.request.url); local = !/^(https?|data|blob|about):$/.test(u.protocol) || (/^https?:$/.test(u.protocol) && isLocalHost(u.hostname, localHosts())); } catch {}
          if (local) cmd('Fetch.failRequest', { requestId: d.params.requestId, errorReason: 'BlockedByClient' }, d.sessionId).catch(() => {});
          else cmd('Fetch.continueRequest', { requestId: d.params.requestId }, d.sessionId).catch(() => {});
          return;
        }
        const ti = d.method === 'Target.targetCreated' && d.params.targetInfo;
        if (ti && ti.type === 'page' && ti.openerId) cmd('Target.closeTarget', { targetId: ti.targetId }).catch(() => {});
      };
      ws.onclose = () => { ws = null; hostSession = null; for (const [, f] of pending) f({ error: { message: 'browser closed' } }); pending.clear(); };
      await cmd('Target.setDiscoverTargets', { discover: true });
      const { targetId } = await cmd('Target.createTarget', { url: helperUrl() + '/web/host' });
      hostSession = (await cmd('Target.attachToTarget', { targetId, flatten: true })).sessionId;
      for (let i = 0; i < 50; i++) { await sleep(100); try { if (await evaluate(hostSession, 'typeof capture === "function"')) break; } catch {} }
      log('[retroden] TV browser started');
    })();
    try { await starting; } catch (e) { stopChrome(); throw e; } finally { starting = null; }
  }
  function stopChrome() {
    try { ws && ws.close(); } catch {}
    if (proc) { try { proc.kill(); } catch {} }
    proc = null; ws = null; hostSession = null; tabs.clear();
  }
  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!tabs.size && proc) { log('[retroden] TV browser idle, closing'); stopChrome(); } }, IDLE_MS);
  }

  function normalizeUrl(u) {
    u = String(u || '').trim();
    if (!u) return 'https://duckduckgo.com/';
    if (!/^https?:\/\//i.test(u)) u = /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(u) ? 'https://' + u : 'https://duckduckgo.com/?q=' + encodeURIComponent(u);
    let host; try { host = new URL(u).hostname; } catch { throw Object.assign(new Error('That address is not valid'), { code: 400 }); }
    if (isLocalHost(host, localHosts())) throw Object.assign(new Error('The TV browsers only go to the internet, not to this Mac or your home network'), { code: 400 });
    return u;
  }

  let opening = Promise.resolve();
  function open(args) { const p = opening.then(() => openNow(args)); opening = p.catch(() => {}); return p; } // one capture at a time (it picks the tab by title)
  async function openNow({ tv, url, w = 1024, h = 768 }) {
    if (typeof tv !== 'string' || !tv) throw new Error('tv required');
    w = Math.max(320, Math.min(1920, Math.round(+w) || 1024)); h = Math.max(240, Math.min(1440, Math.round(+h) || 768));
    const target = url === undefined ? undefined : normalizeUrl(url); // refuse local addresses before anything opens
    await start(); touch();
    let t = tabs.get(tv);
    if (t && !(await evaluate(hostSession, `alive(${JSON.stringify(tv)})`).catch(() => false))) { await close({ tv }).catch(() => {}); t = null; }
    if (!t) {
      // its own window at the TV's size, so it keeps rendering at full size while the host page has focus
      const { targetId } = await cmd('Target.createTarget', { url: 'about:blank', newWindow: true, width: w, height: h });
      const { sessionId } = await cmd('Target.attachToTarget', { targetId, flatten: true });
      t = { targetId, sessionId, w, h };
      tabs.set(tv, t);
      await cmd('Page.enable', {}, sessionId);
      await cmd('Network.enable', {}, sessionId);
      await cmd('Network.setBlockedURLs', { urls: blockPatterns(localHosts()) }, sessionId); // images, scripts, fetches…
      await cmd('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] }, sessionId); // …and page loads
      await fit(targetId, sessionId, w, h);
      await cmd('Page.addScriptToEvaluateOnNewDocument', { source: TAB_SCRIPT }, sessionId);
      if (ua) await cmd('Emulation.setUserAgentOverride', { userAgent: ua }, sessionId);
      await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
      // the host page picks this tab by its title, then the tab goes to the site (the capture follows it)
      await evaluate(sessionId, `document.title = ${JSON.stringify(CAPTURE_TITLE)}`);
      await cmd('Page.bringToFront', {}, hostSession).catch(() => {}); // getDisplayMedia needs the host page focused
      try { await evaluate(hostSession, `capture(${JSON.stringify(tv)}, ${w}, ${h})`, true); }
      catch (e) { await close({ tv }).catch(() => {}); throw new Error('Could not capture the TV browser: ' + e.message); }
      await evaluate(sessionId, 'document.title = ""');
      // Chrome's "sharing this tab" bar covers part of the window once the capture starts (the page isn't told),
      // so grow the window by what the capture is missing
      try {
        const { windowId } = await cmd('Browser.getWindowForTarget', { targetId });
        for (let tries = 0; tries < 4; tries++) {
          await sleep(150);
          const got = await evaluate(hostSession, `size(${JSON.stringify(tv)})`);
          if (!got || (got[0] >= w && got[1] >= h)) break;
          const { bounds } = await cmd('Browser.getWindowBounds', { windowId });
          await cmd('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + Math.max(0, w - got[0]), height: bounds.height + Math.max(0, h - got[1]) } });
        }
      } catch {}
      await evaluate(hostSession, `scale(${JSON.stringify(tv)}, ${w}, ${h})`).catch(() => {}); // send w×h, not the screen's pixel density
      if (target !== undefined) await cmd('Page.navigate', { url: target }, sessionId);
    } else if (url) await cmd('Page.navigate', { url: target }, t.sessionId);
    return { ok: true };
  }
  // grow the tab's window so its page area (not the window) is exactly w×h
  async function fit(targetId, sessionId, w, h) {
    try {
      const { windowId } = await cmd('Browser.getWindowForTarget', { targetId });
      for (let tries = 0; tries < 3; tries++) {
        const inner = await evaluate(sessionId, '[innerWidth, innerHeight]');
        if (inner[0] === w && inner[1] === h) return;
        const { bounds } = await cmd('Browser.getWindowBounds', { windowId });
        await cmd('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + w - inner[0], height: bounds.height + h - inner[1] } });
        for (let i = 0; i < 20; i++) { await sleep(50); const n = await evaluate(sessionId, '[innerWidth, innerHeight]'); if (n[0] !== inner[0] || n[1] !== inner[1]) break; }
      }
    } catch {}
  }
  const viewer = (v) => JSON.stringify(/^[\w-]{1,40}$/.test(v || '') ? v : '');
  async function offer({ tv, view }) { const t = need(tv); touch(); return { sdp: await evaluate(hostSession, `offer(${JSON.stringify(tv)}, ${viewer(view)})`), w: t.w, h: t.h }; }
  async function answer({ tv, sdp, view }) { need(tv); await evaluate(hostSession, `answer(${JSON.stringify(tv)}, ${JSON.stringify(String(sdp))}, ${viewer(view)})`); return { ok: true }; }
  function need(tv) { const t = tabs.get(tv); if (!t || !ws) throw Object.assign(new Error('That TV is not online'), { code: 404 }); return t; }

  async function input({ tv, events }) {
    const t = need(tv); touch();
    for (const e of (Array.isArray(events) ? events : []).slice(0, 60)) {
      const x = Math.max(0, Math.min(1, +e.x || 0)) * t.w, y = Math.max(0, Math.min(1, +e.y || 0)) * t.h;
      if (e.t === 'move') await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: e.b ? 1 : 0 }, t.sessionId);
      else if (e.t === 'down' || e.t === 'up') await cmd('Input.dispatchMouseEvent', { type: e.t === 'down' ? 'mousePressed' : 'mouseReleased', x, y, button: 'left', buttons: e.t === 'down' ? 1 : 0, clickCount: 1 }, t.sessionId);
      else if (e.t === 'wheel') await cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: +e.dx || 0, deltaY: +e.dy || 0 }, t.sessionId);
      else if (e.t === 'text' && typeof e.text === 'string') await cmd('Input.insertText', { text: e.text.slice(0, 500) }, t.sessionId);
      else if (e.t === 'key' && typeof e.key === 'string') {
        const key = e.key.slice(0, 20), printable = key.length === 1;
        const vk = VK[key] || (printable ? key.toUpperCase().charCodeAt(0) : 0);
        const mods = (e.shift ? 8 : 0) | (e.ctrl ? 2 : 0) | (e.alt ? 1 : 0) | (e.meta ? 4 : 0);
        const text = printable && !e.ctrl && !e.meta ? key : key === 'Enter' ? '\r' : undefined;
        await cmd('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code: typeof e.code === 'string' ? e.code : '', windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text, unmodifiedText: text } : {}) }, t.sessionId);
        await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key, code: typeof e.code === 'string' ? e.code : '', windowsVirtualKeyCode: vk, modifiers: mods }, t.sessionId);
      }
    }
    return { ok: true };
  }
  async function nav({ tv, action, url }) {
    const t = need(tv); touch();
    if (action === 'go') await cmd('Page.navigate', { url: normalizeUrl(url) }, t.sessionId);
    else if (action === 'reload') await cmd('Page.reload', {}, t.sessionId);
    else if (action === 'back' || action === 'forward') {
      const h = await cmd('Page.getNavigationHistory', {}, t.sessionId);
      const e = h.entries[h.currentIndex + (action === 'back' ? -1 : 1)];
      if (e && e.url !== 'about:blank') await cmd('Page.navigateToHistoryEntry', { entryId: e.id }, t.sessionId);
    } else throw new Error('unknown action');
    return { ok: true };
  }
  async function state({ tv }) {
    const t = need(tv);
    const h = await cmd('Page.getNavigationHistory', {}, t.sessionId);
    const cur = h.entries[h.currentIndex] || {};
    // is the page waiting for typing? (so the headset can bring up its keyboard)
    const editable = await evaluate(t.sessionId, `(() => { let e = document.activeElement; for (let i = 0; e && i < 8; i++) { const n = e.shadowRoot?.activeElement || (e.tagName === 'IFRAME' && e.contentDocument?.activeElement); if (!n) break; e = n; }
      return !!e && (e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(e.type))); })()`).catch(() => false);
    return { editable: editable === true, url: cur.url || '', title: cur.title || '', back: h.currentIndex > 0 && h.entries[h.currentIndex - 1].url !== 'about:blank', forward: h.currentIndex < h.entries.length - 1 };
  }
  async function close({ tv }) {
    const t = tabs.get(tv); tabs.delete(tv); touch();
    if (hostSession) await evaluate(hostSession, `stop(${JSON.stringify(tv)})`).catch(() => {});
    if (t && ws) await cmd('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    return { ok: true };
  }
  const status = () => ({ running: !!ws, tvs: [...tabs.keys()], chrome: fs.existsSync(chromeBin()) });

  return { open, offer, answer, input, nav, state, close, status, stop: stopChrome, HOST_PAGE };
}

module.exports = { createWeb, isLocalHost, blockPatterns };
