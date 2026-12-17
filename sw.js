// RetroDen service worker: only streams Google Drive files (…/gdrive/<id>/<size>/<name>) with your login attached,
// so TVs, games, labels and posters can load them like ordinary files. Everything else goes straight to the network.
'use strict';
const TREE_CACHE = 'retroden-gdrive';
const TOKEN_KEY = 'https://retroden.invalid/gdrive/token';
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', json: 'application/json', glb: 'model/gltf-binary', gltf: 'model/gltf+json' };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function login() {
  try { const r = await (await caches.open(TREE_CACHE)).match(TOKEN_KEY); if (r) { const t = await r.json(); if (t.token && t.exp > Date.now()) return t; } } catch {}
  return null;
}
const GOOGLE_API = 'https://www.googleapis.com/drive/v3';
// a stand-in Drive server is only accepted when RetroDen itself runs on this computer (local testing)
const apiFor = (t) => (t.api && /^(127\.0\.0\.1|localhost)$/.test(new URL(self.registration.scope).hostname) ? t.api : GOOGLE_API);

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  const base = new URL('gdrive/', self.registration.scope);
  if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname)) return;
  e.respondWith(stream(e.request, u.pathname.slice(base.pathname.length)));
});

async function stream(req, rest) {
  const [id, sizeStr, name = ''] = rest.split('/');
  const size = +sizeStr || 0;
  if (!/^[\w-]{10,}$/.test(id)) return new Response('Not in your Drive library', { status: 404 });
  const t = await login();
  if (!t) return new Response('Google Drive login expired', { status: 401 });
  const headers = { Authorization: 'Bearer ' + t.token };
  // Work out the byte range ourselves: Google doesn't show Content-Range to pages, and <video> needs it to seek.
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  let start = 0, end = size - 1, partial = false;
  if (m && size && (m[1] || m[2])) {
    partial = true;
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); }
    else { start = Math.max(0, size - +m[2]); }
    if (start > end) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers.Range = `bytes=${start}-${end}`;
  }
  let r;
  try { r = await fetch(`${apiFor(t)}/files/${id}?alt=media&supportsAllDrives=true`, { headers, signal: req.signal }); }
  catch (err) { return new Response('Google Drive unreachable', { status: 502 }); }
  if (!r.ok) return new Response('Google Drive error ' + r.status, { status: r.status === 401 ? 401 : r.status === 404 ? 404 : 502 });
  const ext = (/\.([^.]+)$/.exec(decodeURIComponent(name))?.[1] || '').toLowerCase();
  const out = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (partial && r.status === 206) {
    out['Content-Range'] = `bytes ${start}-${end}/${size}`;
    out['Content-Length'] = String(end - start + 1);
    return new Response(r.body, { status: 206, headers: out });
  }
  if (size) out['Content-Length'] = String(size);
  return new Response(r.body, { status: 200, headers: out });
}
