// Google Drive as RetroDen's library when the Mac helper isn't around (the Quest app, a phone, another computer).
// Your own private "RetroDen" folder, read through your own Google login (read-only). Nothing is uploaded and
// nothing is made public. Files stream through sw.js, which adds the login to each request.
//
// Same folder layout as the helper: RetroDen/ROMs/<System>/…, Channels/<Channel>/…, Shows/<Show>/…,
// Custom/(Labels|Posters|Misc), Packages/<name>/package.json.
//
// Login: Google's browser sign-in for client-side web apps. The access token lasts an hour. The folder listing
// is kept on this device, and games are saved to browser storage after their first play, so those keep working
// after the hour; TV videos and new games need a fresh login.

const KEY = 'retroden.gdrive';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const GOOGLE_API = 'https://www.googleapis.com/drive/v3';
// Local testing only: a stand-in Drive server (never used on the real site)
const API = (/^(127\.0\.0\.1|localhost)$/.test(location.hostname) && localStorage.getItem('retroden.gdriveApi')) || GOOGLE_API;
const FOLDER = 'application/vnd.google-apps.folder';
const TREE_CACHE = 'retroden-gdrive';
const TREE_KEY = 'https://retroden.invalid/gdrive/tree.json';
const TOKEN_KEY = 'https://retroden.invalid/gdrive/token';
// Your own Google client, shared with Slicewave (not a secret: it's in every Google sign-in link).
const DEFAULT_CLIENT = '158609929298-n1v7h8gm0h3oa5hi9bicu5ep7sfe2e3e.apps.googleusercontent.com';
// Your RetroDen library folder, pre-filled so the Quest needs no typing. It stays private: only your Google login can read it.
const DEFAULT_FOLDER = '18wTgPs6KKwb4-bGJQ_6Yuuf79Fl9hrdk';
export const APP_PKGS = { vr: 'io.retroden.quest', window: 'io.retroden.quest.window' };

const stored = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const read = () => { const c = stored(); return { ...c, clientId: c.clientId || DEFAULT_CLIENT, folder: c.folder || DEFAULT_FOLDER }; };
const patch = (p) => { const c = { ...stored(), ...p }; localStorage.setItem(KEY, JSON.stringify(c)); return read(); };

export const config = () => read();
export function tokenValid() { const c = read(); return !!c.token && c.exp - Date.now() > 60000; }
export function minutesLeft() { const c = read(); return c.token ? Math.max(0, Math.round((c.exp - Date.now()) / 60000)) : 0; }
export function forget() { localStorage.removeItem(KEY); caches.delete(TREE_CACHE).catch(() => {}); tree = null; }
export function folderIdFrom(s) {
  s = String(s || '').trim();
  const m = /\/folders\/([\w-]{10,})/.exec(s) || /[?&]id=([\w-]{10,})/.exec(s) || /^([\w-]{10,})$/.exec(s);
  return m ? m[1] : '';
}
export function setFolder(link) {
  if (!String(link || '').trim()) { patch({ folder: '', folderName: '' }); return ''; }
  const id = folderIdFrom(link);
  if (!id) throw new Error('That doesn\'t look like a Google Drive folder link');
  patch({ folder: id, folderName: '' });
  return id;
}

const appBase = () => location.origin + location.pathname.replace(/[^/]*$/, ''); // …/retroden/
export const redirectUri = appBase;

/** Go to Google's sign-in. Comes back to this page with #access_token=…&state=gdrive… */
export function login() {
  const c = read();
  const state = 'gdrive' + crypto.getRandomValues(new Uint32Array(2)).join('');
  sessionStorage.setItem('retroden.gdriveState', state);
  sessionStorage.setItem('retroden.gdriveBack', location.search); // e.g. ?vr=1 in the Quest app
  const p = new URLSearchParams({ client_id: c.clientId, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, include_granted_scopes: 'true', state });
  location.href = `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

/** On page load: take the token Google sent back. Returns null, 'done', or an error message. */
export function handleRedirect() {
  const h = new URLSearchParams(location.hash.slice(1));
  const state = h.get('state') || '';
  if (!state.startsWith('gdrive')) return null;
  history.replaceState(null, '', location.pathname + (sessionStorage.getItem('retroden.gdriveBack') || location.search)); // the token never stays in the address
  const want = sessionStorage.getItem('retroden.gdriveState'); sessionStorage.removeItem('retroden.gdriveState');
  if (h.get('error')) return `Google sign-in was cancelled (${h.get('error')})`;
  if (!want || want !== state) return 'Google sign-in didn\'t match this page: try again';
  const token = h.get('access_token');
  if (!token) return 'Google didn\'t send an access token';
  patch({ token, exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 });
  if (swReady) shareToken().catch(() => {});
  return 'done';
}

/** Link that opens the Quest app with this Drive access. Treat it like a password (it lasts under an hour). */
export function handoffLink(pkg, vr) {
  const c = read();
  const frag = `#rddrive=${encodeURIComponent([c.token, c.exp, c.folder || ''].join('~'))}`;
  const u = new URL(appBase());
  return `intent://${u.host}${u.pathname}${vr ? '?vr=1' : ''}${frag}#Intent;scheme=https;package=${pkg};end`;
}
/** Running inside the Quest app (it starts with ?app=i or ?app=w)? Google's sign-in page can't open there. */
if (/[?&]app=[iw]\b/.test(location.search) || document.referrer.startsWith('android-app://')) sessionStorage.setItem('retroden.inApp', '1');
export const inApp = () => !!sessionStorage.getItem('retroden.inApp');
/** The same login as a code to paste, for when the app link does nothing. Treat it like a password. */
export function loginCode() { const c = read(); return 'RD1~' + [c.token, c.exp, c.folder || ''].join('~'); }
export function useLoginCode(code) {
  const [tag, token, exp, folder] = String(code || '').trim().split('~');
  if (tag !== 'RD1' || !token) throw new Error('That isn\'t a RetroDen login code');
  if (!(+exp > Date.now() + 60000)) throw new Error('That login code has expired. Connect again in the Quest Browser.');
  patch({ token, exp: +exp, ...(folder ? { folder } : {}) });
  if (swReady) shareToken().catch(() => {});
}
/** In the app: take Drive access handed over from the Quest Browser. */
export function takeHandoff() {
  const m = /[#&]rddrive=([^&]+)/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const [token, exp, folder] = decodeURIComponent(m[1]).split('~');
  if (!token || !(+exp > Date.now())) return 'expired';
  patch({ token, exp: +exp, ...(folder ? { folder } : {}) });
  if (swReady) shareToken().catch(() => {});
  return true;
}

// ---- service worker: streams Drive files with the login attached (videos need Range requests)
let swReady = null;
async function shareToken() {
  const c = read();
  const cache = await caches.open(TREE_CACHE);
  await cache.put(TOKEN_KEY, new Response(JSON.stringify({ token: c.token || '', exp: c.exp || 0, ...(API !== GOOGLE_API ? { api: API } : {}) })));
}
export function startWorker() {
  if (swReady) return swReady;
  swReady = (async () => {
    if (!('serviceWorker' in navigator)) throw new Error('This browser can\'t stream from Google Drive (no service workers)');
    await navigator.serviceWorker.register('sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((ok) => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); setTimeout(ok, 3000); });
    await shareToken();
  })();
  return swReady;
}

async function api(path, params = {}, raw = false) {
  const c = read();
  if (!tokenValid()) throw Object.assign(new Error('Google Drive login expired'), { expired: true });
  const q = new URLSearchParams(params);
  const res = await fetch(`${API}${path}${q.toString() ? `?${q}` : ''}`, { headers: { Authorization: `Bearer ${c.token}` } });
  if (res.status === 401) { patch({ token: '', exp: 0 }); throw Object.assign(new Error('Google Drive login expired'), { expired: true }); }
  if (res.status === 404) throw new Error('Drive folder not found');
  if (!res.ok) throw new Error(`Google Drive error ${res.status}`);
  return raw ? res : res.json();
}

/** Your "RetroDen" folder: the one you picked, else the folder called RetroDen in My Drive. */
async function findRoot() {
  const c = read();
  if (c.folder) return c.folder;
  const r = await api('/files', { q: `name = 'RetroDen' and mimeType = '${FOLDER}' and trashed = false`, fields: 'files(id, name, parents)', pageSize: '20' });
  const f = r.files || [];
  if (!f.length) throw new Error('No folder called RetroDen in your Google Drive. Make one with ROMs, Channels, Shows, Custom and Packages inside (the same as the Mac library), or paste a folder link in Settings.');
  let pick = f[0];
  if (f.length > 1) {
    const root = await api('/files/root', { fields: 'id' }).catch(() => null);
    pick = f.find((x) => root && (x.parents || []).includes(root.id)) || f[0];
  }
  return pick.id;
}

// ---- the folder tree, kept on this device so the room still fills in after the login expires
let tree = null; // { folder, at, files: { 'ROMs/NES/x.nes': { id, size, dur } }, texts: { path: string } }
async function saveTree() { try { await (await caches.open(TREE_CACHE)).put(TREE_KEY, new Response(JSON.stringify(tree))); } catch {} }
export async function loadCachedTree() {
  if (tree) return tree;
  try { const r = await (await caches.open(TREE_CACHE)).match(TREE_KEY); if (r) tree = await r.json(); } catch {}
  return tree;
}
const isHidden = (n) => n.startsWith('.') || n === 'Icon\r';
const extOf = (n) => (/\.([^./]+)$/.exec(n)?.[1] || '').toLowerCase();

/** Read the whole RetroDen folder (every subfolder) and remember it. */
export async function refresh(onProgress = () => {}) {
  const root = await findRoot();
  try { const f = await api(`/files/${root}`, { fields: 'name', supportsAllDrives: 'true' }); patch({ folderName: f.name }); } catch (e) { if (e.expired) throw e; }
  const files = {}, queue = [{ id: root, path: '', depth: 0 }], seen = new Set();
  let n = 0;
  const worker = async () => {
    while (queue.length) {
      const { id: dir, path, depth } = queue.shift();
      if (seen.has(dir) || seen.size > 3000) continue; seen.add(dir);
      let pageToken = '';
      do {
        const r = await api('/files', {
          q: `'${dir}' in parents and trashed = false`, fields: 'nextPageToken, files(id, name, mimeType, size, videoMediaMetadata(durationMillis))',
          pageSize: '1000', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(pageToken ? { pageToken } : {}),
        });
        for (const f of r.files || []) {
          if (isHidden(f.name)) continue;
          const p = path ? `${path}/${f.name}` : f.name;
          if (f.mimeType === FOLDER) { if (depth < 8) queue.push({ id: f.id, path: p, depth: depth + 1 }); }
          else if (!f.mimeType.startsWith('application/vnd.google-apps')) { files[p] = { id: f.id, size: +f.size || 0, dur: f.videoMediaMetadata?.durationMillis ? +f.videoMediaMetadata.durationMillis / 1000 : null }; n++; }
        }
        pageToken = r.nextPageToken || '';
        onProgress(n);
      } while (pageToken);
    }
  };
  // a few folders at a time; a worker that finds the queue empty stops, so loop until nothing is left
  while (queue.length) await Promise.all([worker(), worker(), worker(), worker()]);
  // small text files the library needs to read: .cue sheets, archive.org channel lists, package.json
  const old = tree?.texts || {};
  const texts = {};
  const want = Object.keys(files).filter((p) => /\.cue$/i.test(p) || (/(^|\/)(Channels|TV)\/[^/]+\.(txt|json)$/i.test(p)) || /(^|\/)Packages\/[^/]+\/package\.json$/i.test(p));
  await Promise.all(want.map(async (p) => {
    if (files[p].size > 2e6) return;
    const key = files[p].id + ':' + files[p].size;
    if (old[p]?.key === key) { texts[p] = old[p]; return; }
    try { texts[p] = { key, text: await (await api(`/files/${files[p].id}`, { alt: 'media', supportsAllDrives: 'true' }, true)).text() }; } catch (e) { if (e.expired) throw e; }
  }));
  tree = { folder: root, at: Date.now(), files, texts };
  await saveTree();
  return tree;
}

// ---- the same answers the Mac helper gives, built from the tree
const has = (dir) => Object.keys(tree.files).some((p) => p.startsWith(dir + '/'));
const TOPS = ['ROMs', 'Roms', 'Games', 'Channels', 'TV', 'Shows'];
// The library may sit one folder down (e.g. the whole "RetroDen Library" folder uploaded inside the shared folder)
function libBase() {
  if (TOPS.some(has)) return '';
  const firsts = [...new Set(Object.keys(tree.files).filter((p) => p.includes('/')).map((p) => p.split('/')[0]))];
  return (firsts.find((f) => TOPS.some((t) => has(f + '/' + t))) || '') ;
}
const pickDir = (b, names) => { const pre = b ? b + '/' : ''; return pre + (names.find((n) => has(pre + n)) || names[0]); };
const dirs = () => { const b = libBase(); return { games: pickDir(b, ['ROMs', 'Roms', 'Games']), tv: pickDir(b, ['Channels', 'TV']), shows: pickDir(b, ['Shows']), custom: pickDir(b, ['Custom']), packages: pickDir(b, ['Packages']) }; };
const under = (dir) => Object.keys(tree.files).filter((p) => p.startsWith(dir + '/')).map((p) => p.slice(dir.length + 1)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const VIDEO = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv']); // played as-is; other formats need the Mac helper to convert them
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const SKIP = new Set(['txt', 'nfo', 'jpg', 'png', 'srm', 'sav', 'state', 'cfg', 'xml', 'dat', 'db']);

function library() {
  const d = dirs(), all = under(d.games), systems = [];
  const sysNames = [...new Set(all.filter((p) => p.includes('/')).map((p) => p.split('/')[0]))];
  const labels = under(d.custom + '/Labels');
  for (const sys of sysNames) {
    const files = all.filter((p) => p.startsWith(sys + '/')).map((p) => p.slice(sys.length + 1)).filter((f) => !SKIP.has(extOf(f)));
    const cueBins = new Set(), cues = [];
    for (const c of files.filter((f) => extOf(f) === 'cue')) {
      const text = tree.texts[`${d.games}/${sys}/${c}`]?.text;
      const refs = text ? [...text.matchAll(/^\s*FILE\s+(?:"([^"]+)"|(\S+))/gim)].map((m) => m[1] || m[2]) : [];
      const dir = c.includes('/') ? c.slice(0, c.lastIndexOf('/') + 1) : '';
      if (refs.length) refs.forEach((r) => cueBins.add((dir + r.replace(/\\/g, '/')).toLowerCase()));
      else cues.push(c.slice(0, -4));
    }
    const dirOf = (f) => f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
    const gdiDirs = new Set(files.filter((f) => extOf(f) === 'gdi').map(dirOf));
    const labelMap = new Map(labels.filter((n) => n.startsWith(sys + '/') && IMAGE.has(extOf(n))).map((n) => [n.slice(sys.length + 1).replace(/\.[^.]+$/, '').toLowerCase(), 'Labels/' + n]));
    const games = files
      .filter((f) => !(extOf(f) === 'bin' && (cueBins.has(f.toLowerCase()) || cues.some((c) => f.startsWith(c)))))
      .filter((f) => !(['bin', 'raw'].includes(extOf(f)) && gdiDirs.has(dirOf(f))))
      .map((f) => { const name = f.split('/').pop().replace(/(\.nkit)?\.[^.]+$/i, ''); const g = { name, file: sys + '/' + f, ext: extOf(f) }; const l = labelMap.get(name.toLowerCase()); if (l) g.label = l; return g; });
    systems.push({ folder: sys, games });
  }
  return { systems };
}
function channels() {
  const d = dirs(), all = under(d.tv), out = [];
  const withDur = (rel) => ({ path: rel, duration: tree.files[d.tv + '/' + rel]?.dur || null });
  const folders = [...new Set(all.filter((p) => p.includes('/')).map((p) => p.split('/')[0]))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const name of folders) {
    const files = all.filter((p) => p.startsWith(name + '/') && VIDEO.has(extOf(p)));
    if (files.length) out.push({ name, files: files.map(withDur) });
  }
  for (const p of all.filter((p) => !p.includes('/') && ['txt', 'json'].includes(extOf(p)))) {
    const lines = (tree.texts[d.tv + '/' + p]?.text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (lines.length) out.push({ name: p.replace(/\.[^.]+$/, ''), sources: lines });
  }
  const loose = all.filter((p) => !p.includes('/') && VIDEO.has(extOf(p)));
  if (loose.length) out.push({ name: 'Drive Mix', files: loose.map(withDur) });
  return { channels: out };
}
function shows() {
  const d = dirs(), all = under(d.shows), out = [];
  for (const name of [...new Set(all.filter((p) => p.includes('/')).map((p) => p.split('/')[0]))]) {
    const eps = all.filter((p) => p.startsWith(name + '/') && VIDEO.has(extOf(p)));
    if (eps.length) out.push({ name, episodes: eps });
  }
  return { shows: out };
}
function custom() {
  const d = dirs(), list = (sub) => under(d.custom + '/' + sub).filter((p) => !p.includes('/') && IMAGE.has(extOf(p))).map((p) => sub + '/' + p);
  return { posters: list('Posters'), misc: list('Misc') };
}
function packages() {
  const d = dirs(), out = [];
  const folders = [...new Set(under(d.packages).filter((p) => p.includes('/')).map((p) => p.split('/')[0]))];
  for (const folder of folders) {
    const t = tree.texts[`${d.packages}/${folder}/package.json`];
    if (!t) { out.push({ folder, error: 'no package.json' }); continue; }
    try { out.push({ folder, json: JSON.parse(t.text) }); } catch (e) { out.push({ folder, error: 'package.json: ' + e.message }); }
  }
  return { packages: out, dir: 'Google Drive › ' + d.packages };
}

/** helper.get() for Drive mode: the same paths the Mac helper answers. */
export function get(p) {
  if (!tree) throw new Error('Drive library not loaded');
  const d = dirs();
  switch (p) {
    case '/api/status': return { ok: true, app: 'retroden-drive', version: 'Google Drive', config: { gamesDir: 'Google Drive › ' + d.games, tvDir: 'Google Drive › ' + d.tv, customDir: 'Google Drive › ' + d.custom }, driveDetected: true, features: ['shows', 'packages'] };
    case '/api/library': return library();
    case '/api/channels': return channels();
    case '/api/shows': return shows();
    case '/api/custom': return custom();
    case '/api/packages': return packages();
    default: throw new Error('not available from Google Drive: ' + p);
  }
}
/** helper.file() for Drive mode: a same-origin address that sw.js streams from Drive. */
export function fileUrl(root, rel) {
  const p = (tree && dirs()[root]) ? dirs()[root] + '/' + rel : rel;
  const f = tree?.files[p];
  if (!f) return appBase() + 'gdrive/missing/0/' + encodeURIComponent(rel.split('/').pop());
  return `${appBase()}gdrive/${f.id}/${f.size}/${encodeURIComponent(rel.split('/').pop())}`;
}
export const counts = () => tree ? { files: Object.keys(tree.files).length, at: tree.at, name: read().folderName || 'RetroDen' } : null;
export { shareToken };
