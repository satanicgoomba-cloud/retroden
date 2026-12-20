// Arcade games are zips with short names ("ptblank.zip"), and the emulator (FBNeo) knows a game only by that name.
// This gives them their real titles, finds the other zips a game needs (its arcade board's BIOS, or the original game
// when the zip is a variant of it) and says which are light gun games.
let list = null, newer = new Set();
export const romId = (file) => String(file || '').split('/').pop().replace(/\.(zip|7z)$/i, '').toLowerCase();
/** js/arcade.json: { games: { id: [title, parent id, board id] }, newer: 'ids this emulator build does not have yet' } */
export async function loadArcade() {
  if (list) return;
  try { const j = await (await fetch(new URL('./arcade.json', import.meta.url))).json(); list = j.games; newer = new Set((j.newer || '').split(' ')); } catch (e) { console.warn('arcade names', e); }
}
const info = (id) => (list && Object.hasOwn(list, id) ? list[id] : null);
const BOARDS = /^(neogeo|pgm|cchip|ym2608|skns|decocass|konamigx|nmk004|midssio|bubsys|isgsm|atarisy1|systemy2|system22|model1io2?|namcoc\d+|coh\d+\w|astro_astrocde)$/;
export const isBoard = (id) => BOARDS.test(id);
export const title = (id) => info(id)?.[0] || null;

/** Splits a folder's zips into games (with their title) and board files. */
export function sortArcade(games) {
  const out = { games: [], zips: new Map() };
  for (const g of games) {
    g.rom = romId(g.file || g.name); out.zips.set(g.rom, g);
    if (isBoard(g.rom)) continue;
    g.name = title(g.rom) || g.name; out.games.push(g);
  }
  return out;
}
/** What a game needs besides its own zip: { need: [ids it can't start without], also: [ids that may hold missing parts] }. */
export function companions(id) {
  const i = info(id), need = [], also = [];
  if (i?.[2]) need.push(i[2]);
  if (i?.[1]) { also.push(i[1]); const p = info(i[1]); if (p?.[2] && p[2] !== i[2]) also.push(p[2]); }
  return { need, also };
}
/** Not in the browser's emulator yet: the Mac runs it instead (helper/arcade.js). */
export const needsMac = (id) => newer.has(id);
/** { stop } when a game can't run, { warn } when a file it needs isn't there. `zips`: what's in the Arcade folder. */
export function problem(id, zips) {
  if (!list) return {};
  if (!info(id)) return { stop: `The arcade emulator doesn't know “${id}.zip”. The zip needs its FBNeo name, for example ptblank.zip.` };
  const miss = companions(id).need.filter((b) => !zips.has(b));
  return miss.length ? { warn: `If ${title(id).replace(/\s*[([].*$/, '')} doesn't start, put ${miss.map((b) => b + '.zip').join(' and ')} in your Arcade folder too.` } : {};
}

// Light gun games, by the original's name. `reload`: pointing off the screen presses the game's reload button.
const GUNS = new Set(('ptblank ptblank2 ptblank3 lethalen term2 alien3 jpark opwolf opwolf3 othunder spacegun zombraid bbusters sgunner sgunner2 rchase revx '
  + 'mechatt lordgun dragngun undrfire gunbustr bang hotd vcop vcop2 timecris nycaptor trophyh turkhunt crossbow cheyenne combat cracksht claypign chiller hitnmiss whodunit showdown').split(' '));
const RELOAD = new Set(['lethalen', 'hotd', 'vcop', 'vcop2']);
export function arcadeGun(id) {
  const root = info(id)?.[1] || id;
  return GUNS.has(id) || GUNS.has(root) ? { gun: 'arcade', core: 'arcade', pad: false, reload: RELOAD.has(root) } : null;
}
