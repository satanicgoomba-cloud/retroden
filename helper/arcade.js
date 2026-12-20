// Arcade games the browser's emulator doesn't have yet (Sega Model 2: The House of the Dead, Virtua Cop 2…) run on this
// Mac in RetroArch's FBNeo core and are streamed to the headset, the same way as the Wii games (helper/wii.js).
// The core runs in a small windowless program, helper/arcade-host.c, built here the first time it's needed.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { createWatchers } = require('./watchers');

const GRACE_MS = 30000; // the game stops when nobody has watched it for this long
const MAX_BEHIND = 8;   // frames on their way to the headset before new ones are skipped
const SOURCE = path.join(__dirname, 'arcade-host.c');
const fail = (msg, code = 400) => Object.assign(new Error(msg), { code });
const run = (cmd, args) => new Promise((ok, bad) => execFile(cmd, args, { timeout: 60000 }, (e, out, err) => (e ? bad(new Error(String(err || e.message).trim().slice(0, 400))) : ok(String(out)))));

function createArcade({ stateDir, corePath, findRom, log = console.log }) {
  const dir = path.join(stateDir, 'arcade');
  let game = null, busy = Promise.resolve();
  const turn = (f) => { const p = busy.then(f); busy = p.catch(() => {}); return p; }; // open and close never overlap

  async function host() { // one build per version of the source
    const name = 'host-' + crypto.createHash('sha256').update(fs.readFileSync(SOURCE)).digest('hex').slice(0, 12), bin = path.join(dir, name);
    if (fs.existsSync(bin)) return bin;
    // (asked first: without the tools, calling clang would pop up an installer on the Mac's screen)
    await run('/usr/bin/xcode-select', ['-p']).catch(() => { throw fail('Apple’s command line tools are needed on the Mac for this game: run “xcode-select --install” in Terminal'); });
    const tmp = bin + '.' + process.pid;
    await run('/usr/bin/clang', ['-O2', '-o', tmp, SOURCE, '-framework', 'CoreGraphics', '-framework', 'ImageIO', '-framework', 'CoreFoundation']);
    fs.renameSync(tmp, bin);
    for (const f of fs.readdirSync(dir)) if (/^host-/.test(f) && f !== name) try { fs.unlinkSync(path.join(dir, f)); } catch {}
    return bin;
  }

  function open({ file, gun }) { return turn(async () => {
    if (typeof file !== 'string' || !/\.zip$/i.test(file)) throw fail('That is not an arcade game');
    const rom = findRom(file);
    if (!fs.existsSync(rom)) throw fail('The game file is missing on the Mac', 404);
    const core = corePath();
    if (!core) throw fail('The FBNeo core is needed on the Mac for this game: RetroArch → Online Updater → Core Downloader → Arcade (FinalBurn Neo)');
    await shut(game);
    for (const d of ['system', 'saves', 'states']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const bin = await host().catch((e) => { throw e.code ? e : fail('Could not build the arcade player: ' + e.message, 500); });
    const g = { id: crypto.randomBytes(12).toString('hex'), res: null, seq: 0, ack: 0, seen: Date.now(), info: {}, dead: false, parts: [], have: 0, watchers: createWatchers({ onLeave: () => { if (!g.dead) { letGo(g, 0); letGo(g, 1); } } }) };
    const p = g.proc = spawn(bin, [core, rom, path.join(dir, 'system'), path.join(dir, 'saves'), gun ? '1' : '0', path.join(dir, 'states', path.basename(rom, path.extname(rom)) + '.state')], { stdio: ['pipe', 'pipe', 'ignore'] });
    game = g;
    p.stdin.on('error', () => {});
    p.stdout.on('data', (b) => read(g, b));
    p.on('error', () => ended(g)); p.on('exit', () => { g.proc = null; ended(g); });
    spawn('/usr/bin/caffeinate', ['-i', '-w', String(p.pid || process.pid)], { stdio: 'ignore' }).on('error', () => {}); // the Mac stays awake while you play
    g.timer = setInterval(() => { if (g.res) g.seen = Date.now(); else if (Date.now() - g.seen > GRACE_MS) turn(() => shut(g)); }, 1000);
    log('[retroden] arcade game started for the headset');
    return { ok: true, id: g.id };
  }); }
  function ended(g) { if (game === g && !g.dead) { say(g, { ended: true, error: g.info.error }); turn(() => shut(g)); } }
  async function shut(g) {
    if (!g || g.dead) return;
    g.dead = true; if (game === g) game = null;
    clearInterval(g.timer);
    try { g.res?.end(); } catch {} g.watchers.end();
    if (g.proc) { // its input closing tells it to save and stop
      const p = g.proc, gone = new Promise((r) => p.on('exit', () => r(true))); p.stdin.end();
      if (!(await Promise.race([gone, new Promise((r) => setTimeout(r, 2500))]))) { p.kill('SIGKILL'); await Promise.race([gone, new Promise((r) => setTimeout(r, 1000))]); }
    }
    log('[retroden] arcade game stopped');
  }

  // ---------- picture and sound out: [type][length][data]. 1 = frame number + JPEG, 2 = stereo sound, 3 = JSON
  function read(g, b) {
    g.parts.push(b); g.have += b.length;
    while (g.have >= 5) {
      if (g.parts[0].length < 5) g.parts = [Buffer.concat(g.parts)];
      const n = g.parts[0].readUInt32LE(1); if (g.have < 5 + n) return;
      const all = g.parts.length > 1 ? Buffer.concat(g.parts) : g.parts[0];
      got(g, all[0], all.subarray(5, 5 + n));
      g.have -= 5 + n; g.parts = g.have ? [all.subarray(5 + n)] : [];
    }
  }
  function got(g, type, d) {
    if (type === 3) { let o; try { o = JSON.parse(d); } catch { return; } Object.assign(g.info, o); if (o.note) return say(g, { note: o.note }); if (o.rate || o.aspect) say(g, { rate: o.rate, aspect: o.aspect }); return; }
    if (!g.res || g.dead) return;
    if (type === 2) { if (g.res.writableLength < 1e6) put(g, 2, d); return; }
    if (g.seq - g.ack > MAX_BEHIND || g.res.writableLength > 400000) return; // the Wi-Fi is behind: skip this one
    const n = Buffer.alloc(4); n.writeUInt32LE(++g.seq, 0); put(g, 1, n, d);
  }
  function put(g, type, ...parts) {
    const head = Buffer.alloc(5); head[0] = type; head.writeUInt32LE(parts.reduce((n, b) => n + b.length, 0), 1);
    g.watchers.put(head, type, g.seq, parts);
    const r = g.res; if (!r || r.destroyed) return;
    r.cork(); r.write(head); for (const b of parts) r.write(b); r.uncork();
  }
  const say = (g, o) => put(g, 3, Buffer.from(JSON.stringify(o)));
  function need(id) { if (!game || game.dead || game.id !== id) throw fail('That game is not running', 404); return game; }
  function stream(id, req, res, view) {
    const g = need(id);
    if (view) { // player 2
      g.watchers.add(view, res, g.seq); req.socket.setNoDelay(true);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      return say(g, { hello: true, rate: g.info.rate, aspect: g.info.aspect });
    }
    if (g.res) try { g.res.end(); } catch {}
    req.socket.setNoDelay(true);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    g.res = res; g.ack = g.seq; g.seen = Date.now();
    say(g, { hello: true, rate: g.info.rate, aspect: g.info.aspect });
    res.on('close', () => { if (g.res === res) { g.res = null; g.seen = Date.now(); if (!g.dead) { letGo(g, 0); letGo(g, 1); } } });
  }

  // ---------- aim and buttons in. Player 0 started the game, player 1 joined it.
  const letGo = (g, p) => { for (let i = 0; i < 16; i++) send(g, `btn ${p} ${i} 0`); send(g, `off ${p}`); };
  const send = (g, line) => { if (g.proc?.stdin.writable) g.proc.stdin.write(line + '\n'); };
  const held = new Map(); // 'player button' → when it went down, or the timer letting it go
  function button(g, p, i, on) { // held for at least 3 frames, or the game can miss it
    const k = p + ' ' + i, was = held.get(k);
    if (on) { clearTimeout(was?.up); held.set(k, { at: Date.now() }); send(g, `btn ${k} 1`); }
    else if (was && !was.up) was.up = setTimeout(() => { held.delete(k); send(g, `btn ${k} 0`); }, Math.max(0, was.at + 55 - Date.now()));
  }
  function input({ id, ack, ev, view }) {
    const g = need(id);
    if (view) g.watchers.ack(view, ack); else if (Number.isInteger(ack) && ack > g.ack && ack <= g.seq) g.ack = ack;
    for (const e of (Array.isArray(ev) ? ev : []).slice(0, 100)) {
      if (!Array.isArray(e)) continue;
      if (e[0] === 'aim' && Number.isFinite(e[1]) && Number.isFinite(e[2])) send(g, `aim ${e[3] === 1 ? 1 : 0} ${e[1].toFixed(4)} ${e[2].toFixed(4)}`);
      else if (e[0] === 'off') send(g, `off ${e[1] === 1 ? 1 : 0}`);
      else if (e[0] === 'pull') button(g, e[2] === 1 ? 1 : 0, 0, !!e[1]);
      else if (['reset', 'save', 'load'].includes(e[0])) send(g, e[0]);
      else if (e[0] === 'btn' && Number.isInteger(e[1]) && e[1] >= 0 && e[1] < 16 && [0, 1, 2, 3].includes(e[3] || 0)) button(g, e[3] || 0, e[1], !!e[2]);
    }
    return { ok: true };
  }
  const close = ({ id }) => turn(async () => { if (game && game.id === id) await shut(game); return { ok: true }; });
  const stop = () => { const g = game; game = null; if (g) { g.dead = true; clearInterval(g.timer); g.proc?.kill('SIGKILL'); } };
  return { open, stream, input, close, stop, running: () => !!game, pid: () => game?.proc?.pid || null, info: () => game?.info || null };
}
module.exports = { createArcade };
