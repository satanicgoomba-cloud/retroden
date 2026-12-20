#!/usr/bin/env node
// RetroDen local helper — serves your Google Drive library (ROMs, TV videos, labels,
// posters) to the RetroDen web app and launches native RetroArch. No dependencies.
'use strict';
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn, execFile, execFileSync } = require('child_process');
const { createWeb } = require('./web.js');
const { createWii } = require('./wii');
const { createArcade } = require('./arcade');
const { createParty } = require('./party');

const VERSION = '1.12.0';
const HOME = os.homedir();
const STATE_DIR = process.env.RETRODEN_HOME || path.join(HOME, '.retroden');
const CONFIG_FILE = path.join(STATE_DIR, 'config.json');
const ROOM_FILE = path.join(STATE_DIR, 'room.json');
// each era room has its own arrangement; the name is hashed so it can never point outside this folder
const roomFile = (u) => { const r = (u.searchParams.get('room') || '').slice(0, 200); return r ? path.join(STATE_DIR, 'rooms', require('crypto').createHash('sha1').update(r).digest('hex') + '.json') : ROOM_FILE; };
const REPO_DIR = path.resolve(__dirname, '..');

const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', 'ogv', '3gp']);
const NATIVE_VIDEO = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  json: 'application/json', txt: 'text/plain',
};
const SITE_MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon', wasm: 'application/wasm', glb: 'model/gltf-binary' };

fs.mkdirSync(STATE_DIR, { recursive: true });

// ---------- config ----------
function detectDriveRoot() {
  const cs = path.join(HOME, 'Library', 'CloudStorage');
  try {
    for (const d of fs.readdirSync(cs)) {
      if (!d.startsWith('GoogleDrive')) continue;
      for (const sub of ['My Drive', 'Meine Ablage', 'Mi unidad', 'Mon Drive']) {
        const p = path.join(cs, d, sub);
        if (fs.existsSync(p)) return p;
      }
      return path.join(cs, d);
    }
  } catch {}
  if (fs.existsSync('/Volumes/GoogleDrive/My Drive')) return '/Volumes/GoogleDrive/My Drive';
  return null;
}

// Use whichever folder name already exists (your Drive uses ROMs / Channels / Shows), else the first name.
function pickDir(base, names) {
  for (const n of names) if (fs.existsSync(path.join(base, n))) return path.join(base, n);
  return path.join(base, names[0]);
}

function defaultConfig() {
  const drive = detectDriveRoot();
  const base = drive ? path.join(drive, 'RetroDen') : path.join(HOME, 'RetroDen Library');
  return {
    port: 7777,
    driveRoot: drive,
    gamesDir: pickDir(base, ['ROMs', 'Roms', 'Games']),
    tvDir: pickDir(base, ['Channels', 'TV']),
    showsDir: pickDir(base, ['Shows']),
    customDir: path.join(base, 'Custom'),
    packagesDir: pickDir(base, ['Packages']),
    dolphinApp: '/Applications/Dolphin.app',
    retroarchApp: '/Applications/RetroArch.app',
    coresDir: path.join(HOME, 'Library', 'Application Support', 'RetroArch', 'cores'),
    autoUpdate: true,
    wifi: false, // Quest over Wi-Fi: off unless switched on in Settings
    wifiPort: 7778,
  };
}

let config = defaultConfig();
try { config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch {}
if (!config.showsDir) config.showsDir = path.join(path.dirname(config.tvDir), 'Shows');
if (!config.packagesDir) config.packagesDir = path.join(path.dirname(config.tvDir), 'Packages');
const saveConfig = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
// Google Drive installed after the helper? Move the library onto Drive if we were on the local fallback.
(function adoptDrive() {
  const drive = detectDriveRoot();
  if (!drive || config.driveRoot) return;
  const fallback = path.join(HOME, 'RetroDen Library');
  if (![config.gamesDir, config.tvDir, config.customDir].every((d) => d && d.startsWith(fallback))) { // dirs moved elsewhere: just remember Drive so the 60 s check doesn't restart us forever
    config.driveRoot = drive;
    try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2)); } catch {}
    return;
  }
  const d = defaultConfig();
  Object.assign(config, { driveRoot: drive, gamesDir: d.gamesDir, tvDir: d.tvDir, showsDir: d.showsDir, customDir: d.customDir, packagesDir: d.packagesDir });
  try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2)); } catch {}
  console.log('[retroden] Google Drive detected; library moved to', path.dirname(d.gamesDir));
})();
setInterval(() => { if (!config.driveRoot && detectDriveRoot()) process.exit(0); }, 60 * 1000); // restart to adopt Drive
if (!fs.existsSync(CONFIG_FILE)) saveConfig();

function ensureLibraryFolders() {
  for (const d of [config.gamesDir, config.tvDir, config.showsDir, config.customDir, config.packagesDir]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch {}
  }
  for (const d of ['Labels', 'Posters', 'Misc']) {
    try { fs.mkdirSync(path.join(config.customDir, d), { recursive: true }); } catch {}
  }
  const readme = path.join(config.gamesDir, 'PUT ONE FOLDER PER SYSTEM HERE.txt');
  if (!fs.existsSync(readme)) {
    try {
      fs.writeFileSync(readme, [
        'RetroDen library (same layout as EmuVR):',
        '',
        '  ROMs/NES/Some Game (USA).nes',
        '  ROMs/SNES/...  N64/  Genesis/  PS1/  GB/  GBC/  GBA/  Wii/  GameCube/  Atari 2600/  Arcade/ ...',
        '',
        'Live TV:  Channels/<Channel Name>/<videos>   or   Channels/<Channel Name>.txt with one archive.org link per line',
        'On demand: Shows/<Show Name>/<episodes, any subfolders>',
        'Custom cartridge labels: Custom/Labels/<System Folder>/<rom name without extension>.png',
        'Posters: Custom/Posters/*.png     Room textures: Custom/Misc/wallpaper.png, floor.png',
        'Your own models and names: Packages/<Package Name>/package.json + .glb files (see PACKAGES.md in the RetroDen repo)',
      ].join('\n'));
    } catch {}
  }
}
ensureLibraryFolders();

// ---------- helpers ----------
const ext = (f) => path.extname(f).slice(1).toLowerCase();
const isHidden = (n) => n.startsWith('.') || n.startsWith('._') || n === 'Icon\r';

async function walk(dir, filter, rel = '', out = [], depth = 0) {
  if (depth > 6) return out;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const e of entries) {
    if (isHidden(e.name)) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) await walk(path.join(dir, e.name), filter, r, out, depth + 1);
    else if (filter(e.name)) out.push(r);
  }
  return out;
}

// Local model packages: Packages/<folder>/package.json (+ .glb files). Read straight off disk, never uploaded.
async function packages() {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(config.packagesDir, { withFileTypes: true }); } catch { return { packages: out, dir: config.packagesDir }; }
  for (const e of entries) {
    if (!e.isDirectory() || isHidden(e.name)) continue;
    try { out.push({ folder: e.name, json: JSON.parse(await fsp.readFile(path.join(config.packagesDir, e.name, 'package.json'), 'utf8')) }); }
    catch (err) { out.push({ folder: e.name, error: err.code === 'ENOENT' ? 'no package.json' : 'package.json: ' + err.message }); }
  }
  return { packages: out, dir: config.packagesDir };
}

function rootFor(name) {
  return { games: config.gamesDir, tv: config.tvDir, shows: config.showsDir, custom: config.customDir, packages: config.packagesDir }[name];
}

function safeJoin(root, rel) {
  const p = path.resolve(root, rel || '');
  if (p !== root && !p.startsWith(path.resolve(root) + path.sep)) throw new Error('bad path');
  return p;
}

// Games renamed after a room was saved: .renamed.json in the games folder maps "System/old name" to "System/new name".
let renamed = { at: 0, map: {} };
function romPath(rel) {
  const p = safeJoin(config.gamesDir, rel);
  if (fs.existsSync(p)) return p;
  const f = path.join(config.gamesDir, '.renamed.json');
  try { const t = fs.statSync(f).mtimeMs; if (t !== renamed.at) renamed = { at: t, map: JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch { return p; }
  const key = String(rel || '').replace(/\\/g, '/'), to = Object.hasOwn(renamed.map, key) ? renamed.map[key] : null;
  return typeof to === 'string' ? safeJoin(config.gamesDir, to) : p;
}

function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, { 'Content-Type': isObj ? 'application/json' : 'text/plain', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString('utf8');
  return s ? JSON.parse(s) : {};
}

// ---------- library ----------
async function library() {
  const systems = [];
  let dirs = [];
  try { dirs = (await fsp.readdir(config.gamesDir, { withFileTypes: true })).filter((d) => d.isDirectory() && !isHidden(d.name)); } catch {}
  for (const d of dirs) {
    const sysDir = path.join(config.gamesDir, d.name);
    const files = await walk(sysDir, (n) => !['txt', 'nfo', 'jpg', 'png', 'srm', 'sav', 'state', 'cfg', 'xml', 'dat', 'db'].includes(ext(n)));
    // multi-disc / cue: hide the .bin files a .cue's FILE lines reference (name-prefix match only if the cue can't be read)
    const cueBins = new Set(), cues = [];
    for (const c of files.filter((f) => ext(f) === 'cue')) {
      try {
        const refs = [...(await fsp.readFile(path.join(sysDir, c), 'utf8')).matchAll(/^\s*FILE\s+(?:"([^"]+)"|(\S+))/gim)].map((m) => m[1] || m[2]);
        if (!refs.length) throw new Error('no FILE lines');
        for (const r of refs) cueBins.add(path.posix.join(path.posix.dirname(c), r.replace(/\\/g, '/')).toLowerCase());
      } catch { cues.push(c.slice(0, -4)); }
    }
    // Dreamcast .gdi: its track01.bin / track02.raw files sit beside it under their own names
    const gdiDirs = new Set(files.filter((f) => ext(f) === 'gdi').map((f) => path.dirname(f)));
    const games = files
      .filter((f) => !(ext(f) === 'bin' && (cueBins.has(f.toLowerCase()) || cues.some((c) => f.startsWith(c)))))
      .filter((f) => !(['bin', 'raw'].includes(ext(f)) && gdiDirs.has(path.dirname(f))))
      .map((f) => ({ name: path.basename(f).replace(/(\.nkit)?\.[^.]+$/i, ''), file: d.name + '/' + f, ext: ext(f) }));
    const labelsDir = path.join(config.customDir, 'Labels', d.name);
    let labels = [];
    try { labels = (await fsp.readdir(labelsDir)).filter((n) => IMAGE_EXT.has(ext(n))); } catch {}
    const labelMap = new Map(labels.map((n) => [n.replace(/\.[^.]+$/, '').toLowerCase(), 'Labels/' + d.name + '/' + n]));
    for (const g of games) {
      const l = labelMap.get(g.name.toLowerCase());
      if (l) g.label = l;
    }
    systems.push({ folder: d.name, games });
  }
  let renamed = {}; try { renamed = JSON.parse(await fsp.readFile(path.join(config.gamesDir, '.renamed.json'), 'utf8')); } catch {} // old name → new name, for rooms saved before
  return { systems, renamed };
}

// ---- video durations (for the Live TV schedule), probed once and cached
const DUR_FILE = path.join(STATE_DIR, 'durations.json');
let durCache = {};
try { durCache = JSON.parse(fs.readFileSync(DUR_FILE, 'utf8')); } catch {}
const probeQueue = [];
let probing = 0;
function probeDuration(file) {
  return new Promise((resolve) => execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 60000 }, (err, out) => resolve(err ? null : parseFloat(out))));
}
function pumpProbes() {
  while (probing < 2 && probeQueue.length) {
    const { key, file } = probeQueue.shift();
    probing++;
    probeDuration(file).then((d) => {
      probing--;
      if (d) { durCache[key] = d; clearTimeout(pumpProbes.t); pumpProbes.t = setTimeout(() => fs.writeFile(DUR_FILE, JSON.stringify(durCache), () => {}), 2000); }
      else durCache[key] = 0;
      pumpProbes();
    });
  }
}
async function withDurations(rootDir, rel) {
  const out = [];
  for (const r of rel) {
    const file = path.join(rootDir, r);
    let st; try { st = await fsp.stat(file); } catch { continue; }
    const key = file + '|' + st.size;
    if (durCache[key] === undefined && !probeQueue.some((q) => q.key === key)) probeQueue.push({ key, file });
    out.push({ path: r, duration: durCache[key] || null });
  }
  pumpProbes();
  return out;
}

async function channels() {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(config.tvDir, { withFileTypes: true }); } catch {}
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const rootFiles = entries.filter((e) => e.isFile() && VIDEO_EXT.has(ext(e.name)) && !isHidden(e.name)).map((e) => e.name);
  for (const e of entries) {
    if (isHidden(e.name)) continue;
    if (e.isDirectory()) {
      const files = await walk(path.join(config.tvDir, e.name), (n) => VIDEO_EXT.has(ext(n)));
      if (files.length) out.push({ name: e.name, files: await withDurations(config.tvDir, files.map((f) => e.name + '/' + f)) });
    } else if (['txt', 'json'].includes(ext(e.name))) {
      // archive.org channel: one link / identifier / "collection:x" / "search:x" per line
      try {
        const lines = (await fsp.readFile(path.join(config.tvDir, e.name), 'utf8')).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
        if (lines.length) out.push({ name: e.name.replace(/\.[^.]+$/, ''), sources: lines });
      } catch {}
    }
  }
  if (rootFiles.length) out.push({ name: 'Drive Mix', files: await withDurations(config.tvDir, rootFiles) });
  return { channels: out };
}

async function shows() {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(config.showsDir, { withFileTypes: true }); } catch {}
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const e of entries) {
    if (!e.isDirectory() || isHidden(e.name)) continue;
    const files = await walk(path.join(config.showsDir, e.name), (n) => VIDEO_EXT.has(ext(n)));
    if (files.length) out.push({ name: e.name, episodes: files.map((f) => e.name + '/' + f) });
  }
  return { shows: out };
}

// ---- archive.org relay: their file servers send no CORS headers, which a 3D TV screen needs.
async function proxy(req, res, u) {
  let target;
  try { target = new URL(u.searchParams.get('url')); } catch { return send(res, 400, { error: 'bad url' }); }
  if (target.protocol !== 'https:' || !/(^|\.)archive\.org$/.test(target.hostname)) return send(res, 403, { error: 'only archive.org is relayed' });
  const headers = { 'User-Agent': 'RetroDen/' + VERSION };
  if (req.headers.range) headers.Range = req.headers.range;
  const ac = new AbortController();
  req.on('close', () => ac.abort());
  let r;
  try { r = await fetch(target, { headers, redirect: 'follow', signal: ac.signal }); } catch (e) { return send(res, 502, { error: String(e.message || e) }); }
  const h = {};
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) { const v = r.headers.get(k); if (v) h[k] = v; }
  res.writeHead(r.status, h);
  if (!r.body || req.method === 'HEAD') return res.end();
  const { Readable } = require('stream');
  Readable.fromWeb(r.body).on('error', () => res.end()).pipe(res);
}

async function custom() {
  const list = async (sub) => {
    try { return (await fsp.readdir(path.join(config.customDir, sub))).filter((n) => IMAGE_EXT.has(ext(n)) && !isHidden(n)).map((n) => sub + '/' + n); } catch { return []; }
  };
  return { posters: await list('Posters'), misc: await list('Misc') };
}

// ---------- file streaming (with Range) ----------
function probeCodec(file) {
  return new Promise((resolve) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file], (err, out) => resolve(err ? null : out.trim()));
  });
}

async function serveFile(req, res, u) {
  const root = rootFor(u.searchParams.get('root'));
  if (!root) return send(res, 400, { error: 'bad root' });
  let file;
  try { file = root === config.gamesDir ? romPath(u.searchParams.get('path')) : safeJoin(root, u.searchParams.get('path')); } catch { return send(res, 400, { error: 'bad path' }); }
  let st;
  try { st = await fsp.stat(file); } catch { return send(res, 404, { error: 'not found' }); }
  if (!st.isFile()) return send(res, 404, { error: 'not found' });
  const e = ext(file);

  // Videos the browser can't play natively get remuxed/transcoded to fragmented MP4 on the fly.
  if (VIDEO_EXT.has(e) && !NATIVE_VIDEO.has(e)) return transcode(req, res, file, Number(u.searchParams.get('t') || 0));

  const type = MIME[e] || 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (!m[1] && !m[2])) return send(res, 416, '', { 'Content-Range': `bytes */${st.size}` });
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
    if (!m[1] && m[2]) { start = Math.max(0, st.size - parseInt(m[2], 10)); end = st.size - 1; }
    end = Math.min(end, st.size - 1);
    if (start > end) return send(res, 416, '', { 'Content-Range': `bytes */${st.size}` });
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }
}

async function transcode(req, res, file, startAt) {
  const codec = await probeCodec(file);
  const copy = codec === 'h264';
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (startAt > 0) args.push('-ss', String(startAt));
  args.push('-i', file, '-map', '0:v:0', '-map', '0:a:0?');
  if (copy) args.push('-c:v', 'copy');
  else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-vf', 'scale=-2:min(720\\,ih)');
  args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'X-Transcoded': copy ? 'remux' : 'transcode' });
  const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  ff.on('error', () => res.end());
  ff.stdout.pipe(res);
  req.on('close', () => ff.kill('SIGKILL'));
}

// ---------- native RetroArch ----------
const NATIVE_CORES = {
  nes: ['mesen', 'fceumm', 'nestopia', 'quicknes'], snes: ['snes9x', 'bsnes', 'bsnes2014_accuracy', 'snes9x2002'], n64: ['mupen64plus_next', 'parallel_n64'],
  gb: ['gambatte', 'sameboy', 'mgba'], gbc: ['gambatte', 'sameboy', 'mgba'], gba: ['mgba', 'vbam'],
  nds: ['melondsds', 'melonds', 'desmume'], genesis: ['genesis_plus_gx', 'blastem', 'picodrive'], sms: ['genesis_plus_gx', 'picodrive'], sg1000: ['genesis_plus_gx', 'smsplus', 'gearsystem'],
  gg: ['genesis_plus_gx'], segacd: ['genesis_plus_gx', 'picodrive'], s32x: ['picodrive'], saturn: ['mednafen_saturn', 'yabause', 'kronos'],
  dreamcast: ['flycast'], psx: ['swanstation', 'pcsx_rearmed', 'mednafen_psx_hw', 'mednafen_psx'], pce: ['mednafen_pce_fast', 'mednafen_pce'],
  atari2600: ['stella', 'stella2014'], atari7800: ['prosystem'], lynx: ['handy', 'mednafen_lynx'], ngp: ['mednafen_ngp', 'race'],
  ws: ['mednafen_wswan'], arcade: ['fbneo', 'mame2003_plus', 'mame2010', 'mame2015', 'mame2016', 'mame', 'mame2003', 'mame2000'], vb: ['mednafen_vb'], coleco: ['gearcoleco', 'bluemsx'],
  jaguar: ['virtualjaguar'], '3do': ['opera'], wii: ['dolphin'], gc: ['dolphin'], ps2: ['pcsx2'], psp: ['ppsspp'],
};
let nativeProc = null;

function findCore(system) {
  let files = [];
  try { files = fs.readdirSync(config.coresDir); } catch {}
  for (const c of NATIVE_CORES[system] || []) {
    const f = c + '_libretro.dylib';
    if (files.includes(f)) return path.join(config.coresDir, f);
  }
  return null;
}

function launchNative({ system, file }) {
  const rom = romPath(file);
  // Wii / GameCube: prefer standalone Dolphin (real Wii Remotes over Bluetooth), else RetroArch's Dolphin core.
  const dolphinBin = path.join(config.dolphinApp || '/Applications/Dolphin.app', 'Contents', 'MacOS', 'Dolphin');
  if ((system === 'wii' || system === 'gc') && fs.existsSync(dolphinBin)) {
    if (nativeProc) { try { nativeProc.kill(); } catch {} }
    const p = nativeProc = spawn(dolphinBin, ['-b', '-C', 'Dolphin.Interface.SkipNKitWarning=True', '-e', rom], { detached: true, stdio: 'ignore' });
    p.on('exit', () => { if (nativeProc === p) nativeProc = null; }); // only forget it if it's still the current game
    nativeProc.unref();
    return { ok: true, core: 'Dolphin', pid: p.pid };
  }
  const core = findCore(system);
  if (!core) return { ok: false, error: `No native core for "${system}" in ${config.coresDir}. Open RetroArch → Online Updater → Core Downloader and install one of: ${(NATIVE_CORES[system] || []).join(', ')}` };
  const bin = path.join(config.retroarchApp, 'Contents', 'MacOS', 'RetroArch');
  if (!fs.existsSync(bin)) return { ok: false, error: 'RetroArch not found at ' + config.retroarchApp };
  if (nativeProc) { try { nativeProc.kill(); } catch {} }
  const p = nativeProc = spawn(bin, ['-L', core, rom], { detached: true, stdio: 'ignore' });
  p.on('exit', () => { if (nativeProc === p) nativeProc = null; });
  nativeProc.unref();
  return { ok: true, core: path.basename(core), pid: p.pid };
}

// ---------- Wii light gun games (helper/wii.js) ----------
const wii = createWii({ stateDir: STATE_DIR, dolphinApp: () => config.dolphinApp || '/Applications/Dolphin.app', findRom: (f) => romPath(f) });
// ---------- arcade games too new for the browser (helper/arcade.js) ----------
const arcade = createArcade({ stateDir: STATE_DIR, corePath: () => { const f = path.join(config.coresDir, 'fbneo_libretro.dylib'); return fs.existsSync(f) ? f : null; }, findRom: (f) => romPath(f) });
const streamers = { wii, arcade };
// ---------- a second player in the room (helper/party.js) ----------
const party = createParty();

// ---------- self update ----------
let startHead = null; // the commit this process is running, read before the first pull
try { startHead = execFileSync('git', ['-C', REPO_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
function selfUpdate() {
  if (wii.running() || arcade.running() || party.busy()) return; // never in the middle of a game, or with two players in the room: the next check gets it
  if (!config.autoUpdate || !fs.existsSync(path.join(REPO_DIR, '.git'))) return;
  execFile('git', ['-C', REPO_DIR, 'pull', '--ff-only', '--quiet'], (err, stdout) => {
    if (err) return;
    execFile('git', ['-C', REPO_DIR, 'rev-parse', 'HEAD'], (e2, head) => {
      if (e2) return;
      if (startHead && head.trim() !== startHead) {
        console.log('[retroden] update pulled, restarting');
        process.exit(0); // launchd KeepAlive restarts us on the new code
      }
      startHead = startHead || head.trim();
    });
  });
}
selfUpdate();
setInterval(selfUpdate, 30 * 60 * 1000);

// ---------- server ----------
// Only the RetroDen web app (and local dev servers) may talk to the helper; any other site gets 403.
const originOk = (o) => o === 'https://satanicgoomba-cloud.github.io' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o);
const hostOk = (h) => new RegExp(`^(127\\.0\\.0\\.1|localhost):${config.port}$`, 'i').test(h || ''); // blocks DNS rebinding
const isDir = (p) => { // absolute, and an existing folder or one we could create
  if (typeof p !== 'string' || !path.isAbsolute(p)) return false;
  let q = path.resolve(p);
  while (!fs.existsSync(q)) { const up = path.dirname(q); if (up === q) return false; q = up; }
  try { return fs.statSync(q).isDirectory(); } catch { return false; }
};
const CONFIG_CHECK = {
  gamesDir: isDir, tvDir: isDir, showsDir: isDir, customDir: isDir, coresDir: isDir,
  retroarchApp: (p) => typeof p === 'string' && path.isAbsolute(p) && /\.app\/?$/i.test(p), dolphinApp: (p) => typeof p === 'string' && path.isAbsolute(p) && /\.app\/?$/i.test(p),
  autoUpdate: (v) => typeof v === 'boolean',
  wifi: (v) => typeof v === 'boolean',
};

const server = http.createServer((req, res) => handle(req, res, false));
server.on('upgrade', (req, socket, head) => upgrade(req, socket, head, false));
function upgrade(req, socket, head, wifi) { // the two-player connection: the same checks as any other request
  socket.on('error', () => {});
  const o = req.headers.origin || '', ok = req.url === '/api/party' && (wifi ? wifiHostOk(req.headers.host) && o === 'https://' + req.headers.host && paired(req) : hostOk(req.headers.host) && originOk(o));
  if (!ok) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  party.accept(req, socket, head, wifi);
}
async function handle(req, res, wifi) {
  const origin = req.headers.origin;
  if (wifi) {
    if (!wifiHostOk(req.headers.host)) return send(res, 403, { error: 'bad host' });
    if (origin && origin !== 'https://' + req.headers.host) return send(res, 403, { error: 'origin not allowed' }); // the Quest page is same-origin
    const u0 = new URL(req.url, 'https://x');
    if (u0.pathname === '/pair') return await pair(req, res);
    if (!paired(req)) {
      if (req.method === 'GET' && (u0.pathname === '/' || u0.pathname === '/index.html')) return send(res, 200, PAIR_PAGE, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return send(res, 401, { error: 'not paired' });
    }
    if (!/^\/(api|proxy|file)(\/|$)/.test(u0.pathname)) return await serveSite(req, res, u0, true);
    if (['/api/config', '/api/launch', '/api/stop-native'].includes(u0.pathname) && req.method !== 'GET') return send(res, 403, { error: 'change this on the Mac' });
  } else if (!hostOk(req.headers.host)) return send(res, 403, { error: 'bad host' });
  else if (origin) {
    if (!originOk(origin)) return send(res, 403, { error: 'origin not allowed' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true'); // sendBeacon is a credentialed request
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, X-Transcoded');
  } else if (!wifi && req.method !== 'GET' && req.method !== 'HEAD') return send(res, 403, { error: 'origin required' }); // <video>/<img>/curl reads only
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, 'http://localhost');
  // On this Mac the room is also served from here (http://127.0.0.1:7777/): browsers that won't let a website
  // reach apps on your computer (Chrome's local network permission) have nothing to block when it's the same app
  if (!wifi && !/^\/(api|proxy|file|web)(\/|$)/.test(u.pathname)) return await serveSite(req, res, u, false);
  try {
    switch (u.pathname) {
      case '/api/status':
        return send(res, 200, { ok: true, app: 'retroden-helper', version: VERSION, config: pubConfig(), driveDetected: !!detectDriveRoot(), retroarch: fs.existsSync(config.retroarchApp), dolphin: fs.existsSync(config.dolphinApp || '/Applications/Dolphin.app'), dolphinCore: !!findCore('wii'), nativeRunning: !!nativeProc, checks: { dolphin: fs.existsSync(config.dolphinApp || '/Applications/Dolphin.app'), ffmpeg: ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].some((f) => fs.existsSync(f)), arcade: fs.existsSync(path.join(config.coresDir, 'fbneo_libretro.dylib')), chrome: web.status().chrome }, features: ['proxy', 'shows', 'durations', 'packages', 'wifi', 'web', 'rooms', 'wii', 'arcade', 'party', 'states', 'screenshot'], web: web.status(), wifi: wifi ? { on: true } : wifiStatus() });
      case '/api/config': {
        if (req.method !== 'POST') return send(res, 200, pubConfig());
        const body = await readBody(req);
        for (const k of Object.keys(body)) if (body[k] === '' || body[k] === null) delete body[k]; // a blank field means "leave it"
        const bad = Object.keys(CONFIG_CHECK).filter((k) => k in body && !CONFIG_CHECK[k](body[k]));
        if (bad.length) return send(res, 400, { error: 'invalid ' + bad.join(', ') });
        for (const k of Object.keys(CONFIG_CHECK)) if (k in body) config[k] = body[k];
        saveConfig(); ensureLibraryFolders();
        if ('wifi' in body) applyWifi();
        return send(res, 200, pubConfig());
      }
      case '/api/library': return send(res, 200, await library());
      case '/api/channels': return send(res, 200, await channels());
      case '/api/custom': return send(res, 200, await custom());
      case '/api/shows': return send(res, 200, await shows());
      case '/api/packages': return send(res, 200, await packages());
      case '/proxy': return await proxy(req, res, u);
      case '/api/launch': if (req.method !== 'POST') return send(res, 405, { error: 'POST only' }); return send(res, 200, launchNative(await readBody(req)));
      case '/api/stop-native': { // with a pid, only stop that game (another console may have started a newer one)
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        const b = await readBody(req).catch(() => ({}));
        if (nativeProc && (!b.pid || b.pid === nativeProc.pid)) nativeProc.kill();
        return send(res, 200, { ok: true });
      }
      case '/api/state':
        if (req.method === 'POST') { const body = await readBody(req); await fsp.mkdir(path.dirname(roomFile(u)), { recursive: true }); await fsp.writeFile(roomFile(u), JSON.stringify(body)); return send(res, 200, { ok: true }); }
        try { return send(res, 200, JSON.parse(await fsp.readFile(roomFile(u), 'utf8'))); } catch { return send(res, 200, {}); }
      case '/file': return await serveFile(req, res, u);
      case '/web/host': // the hidden Chrome's capture page; only that Chrome loads it
        if (wifi) return send(res, 404, { error: 'not found' });
        return send(res, 200, web.HOST_PAGE, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      case '/api/web/open': case '/api/web/offer': case '/api/web/answer': case '/api/web/input': case '/api/web/nav': case '/api/web/state': case '/api/web/close': {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        const b = await readBody(req).catch(() => ({}));
        try { return send(res, 200, await web[u.pathname.slice(9)](b)); }
        catch (e) { return send(res, e.code === 404 || e.code === 400 ? e.code : 500, { error: String(e.message || e) }); }
      }
      case '/api/screenshot': { // a picture of a TV, into "Screenshots" beside the games folder
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        if (+req.headers['content-length'] > 16e6) { req.resume(); return send(res, 413, { error: 'too big' }); }
        const chunks = []; let n = 0;
        for await (const c of req) { n += c.length; if (n <= 16e6) chunks.push(c); } // past the limit: read on, keep nothing
        if (n > 16e6) return send(res, 413, { error: 'too big' });
        let b; try { b = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { error: 'bad body' }); }
        const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.png || ''));
        if (!m) return send(res, 400, { error: 'not a png' });
        const dir = path.join(path.dirname(config.gamesDir), 'Screenshots'), d = new Date(), z = (x) => String(x).padStart(2, '0');
        const name = String(b.name || 'RetroDen').replace(/[\/\\:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').trim().slice(0, 80) || 'RetroDen';
        const stem = `${name} ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`;
        await fsp.mkdir(dir, { recursive: true });
        let file = null;
        for (let i = 1; i < 100 && !file; i++) { // two in the same second: " (2)" and so on, never over another
          const f = path.join(dir, stem + (i > 1 ? ` (${i})` : '') + '.png');
          await fsp.writeFile(f, Buffer.from(m[1], 'base64'), { flag: 'wx' }).then(() => { file = f; }, (e) => { if (e.code !== 'EEXIST') throw e; });
        }
        if (!file) return send(res, 409, { error: 'too many at once' });
        return send(res, 200, { ok: true, folder: path.basename(path.dirname(dir)) + '/Screenshots', file: path.basename(file) });
      }
      case '/api/party': return send(res, 200, party.list());
      case '/api/wii/stream': case '/api/arcade/stream': // a game's picture and sound (helper/wii.js, helper/arcade.js)
        try { return streamers[u.pathname.split('/')[2]].stream(u.searchParams.get('id'), req, res, u.searchParams.get('view')); } catch (e) { return send(res, e.code || 500, { error: String(e.message || e) }); }
      case '/api/wii/open': case '/api/wii/input': case '/api/wii/close': case '/api/arcade/open': case '/api/arcade/input': case '/api/arcade/close': { // a paired headset may start games from the games folder, nothing else
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        const b = await readBody(req).catch(() => ({}));
        try { return send(res, 200, await streamers[u.pathname.split('/')[2]][u.pathname.split('/')[3]](b)); }
        catch (e) { return send(res, e.code === 404 || e.code === 400 ? e.code : 500, { error: String(e.message || e) }); }
      }
      case '/': return send(res, 200, 'RetroDen helper ' + VERSION + ' is running. Open the RetroDen web app.');
      default: return send(res, 404, { error: 'not found' });
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: String(err.message || err) });
  }
}

// ---------- TV micro browsers (helper/web.js) ----------
const web = createWeb({ stateDir: STATE_DIR, helperUrl: () => `http://127.0.0.1:${config.port}`, chromeApp: () => config.chromeApp || '/Applications/Google Chrome.app',
  localHosts: () => [...lanIPs(), ...[os.hostname(), localName()].filter(Boolean).map((h) => h.toLowerCase())] });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
process.on('exit', () => { web.stop(); wii.stop(); arcade.stop(); });

// ---------- Quest over Wi-Fi ----------
// An HTTPS server on the local network that serves the RetroDen site itself plus the same API,
// so a headset on the same Wi-Fi gets the library without a cable. Off by default. A device must
// pair once with the 6-digit code shown in Settings on the Mac; after that it holds a cookie.
// Folders, native launches and this switch can only be changed from the Mac.
const pubConfig = () => { const { wifiToken, wifiCode, ...c } = config; return c; }; // secrets stay in config.json
let wifiServer = null, wifiError = null, pairFails = 0, lastPairTry = 0;
const WIFI_DIR = path.join(STATE_DIR, 'wifi');
const lanIPs = () => Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
const localName = () => { try { return execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim() + '.local'; } catch { return null; } };
const wifiHostOk = (h) => new RegExp(`^(\\d{1,3}(\\.\\d{1,3}){3}|[a-z0-9-]+\\.local):${config.wifiPort}$`, 'i').test(h || '');
function wifiSecrets() {
  let changed = false;
  if (!/^\d{6}$/.test(config.wifiCode || '')) { config.wifiCode = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); changed = true; }
  if (!/^[0-9a-f]{64}$/.test(config.wifiToken || '')) { config.wifiToken = crypto.randomBytes(32).toString('hex'); changed = true; }
  if (changed) saveConfig();
}
function paired(req) {
  const m = /(?:^|;\s*)rd_pair=([0-9a-f]{64})/.exec(req.headers.cookie || '');
  return !!m && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(config.wifiToken));
}
async function pair(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const now = Date.now();
  if (pairFails >= 10) return send(res, 429, { error: 'Too many wrong codes. On the Mac, switch Quest over Wi-Fi off and on again for a new code.' });
  if (now - lastPairTry < 1000) return send(res, 429, { error: 'Wait a second and try again.' });
  lastPairTry = now;
  const b = await readBody(req).catch(() => ({}));
  const code = String(b.code || '').replace(/\D/g, '');
  if (code.length !== 6 || !crypto.timingSafeEqual(Buffer.from(code), Buffer.from(config.wifiCode))) { pairFails++; return send(res, 403, { error: 'Wrong code' }); }
  pairFails = 0;
  return send(res, 200, { ok: true }, { 'Set-Cookie': `rd_pair=${config.wifiToken}; Max-Age=31536000; Path=/; Secure; HttpOnly; SameSite=Strict` });
}
function openssl() {
  for (const b of ['/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', '/usr/bin/openssl']) if (fs.existsSync(b)) return b;
  return 'openssl';
}
function wifiCert() { // self-signed, remade when the Mac's addresses change
  fs.mkdirSync(WIFI_DIR, { recursive: true });
  const key = path.join(WIFI_DIR, 'key.pem'), cert = path.join(WIFI_DIR, 'cert.pem'), meta = path.join(WIFI_DIR, 'cert.json');
  const names = [...lanIPs().map((ip) => 'IP:' + ip), ...(localName() ? ['DNS:' + localName()] : [])].sort();
  let old = null; try { old = JSON.parse(fs.readFileSync(meta, 'utf8')); } catch {}
  if (!old || old.names.join() !== names.join() || !fs.existsSync(key) || !fs.existsSync(cert)) {
    execFileSync(openssl(), ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '800', '-keyout', key, '-out', cert,
      '-subj', '/CN=RetroDen on this Mac', '-addext', 'subjectAltName=' + (names.join(',') || 'DNS:localhost')], { stdio: 'ignore' });
    fs.chmodSync(key, 0o600);
    fs.writeFileSync(meta, JSON.stringify({ names }));
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}
function wifiStatus() {
  const urls = [...lanIPs(), ...(localName() ? [localName()] : [])].map((h) => `https://${h}:${config.wifiPort}`);
  return { on: !!wifiServer, enabled: !!config.wifi, code: config.wifi ? config.wifiCode : null, urls: wifiServer ? urls : [], error: wifiError, locked: pairFails >= 10 };
}
function applyWifi() {
  if (!config.wifi) {
    party.dropWifi();
    if (wifiServer) { wifiServer.close(); wifiServer.closeAllConnections?.(); wifiServer = null; console.log('[retroden] Quest over Wi-Fi off'); }
    if (config.wifiCode) { delete config.wifiCode; saveConfig(); } // a new code next time it's switched on
    wifiError = null; pairFails = 0; return;
  }
  if (wifiServer) return;
  try {
    wifiSecrets();
    const s = https.createServer(wifiCert(), (req, res) => handle(req, res, true));
    s.on('upgrade', (req, socket, head) => upgrade(req, socket, head, true));
    s.on('error', (e) => { wifiError = String(e.message || e); console.error('[retroden] wifi:', wifiError); if (wifiServer === s) wifiServer = null; });
    s.listen(config.wifiPort, '0.0.0.0', () => { wifiError = null; console.log(`[retroden] Quest over Wi-Fi: ${wifiStatus().urls.join('  ')}  code ${config.wifiCode}`); });
    wifiServer = s;
  } catch (e) { wifiError = 'Could not start: ' + (e.message || e); console.error('[retroden] wifi:', wifiError); }
}
async function serveSite(req, res, u, wifi) { // the web app's own files, from this helper's copy of the repo
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' });
  let rel; try { rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; } catch { return send(res, 404, { error: 'not found' }); }
  if (rel.split('/').some((p) => p.startsWith('.') || p === 'helper' || p === 'node_modules')) return send(res, 404, { error: 'not found' });
  let file; try { file = safeJoin(REPO_DIR, rel); } catch { return send(res, 404, { error: 'not found' }); }
  let st; try { st = await fsp.stat(file); } catch { return send(res, 404, { error: 'not found' }); }
  if (!st.isFile()) return send(res, 404, { error: 'not found' });
  const ext = path.extname(file).slice(1).toLowerCase();
  let body; try { body = await fsp.readFile(file); } catch { return send(res, 500, { error: 'could not read ' + rel }); }
  if (rel === 'index.html') body = Buffer.from(body.toString('utf8').replace('<script', `<script>window.${wifi ? 'RETRODEN_HELPER' : 'RETRODEN_LOCAL'} = location.origin;</script>\n<script`));
  res.writeHead(200, { 'Content-Type': SITE_MIME[ext] || MIME[ext] || 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : body);
}
const PAIR_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RetroDen: pair this headset</title>
<style>body{background:#050407;color:#eee;font:18px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:460px;padding:24px;text-align:center}
input{font-size:40px;letter-spacing:10px;width:240px;text-align:center;padding:10px;border-radius:10px;border:2px solid #555;background:#111;color:#fff}
button{font-size:22px;margin-top:18px;padding:12px 30px;border-radius:10px;border:0;background:#e5484d;color:#fff}p{color:#aaa}#e{color:#ff8080;min-height:1.4em}</style></head>
<body><main><h1>RetroDen</h1><p>Enter the 6-digit code shown on the Mac in RetroDen → Settings → Quest over Wi-Fi.</p>
<form id="f"><input id="c" inputmode="numeric" autocomplete="off" maxlength="6" autofocus><br><button>Pair</button></form><p id="e"></p></main>
<script>f.onsubmit=async(ev)=>{ev.preventDefault();e.textContent='';const r=await fetch('/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:c.value})});
if(r.ok)location.reload();else e.textContent=(await r.json().catch(()=>({}))).error||'Could not pair';};</script></body></html>`;

server.listen(config.port, '127.0.0.1', () => {
  console.log(`[retroden] helper ${VERSION} on http://127.0.0.1:${config.port}`);
  console.log(`[retroden] games: ${config.gamesDir}`);
  console.log(`[retroden] tv:    ${config.tvDir}`);
  applyWifi();
});
