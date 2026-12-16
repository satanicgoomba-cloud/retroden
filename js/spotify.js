// Spotify: PKCE login (no server), Web Playback SDK device "RetroDen Turntable",
// search, and playback of a pressed record (single, queue, album/playlist).
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';
const LS = 'retroden.spotify';
const redirectUri = () => location.origin + location.pathname;

let tok = JSON.parse(localStorage.getItem(LS) || 'null');
let player = null, deviceId = null, readyWaiters = [];
export const spotifyState = { ready: false, error: null, user: null, track: null, paused: true };
const listeners = new Set();
const emit = () => listeners.forEach((f) => f(spotifyState));
export const onSpotify = (f) => listeners.add(f);

export const getClientId = () => localStorage.getItem('retroden.spotifyClientId') || '';
export const setClientId = (id) => localStorage.setItem('retroden.spotifyClientId', id.trim());
export const isLoggedIn = () => !!tok?.refresh_token;

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function login() {
  const cid = getClientId();
  if (!cid) throw new Error('Add your Spotify Client ID in Settings first.');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem('retroden.pkce', verifier);
  const p = new URLSearchParams({ response_type: 'code', client_id: cid, scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge, redirect_uri: redirectUri() });
  location.href = 'https://accounts.spotify.com/authorize?' + p;
}

export function logout() { tok = null; localStorage.removeItem(LS); player?.disconnect(); player = null; spotifyState.ready = false; emit(); }

async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: getClientId(), ...params }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || 'token error');
  tok = { ...tok, ...j, expires_at: Date.now() + j.expires_in * 1000 - 60000 };
  localStorage.setItem(LS, JSON.stringify(tok));
}

export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.get('code') && !q.get('error')) return false;
  const code = q.get('code');
  history.replaceState(null, '', redirectUri());
  if (!code) { spotifyState.error = q.get('error'); emit(); return false; }
  await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: sessionStorage.getItem('retroden.pkce') });
  return true;
}

async function accessToken() {
  if (!tok) throw new Error('Not logged in to Spotify');
  if (Date.now() > tok.expires_at) await tokenRequest({ grant_type: 'refresh_token', refresh_token: tok.refresh_token });
  return tok.access_token;
}

export async function api(path, opts = {}) {
  const r = await fetch('https://api.spotify.com/v1' + path, { ...opts, headers: { Authorization: 'Bearer ' + (await accessToken()), 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 204) return null;
  const t = await r.text();
  const j = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error(j?.error?.message || 'Spotify error ' + r.status);
  return j;
}

export function initPlayer() {
  if (player || !isLoggedIn()) return;
  const start = () => {
    player = new window.Spotify.Player({ name: 'RetroDen Turntable', getOAuthToken: (cb) => accessToken().then(cb).catch(() => {}), volume: 0.8 });
    player.addListener('ready', ({ device_id }) => { deviceId = device_id; spotifyState.ready = true; emit(); readyWaiters.splice(0).forEach((f) => f()); });
    player.addListener('not_ready', () => { spotifyState.ready = false; emit(); });
    player.addListener('initialization_error', ({ message }) => { spotifyState.error = message; emit(); });
    player.addListener('authentication_error', ({ message }) => { spotifyState.error = message; emit(); });
    player.addListener('account_error', () => { spotifyState.error = 'Spotify Premium is required for in-browser playback.'; emit(); });
    player.addListener('player_state_changed', (s) => { if (!s) return; spotifyState.track = s.track_window.current_track; spotifyState.paused = s.paused; emit(); });
    player.connect();
    api('/me').then((u) => { spotifyState.user = u; emit(); }).catch(() => {});
  };
  if (window.Spotify) start();
  else {
    window.onSpotifyWebPlaybackSDKReady = start;
    const s = document.createElement('script'); s.src = 'https://sdk.scdn.co/spotify-player.js'; document.head.appendChild(s);
  }
}

const waitReady = () => (spotifyState.ready ? Promise.resolve() : new Promise((r) => readyWaiters.push(r)));

export async function search(q) {
  const j = await api('/search?' + new URLSearchParams({ q, type: 'track,album,playlist', limit: '8' }));
  const img = (imgs) => imgs?.[0]?.url;
  return {
    tracks: (j.tracks?.items || []).filter(Boolean).map((t) => ({ kind: 'track', uri: t.uri, name: t.name, artist: t.artists.map((a) => a.name).join(', '), cover: img(t.album.images) })),
    albums: (j.albums?.items || []).filter(Boolean).map((a) => ({ kind: 'album', uri: a.uri, name: a.name, artist: a.artists.map((x) => x.name).join(', '), cover: img(a.images) })),
    playlists: (j.playlists?.items || []).filter(Boolean).map((p) => ({ kind: 'playlist', uri: p.uri, name: p.name, artist: p.owner?.display_name || '', cover: img(p.images) })),
  };
}

// record: { kind: 'single'|'queue'|'album'|'playlist', uris?, contextUri?, shuffle }
export async function playRecord(rec, fromStart) {
  player?.activateElement?.();
  await waitReady();
  if (!fromStart && rec._started) { await player.resume(); return; }
  await api(`/me/player/shuffle?state=${rec.shuffle ? 'true' : 'false'}&device_id=${deviceId}`, { method: 'PUT' }).catch(() => {});
  const body = rec.contextUri ? { context_uri: rec.contextUri } : { uris: rec.uris };
  await api(`/me/player/play?device_id=${deviceId}`, { method: 'PUT', body: JSON.stringify(body) });
  rec._started = true;
}
export async function pause() { try { await player?.pause(); } catch {} }
export function activate() { player?.activateElement?.(); }

let lastVol = -1;
export function setVolume(v) {
  if (!player || Math.abs(v - lastVol) < 0.04) return;
  lastVol = v; player.setVolume(Math.max(0, Math.min(1, v))).catch(() => {});
}
