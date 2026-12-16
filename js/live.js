// Live TV + on-demand shows. Sources: Drive folders (via helper) and Internet Archive.
// Live channels need no server: every channel is a looping playlist whose position is
// computed from the wall clock, so flipping to a channel lands mid-show like real TV,
// and every TV/browser sees the same thing at the same moment.

export const IA_PRESETS = [
  { name: 'Cartoon Classics', sources: ['collection:classic_cartoons'] },
  { name: 'Classic TV', sources: ['collection:classic_tv'] },
  { name: 'Retro Commercials', sources: ['collection:classic_tv_commercials'] },
  { name: 'Movie Night', sources: ['collection:feature_films'] },
  { name: 'Silent Era', sources: ['collection:silent_films'] },
  { name: 'Prelinger Retro', sources: ['collection:prelinger'] },
];

const CACHE_KEY = 'retroden.iaCache.v1';
const TTL = 3 * 24 * 3600 * 1000;
let cache = {};
try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch {}
const saveCache = () => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { cache = {}; } };

function parseLength(l) {
  if (l == null) return null;
  if (/^\d+(\.\d+)?$/.test(String(l))) return parseFloat(l);
  const p = String(l).split(':').map(Number);
  if (p.some(isNaN)) return null;
  return p.reduce((a, b) => a * 60 + b, 0);
}

const VIDEO_PREF = ['h.264', 'h.264 IA', 'MPEG4', '512Kb MPEG4', 'HiRes MPEG4', 'Ogg Video', 'WebM'];

// One archive.org item -> list of playable videos.
async function iaItem(id) {
  const r = await fetch('https://archive.org/metadata/' + encodeURIComponent(id));
  const j = await r.json();
  if (!j.files) return [];
  const groups = new Map();
  for (const f of j.files) {
    const rank = VIDEO_PREF.indexOf(f.format);
    if (rank < 0) continue;
    const base = f.name.replace(/(_512kb|\.ia)?\.[^.]+$/i, '').replace(/\.(mpeg|mpg|avi|mov|mkv)$/i, '');
    const cur = groups.get(base);
    if (!cur || rank < cur.rank) groups.set(base, { rank, f });
  }
  const itemTitle = j.metadata?.title || id;
  const vids = [...groups.values()].map(({ f }) => ({
    title: groups.size > 1 ? (f.title || f.name.split('/').pop().replace(/\.[^.]+$/, '').replace(/[_ ]?512kb$/i, '').replace(/_/g, ' ')) : itemTitle,
    url: `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
    duration: parseLength(f.length),
    source: 'ia', id,
  }));
  vids.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  return vids;
}

async function iaSearch(q, rows = 40) {
  const p = new URLSearchParams({ q: `(${q}) AND mediatype:movies`, rows: String(rows), output: 'json' });
  p.append('fl[]', 'identifier'); p.append('sort[]', 'downloads desc');
  const r = await fetch('https://archive.org/advancedsearch.php?' + p);
  const j = await r.json();
  return (j.response?.docs || []).map((d) => d.identifier);
}

function parseSource(s) {
  s = s.trim();
  let m;
  if ((m = /archive\.org\/(?:details|download|embed)\/([^/?#\s]+)/.exec(s))) return { type: 'item', id: decodeURIComponent(m[1]) };
  if ((m = /^collection:\s*(\S+)/i.exec(s))) return { type: 'search', q: 'collection:' + m[1] };
  if ((m = /^search:\s*(.+)/i.exec(s))) return { type: 'search', q: m[1] };
  if (/^[\w.-]+$/.test(s)) return { type: 'item', id: s };
  return null;
}

// Resolve a list of sources to videos, cached for a few days.
export async function resolveSources(sources, { perSearch = 24 } = {}) {
  const out = [];
  for (const s of sources) {
    const key = s.trim();
    const hit = cache[key];
    if (hit && Date.now() - hit.t < TTL) { out.push(...hit.v); continue; }
    const src = parseSource(key);
    if (!src) continue;
    let vids = [];
    try {
      if (src.type === 'item') vids = await iaItem(src.id);
      else {
        const ids = await iaSearch(src.q, perSearch * 2);
        const shuffled = ids.sort(() => Math.random() - 0.5).slice(0, perSearch);
        const lists = await Promise.all(shuffled.map((id) => iaItem(id).catch(() => [])));
        // Collections are mostly one film per item: take the main video from each.
        vids = lists.map((l) => l.sort((a, b) => (b.duration || 0) - (a.duration || 0))[0]).filter(Boolean);
      }
    } catch (e) { console.warn('[ia]', key, e); }
    cache[key] = { t: Date.now(), v: vids };
    saveCache();
    out.push(...vids);
  }
  return out;
}

export function forgetSource(s) { delete cache[s.trim()]; saveCache(); }

const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// Where is this channel "right now"?
export function liveSlot(channel, nowMs = Date.now()) {
  const items = channel.items;
  if (!items?.length) return null;
  const durs = items.map((i) => (i.duration && i.duration > 5 ? i.duration : 1500));
  const total = durs.reduce((a, b) => a + b, 0);
  let t = ((nowMs / 1000) + (hash(channel.name) % total)) % total;
  for (let i = 0; i < items.length; i++) {
    if (t < durs[i]) return { index: i, item: items[i], offset: t, remaining: durs[i] - t, duration: durs[i] };
    t -= durs[i];
  }
  return { index: 0, item: items[0], offset: 0, remaining: durs[0], duration: durs[0] };
}

export function fmtTime(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m` : '<1m';
}
