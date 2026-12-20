// Wii light gun games for the headset: Dolphin runs on this Mac, its picture and sound go out as one stream, and the
// aim comes back as a Wii Remote. Dolphin hands over its own frames and sound (its "dump" options), so macOS never
// has to allow screen recording. They pass through a small disk in memory and are deleted as soon as they're read.
// It has its own settings and saves in <state>/wii, apart from your own Dolphin.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, execFile, spawnSync } = require('child_process');
const { createWatchers } = require('./watchers');

const RAM_MB = 384, GRACE_MS = 30000; // the game stops when nobody has watched it for this long
const MAX_BEHIND = 8;                 // frames on their way to the headset before new ones are skipped
const IEND = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args) => new Promise((ok, bad) => execFile(cmd, args, { timeout: 15000 }, (e, out, err) => (e ? bad(new Error(String(err || e.message).trim())) : ok(String(out)))));
const fail = (msg, code = 400) => Object.assign(new Error(msg), { code });

// The pad's buttons (js/systems.js numbering) on the Wii Remote. The trigger is B.
const BUTTONS = { 8: 'A', 3: 'A', 0: 'X', 9: 'Y', 1: 'START', 2: 'START', 10: 'Z', 4: 'D_UP', 5: 'D_DOWN', 6: 'D_LEFT', 7: 'D_RIGHT' };
const X = '(0.5 + (`Axis MAIN X +` - `Axis MAIN X -`) * 0.5)', Y = '(0.5 + (`Axis MAIN Y +` - `Axis MAIN Y -`) * 0.5)';
const SEEN = '(1 - `Button L`) * 0.1'; // the remote's camera sees nothing while you point away from the TV
const INI = {
  Dolphin: `[General]\nHotkeysRequireFocus = False\n[Analytics]\nPermissionAsked = True\nEnabled = False\n[AutoUpdate]\nUpdateTrack =\n[Core]\nWiimoteSource0 = 1\nWiimoteSource1 = 1\n[Interface]\nConfirmStop = False\nSkipNKitWarning = True\nUsePanicHandlers = False\nPauseOnFocusLost = False\n[Input]\nBackgroundInput = True\n[DSP]\nVolume = 0\nDumpAudio = True\nDumpAudioSilent = True\n[Movie]\nDumpFrames = True\nDumpFramesSilent = True\n[Display]\nRenderWindowWidth = 640\nRenderWindowHeight = 512\nRenderToMain = False\nFullscreen = False\n`,
  GFX: '[Settings]\nInternalResolution = 1\nDumpFramesAsImages = True\nPNGCompressionLevel = 0\nShowFPS = False\n', // level 0: anything higher slows the game down
  WiimoteNew: ['gun', 'gun2'].map((pipe, i) => [`[Wiimote${i + 1}]`, `Device = Pipe/0/${pipe}`, 'Source = 1', 'Buttons/A = `Button A`', 'Buttons/B = `Button B`', 'Buttons/1 = `Button X`', 'Buttons/2 = `Button Y`', 'Buttons/+ = `Button START`', 'Buttons/- = `Button Z`',
    ...['Up', 'Down', 'Left', 'Right'].map((d) => `D-Pad/${d} = \`Button D_${d.toUpperCase()}\``),
    'IRPassthrough/Enabled = True', `IRPassthrough/Object 1 X = ${X} - 0.1`, `IRPassthrough/Object 1 Y = ${Y}`, `IRPassthrough/Object 1 Size = ${SEEN}`,
    `IRPassthrough/Object 2 X = ${X} + 0.1`, `IRPassthrough/Object 2 Y = ${Y}`, `IRPassthrough/Object 2 Size = ${SEEN}`].join('\n') + '\n').join(''),
};
// Where the remote's camera sees the sensor bar when you aim at x, y of the picture (0…1). Measured in House of the Dead.
const camera = (x, y) => [0.5 - (x * 640 - 319) / 1445, 0.5 + (y * 512 - 140) / 865];

// Save states and reset are Dolphin's own hotkeys, pressed through a pipe of their own.
INI.Hotkeys = ['[Hotkeys]', 'Device = Pipe/0/keys', 'Save State/Save State Slot 1 = `Button A`', 'Load State/Load State Slot 1 = `Button B`', 'General/Reset = `Button X`'].join('\n') + '\n';
const KEYS = { save: 'A', load: 'B', reset: 'X' };

function pixels(png) { // an uncompressed PNG from Dolphin → raw RGB
  let p = 8, w = 0, h = 0; const parts = [];
  while (p + 12 <= png.length) {
    const len = png.readUInt32BE(p), type = png.toString('latin1', p + 4, p + 8);
    if (type === 'IHDR') { w = png.readUInt32BE(p + 8); h = png.readUInt32BE(p + 12); if (png[p + 16] !== 8 || png[p + 17] !== 2) throw new Error('unexpected picture format'); }
    else if (type === 'IDAT') parts.push(png.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const z = zlib.inflateSync(Buffer.concat(parts)), s = w * 3, out = Buffer.allocUnsafe(s * h);
  for (let y = 0; y < h; y++) { if (z[y * (s + 1)]) throw new Error('unexpected picture filter'); z.copy(out, y * s, y * (s + 1) + 1, (y + 1) * (s + 1)); }
  return { w, h, data: out };
}

function createWii({ stateDir, dolphinApp, findRom, log = console.log }) {
  const user = path.join(stateDir, 'wii'), dump = path.join(user, 'Dump'), devFile = path.join(user, 'ramdisk'), pidFile = path.join(user, 'pid');
  const bin = () => path.join(dolphinApp(), 'Contents', 'MacOS', 'Dolphin');
  const ffmpeg = () => ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find((f) => fs.existsSync(f));
  let game = null, busy = Promise.resolve();
  const turn = (f) => { const p = busy.then(f); busy = p.catch(() => {}); return p; }; // open and close never overlap

  async function ramDisk() {
    leftovers();
    fs.mkdirSync(dump, { recursive: true });
    const dev = (await run('/usr/bin/hdiutil', ['attach', '-nomount', `ram://${RAM_MB * 2048}`])).trim().split(/\s/)[0];
    if (!/^\/dev\/disk\d+$/.test(dev)) throw new Error('could not make a memory disk');
    fs.writeFileSync(devFile, dev);
    const name = 'RetroDen' + process.pid;
    await run('/sbin/newfs_apfs', ['-v', name, dev]);
    let vol = null;
    for (let i = 0; i < 20 && !vol; i++) { vol = (await run('/usr/sbin/diskutil', ['list'])).split('\n').find((l) => l.includes(name))?.trim().split(/\s+/).pop(); if (!vol) await sleep(150); }
    if (!vol) throw new Error('could not set up the memory disk');
    await run('/usr/sbin/diskutil', ['mount', 'nobrowse', '-mountPoint', dump, vol]);
    for (const d of ['Frames', 'Audio']) fs.mkdirSync(path.join(dump, d), { recursive: true });
  }
  function leftovers() { // a game still running because an earlier helper was killed: only ours, never your own Dolphin
    let pid = 0; try { pid = +fs.readFileSync(pidFile, 'utf8'); } catch {}
    if (pid > 1 && String(spawnSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout).includes(`-u ${user} -b`)) try { process.kill(pid, 'SIGKILL'); } catch {}
    try { fs.unlinkSync(pidFile); } catch {}
    ejectSync();
  }
  function ejectSync() {
    let dev; try { dev = fs.readFileSync(devFile, 'utf8').trim(); } catch { return; }
    // only ever a memory disk, and only the one mounted here
    if (/^\/dev\/disk\d+$/.test(dev) && String(spawnSync('/usr/bin/hdiutil', ['info'], { encoding: 'utf8' }).stdout).split('================').some((b) => b.includes('ram://') && new RegExp(`^${dev}\\s`, 'm').test(b))) {
      spawnSync('/sbin/umount', ['-f', dump], { stdio: 'ignore' });
      spawnSync('/usr/bin/hdiutil', ['detach', dev, '-force'], { stdio: 'ignore' });
    }
    try { fs.unlinkSync(devFile); } catch {}
  }

  function open({ file }) { return turn(async () => {
    if (typeof file !== 'string' || !/\.(wbfs|rvz|wia|ciso|gcz|iso)$/i.test(file)) throw fail('That is not a Wii game');
    const rom = findRom(file);
    if (!fs.existsSync(rom)) throw fail('The game file is missing on the Mac', 404);
    if (!fs.existsSync(bin())) throw fail('Dolphin is needed on the Mac for Wii games');
    if (!ffmpeg()) throw fail('ffmpeg is needed on the Mac for Wii games');
    await shut(game);
    fs.mkdirSync(path.join(user, 'Config'), { recursive: true }); fs.mkdirSync(path.join(user, 'Pipes'), { recursive: true });
    for (const k in INI) fs.writeFileSync(path.join(user, 'Config', k + '.ini'), INI[k]);
    const fifos = ['gun', 'gun2', 'keys'].map((n) => path.join(user, 'Pipes', n)); // one per player, and one for Dolphin itself
    for (const f of fifos) if (!fs.existsSync(f)) await run('/usr/bin/mkfifo', [f]);
    const g = { id: crypto.randomBytes(12).toString('hex'), res: null, seq: 0, ack: 0, next: 1, seen: Date.now(), enc: null, gameId: /\[([A-Z0-9]{6})\]/.exec(file)?.[1] || '', wav: null, wavPos: 0, guns: [], timers: [], dead: false, watchers: createWatchers({ onLeave: () => { if (!g.dead) { letGo(g, 0); letGo(g, 1); } } }) };
    try {
      await ramDisk();
      for (const f of fifos) g.guns.push({ pipe: fs.openSync(f, fs.constants.O_RDWR | fs.constants.O_NONBLOCK), hold: 0, down: false, downAt: 0 });
      const p = g.proc = spawn(bin(), ['-u', user, '-b', '-e', rom], { stdio: 'ignore' });
      fs.writeFileSync(pidFile, String(p.pid || ''));
      p.on('error', () => ended(g)); p.on('exit', () => { g.proc = null; ended(g); });
      spawn('/usr/bin/caffeinate', ['-d', '-i', '-w', String(p.pid)], { stdio: 'ignore' }).on('error', () => {}); // the Mac's screen must stay on, or Dolphin stops drawing
    } catch (e) { game = g; await shut(g); throw fail('Could not start the game: ' + e.message, 500); }
    game = g; aim(g, 0, 0.5, 0.5); aim(g, 1, 0.5, 0.5); send(g, 1, 'PRESS L'); // player 2 points nowhere until somebody joins
    const every = (ms, f) => g.timers.push(setInterval(() => { if (!g.dead) try { f(); } catch (e) { if (!g.err) { g.err = true; log('[retroden] wii: ' + (e.message || e)); } } }, ms));
    every(2, () => frames(g)); every(8, () => sound(g)); every(1000, () => tidy(g));
    log('[retroden] Wii game started for the headset');
    return { ok: true, id: g.id };
  }); }
  function ended(g) { if (game === g && !g.dead) { say(g, { ended: true }); turn(() => shut(g)); } }
  async function shut(g) {
    if (!g || g.dead) return;
    g.dead = true; if (game === g) game = null;
    for (const t of g.timers) clearInterval(t);
    for (const n of g.guns) clearTimeout(n.hold);
    try { g.res?.end(); } catch {} g.watchers.end();
    g.enc?.ff.kill('SIGKILL');
    if (g.proc) { const p = g.proc, gone = new Promise((r) => p.on('exit', r)); p.kill(); if (!(await Promise.race([gone.then(() => true), sleep(4000)]))) { p.kill('SIGKILL'); await Promise.race([gone, sleep(1000)]); } }
    for (const n of g.guns) try { fs.closeSync(n.pipe); } catch {}
    ejectSync();
    log('[retroden] Wii game stopped');
  }

  // ---------- picture and sound out: [type][length][data]. 1 = frame number + JPEG, 2 = 32 kHz stereo sound, 3 = JSON
  function put(g, type, ...parts) {
    const head = Buffer.alloc(5); head[0] = type; head.writeUInt32LE(parts.reduce((n, b) => n + b.length, 0), 1);
    g.watchers.put(head, type, g.seq, parts);
    const r = g.res; if (!r || r.destroyed) return;
    r.cork(); r.write(head); for (const b of parts) r.write(b); r.uncork();
  }
  const say = (g, o) => put(g, 3, Buffer.from(JSON.stringify(o)));
  function frames(g) {
    const dir = path.join(dump, 'Frames'); let png = null;
    for (;;) {
      const f = path.join(dir, `framedump_${g.next}.png`); let b;
      try { b = fs.readFileSync(f); } catch { break; }
      if (b.length < 60 || !b.subarray(-8).equals(IEND)) break; // still being written
      fs.unlinkSync(f); g.next++; g.last = Date.now(); png = b; // several waiting: only the newest is worth sending
    }
    if (!png || !g.res) return;
    if (g.seq - g.ack > MAX_BEHIND || g.res.writableLength > 400000) return; // the Wi-Fi is behind: skip this one
    const { w, h, data } = pixels(png), e = encoder(g, w, h);
    if (e.ff.stdin.writableLength > data.length * 4) return;
    e.ff.stdin.write(data); e.ff.stdin.write(data); // ffmpeg only lets go of a frame when the next one comes: the copy pushes it out
  }
  function encoder(g, w, h) {
    if (g.enc && g.enc.w === w && g.enc.h === h) return g.enc;
    g.enc?.ff.kill('SIGKILL');
    const ff = spawn(ffmpeg(), ['-loglevel', 'error', '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', `${w}x${h}`, '-framerate', '60', '-threads', '1', '-i', '-',
      '-fps_mode', 'passthrough', '-vf', 'select=not(mod(n\\,2))', '-filter_threads', '1', '-threads', '1', '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '4', '-flush_packets', '1', '-f', 'image2pipe', '-'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const e = { ff, w, h }; let cur = [];
    ff.stdin.on('error', () => {}); ff.on('error', () => {});
    ff.on('exit', () => { if (g.enc === e) g.enc = null; });
    ff.stdout.on('data', (b) => {
      cur.push(b);
      if (b[b.length - 1] !== 0xd9 || (b.length > 1 && b[b.length - 2] !== 0xff)) return; // FF D9 ends a JPEG (and never occurs inside one)
      const n = Buffer.alloc(4); n.writeUInt32LE(++g.seq, 0); put(g, 1, n, ...cur); cur = [];
    });
    return g.enc = e;
  }
  function sound(g) {
    if (!g.wav) return;
    const n = g.wav.size() - g.wavPos - ((g.wav.size() - g.wavPos) % 4); if (n <= 0) return;
    if (n > 64000) { g.wavPos += n - 12800; return; } // half a second behind: catch up
    const b = Buffer.allocUnsafe(n), got = fs.readSync(g.wav.fd, b, 0, n, g.wavPos); g.wavPos += got;
    if (g.res && g.res.writableLength < 1e6) put(g, 2, b.subarray(0, got));
  }
  function tidy(g) {
    const dir = path.join(dump, 'Audio');
    const files = fs.readdirSync(dir).map((f) => path.join(dir, f)), wav = files.filter((f) => /dspdump\d*\.wav$/.test(f)).sort((a, b) => fs.statSync(b).birthtimeMs - fs.statSync(a).birthtimeMs)[0];
    if (wav && wav !== g.wav?.file) { if (g.wav) fs.closeSync(g.wav.fd); const fd = fs.openSync(wav, 'r'); g.wav = { file: wav, fd, size: () => fs.fstatSync(fd).size }; g.wavPos = Math.max(44, g.wav.size() - (g.wav.size() % 4)); }
    // cutting a file Dolphin is still writing frees its memory; Dolphin carries on where it was
    for (const f of files) if (fs.statSync(f).blocks * 512 > 24e6) fs.truncateSync(f, 0);
    if (Date.now() - (g.last || Date.now()) > 700) { // frame numbers jumped or restarted
      const all = fs.readdirSync(path.join(dump, 'Frames')).map((f) => +(/^framedump_(\d+)\.png$/.exec(f)?.[1] || 0)).filter(Boolean);
      if (all.length && !all.includes(g.next)) g.next = Math.min(...all);
    }
    if (g.res) g.seen = Date.now();
    else if (Date.now() - g.seen > GRACE_MS) turn(() => shut(g));
  }
  function need(id) { if (!game || game.dead || game.id !== id) throw fail('That game is not running', 404); return game; }
  function stream(id, req, res, view) {
    const g = need(id);
    if (view) { // player 2
      g.watchers.add(view, res, g.seq); req.socket.setNoDelay(true);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      return say(g, { hello: true });
    }
    if (g.res) try { g.res.end(); } catch {}
    req.socket.setNoDelay(true);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    g.res = res; g.ack = g.seq; g.seen = Date.now(); say(g, { hello: true });
    res.on('close', () => { if (g.res === res) { g.res = null; g.seen = Date.now(); if (!g.dead) { letGo(g, 0); letGo(g, 1); } } });
  }

  // ---------- aim and buttons in. Player 0 started the game, player 1 joined it; each has a Wii Remote.
  const letGo = (g, p) => { trigger(g, p, false); send(g, p, ...new Set(Object.values(BUTTONS).map((b) => 'RELEASE ' + b)), 'PRESS L'); };
  function send(g, p, ...lines) { const n = g.guns[p]; if (n) try { fs.writeSync(n.pipe, lines.join('\n') + '\n'); } catch (e) { if (e.code !== 'EAGAIN') throw e; } }
  // The state's file tells when Dolphin has finished; its name starts with the game's id.
  const states = path.join(user, 'StateSaves');
  const stateFile = (g) => { try { return fs.readdirSync(states).filter((f) => f.endsWith('.s01') && (!g.gameId || f.startsWith(g.gameId))).map((f) => ({ f, at: fs.statSync(path.join(states, f)).mtimeMs, size: fs.statSync(path.join(states, f)).size })).sort((a, b) => b.at - a.at)[0] || null; } catch { return null; } };
  async function key(g, what) {
    if (g.keying) return; g.keying = true;
    try {
      const was = stateFile(g), t = Date.now();
      if (what === 'load' && !was) return say(g, { note: 'No saved state yet' });
      send(g, 2, 'PRESS ' + KEYS[what]); await sleep(120); if (!g.dead) send(g, 2, 'RELEASE ' + KEYS[what]);
      if (what !== 'save') { await sleep(500); return say(g, { note: what === 'load' ? 'State loaded' : 'Reset' }); }
      for (let size = -1; Date.now() - t < 8000 && !g.dead;) { await sleep(250); const s = stateFile(g); if (s && s.at >= t - 1000 && s.at !== was?.at) { if (s.size === size && size > 0) return say(g, { note: 'State saved' }); size = s.size; } }
      if (!g.dead) say(g, { note: 'Could not save the state' });
    } finally { g.keying = false; }
  }
  function aim(g, p, x, y) { const c = camera(x, y).map((v) => Math.max(0, Math.min(1, v)).toFixed(4)); send(g, p, 'RELEASE L', `SET MAIN ${c[0]} ${c[1]}`); }
  function trigger(g, p, on) { // held for at least 3 frames, or the game can miss it
    const n = g.guns[p]; if (!n) return;
    if (on) { clearTimeout(n.hold); n.hold = 0; if (!n.down) { n.down = true; n.downAt = Date.now(); send(g, p, 'PRESS B'); } }
    else if (n.down && !n.hold) n.hold = setTimeout(() => { n.hold = 0; n.down = false; if (!g.dead) send(g, p, 'RELEASE B'); }, Math.max(0, n.downAt + 55 - Date.now()));
  }
  function input({ id, ack, ev, view }) {
    const g = need(id);
    if (view) g.watchers.ack(view, ack); else if (Number.isInteger(ack) && ack > g.ack && ack <= g.seq) g.ack = ack;
    for (const e of (Array.isArray(ev) ? ev : []).slice(0, 100)) {
      if (!Array.isArray(e)) continue;
      if (e[0] === 'aim' && Number.isFinite(e[1]) && Number.isFinite(e[2])) aim(g, e[3] === 1 ? 1 : 0, e[1], e[2]);
      else if (e[0] === 'off') send(g, e[1] === 1 ? 1 : 0, 'PRESS L');
      else if (e[0] === 'pull') trigger(g, e[2] === 1 ? 1 : 0, !!e[1]);
      else if (Object.hasOwn(KEYS, e[0])) key(g, e[0]).catch(() => {});
      else if (e[0] === 'btn' && Object.hasOwn(BUTTONS, e[1])) send(g, e[3] === 1 ? 1 : 0, (e[2] ? 'PRESS ' : 'RELEASE ') + BUTTONS[e[1]]);
    }
    return { ok: true };
  }
  const close = ({ id }) => turn(async () => { if (game && game.id === id) await shut(game); return { ok: true }; });
  const stop = () => { const g = game; game = null; if (g) { g.dead = true; for (const t of g.timers) clearInterval(t); g.enc?.ff.kill('SIGKILL'); g.proc?.kill('SIGKILL'); } ejectSync(); };
  leftovers();
  return { open, stream, input, close, stop, running: () => !!game, pid: () => game?.proc?.pid || null };
}
module.exports = { createWii, camera, pixels };
