// Which Touch controller button does what, per system: shown on a card when a game starts.
// The pad numbers are EmulatorJS's (its own control lists name them per system); xr.js sends them.

// Touch controller → pad number. N64 gets its own: its A, B and Z sit elsewhere on the pad.
export const QUEST = { a: 8, b: 0, x: 9, y: 1, lt: 10, rt: 11, ls: 2, rs: 3 };
export const QUEST_N64 = { a: 0, b: 1, x: 10, y: -1, lt: 12, rt: 11, ls: -1, rs: 3 };

const SEGA16 = { 1: 'A', 0: 'B', 8: 'C', 10: 'X', 9: 'Y', 11: 'Z', 2: 'Mode', 3: 'Start' };
const NAMES = {
  nes: { 8: 'A', 0: 'B', 2: 'Select', 3: 'Start' },
  gb: { 8: 'A', 0: 'B', 2: 'Select', 3: 'Start' },
  gbc: { 8: 'A', 0: 'B', 2: 'Select', 3: 'Start' },
  gba: { 8: 'A', 0: 'B', 10: 'L', 11: 'R', 2: 'Select', 3: 'Start' },
  snes: { 8: 'A', 0: 'B', 9: 'X', 1: 'Y', 10: 'L', 11: 'R', 2: 'Select', 3: 'Start' },
  nds: { 8: 'A', 0: 'B', 9: 'X', 1: 'Y', 10: 'L', 11: 'R', 2: 'Select', 3: 'Start' },
  vb: { 8: 'A', 0: 'B', 10: 'L', 11: 'R', 2: 'Select', 3: 'Start' },
  n64: { 0: 'A', 1: 'B', 10: 'L', 11: 'R', 12: 'Z', 3: 'Start' },
  genesis: SEGA16, segacd: SEGA16, s32x: SEGA16,
  sms: { 0: '1 (and Start)', 8: '2' }, sg1000: { 0: '1', 8: '2' },
  gg: { 0: '1', 8: '2', 3: 'Start' },
  saturn: { 1: 'A', 0: 'B', 8: 'C', 9: 'X', 10: 'Y', 11: 'Z', 3: 'Start' },
  psx: { 0: '✕', 8: '○', 1: '□', 9: '△', 10: 'L1', 11: 'R1', 2: 'Select', 3: 'Start' },
  pce: { 8: 'I', 0: 'II', 2: 'Select', 3: 'Run' },
  atari2600: { 0: 'Fire', 2: 'Select', 3: 'Reset', 10: 'Left difficulty', 11: 'Right difficulty' },
  atari7800: { 0: '1', 8: '2', 9: 'Reset', 2: 'Select', 3: 'Pause', 10: 'Left difficulty', 11: 'Right difficulty' },
  lynx: { 8: 'A', 0: 'B', 10: 'Option 1', 11: 'Option 2', 3: 'Start' },
  ngp: { 0: 'A', 8: 'B', 3: 'Option' },
  ws: { 8: 'A', 0: 'B', 3: 'Start' },
  coleco: { 8: 'Left fire', 0: 'Right fire', 9: 'Keypad 1', 1: 'Keypad 2', 10: 'Keypad 4', 11: 'Keypad 3', 2: '*', 3: '#' },
  jaguar: { 8: 'A', 0: 'B', 1: 'C', 2: 'Pause', 3: 'Option' },
  '3do': { 1: 'A', 0: 'B', 8: 'C', 10: 'L', 11: 'R', 2: 'X', 3: 'P' },
  arcade: { 0: 'Button 1', 8: 'Button 2', 1: 'Button 3', 9: 'Button 4', 10: 'Button 5', 11: 'Button 6' },
};
const KEYS = [['a', 'A'], ['b', 'B'], ['x', 'X'], ['y', 'Y'], ['lt', 'Left trigger'], ['rt', 'Right trigger'], ['ls', 'Left stick click'], ['rs', 'Right stick click']];
const STICK = { n64: [['Left stick', 'Control stick'], ['Right stick', 'C buttons']], ws: [['Left stick', 'X pad']] };

/** Lines for the card: [what you press, what it does]. Null for games played another way. */
export function controlsFor(system, emu) {
  if (!emu) return null;
  if (emu.api === 'wii') return [['Aim', 'Point at the screen'], ['Trigger', 'B (shoot)'], ['A', 'A'], ['B', '1'], ['X', '2'], ['Y', '+'], ['Other trigger', '−'], ['Left stick', 'D-pad'], ['Off the screen', 'Reload']];
  if (emu.gun) return [['Aim', 'Point at the screen'], ['Trigger', 'Shoot'], ...(emu.reload ? [['Off the screen', 'Reload']] : []), ['Right stick click', system === 'arcade' ? 'Coins and Start' : 'Start']];
  const names = NAMES[system]; if (!names) return null;
  const q = system === 'n64' ? QUEST_N64 : QUEST, rows = [];
  for (const [k, label] of KEYS) {
    if (system === 'arcade' && k === 'rs') { rows.push([label, 'Coins and Start']); continue; }
    const n = names[q[k]]; if (n) rows.push([label, n]);
  }
  rows.push(...(STICK[system] || [['Left stick', 'D-pad']]));
  return rows;
}
