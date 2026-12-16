// System definitions. `aliases` match the system folder names you use under Games/
// (EmuVR-style), `core` is the in-browser libretro core (EmulatorJS), `thumbs` is the
// libretro-thumbnails repo used to auto-fetch box art for cartridge labels.
// `media` decides the physical object: front-loading cart, top cart, small cart, card, disc, board.
// `console` picks one of the original console models in models.js.

export const SYSTEMS = {
  nes: { label: '8-Bit Home System', aliases: ['nes', 'famicom', 'fc', 'nintendo entertainment system', 'nintendo - nintendo entertainment system', 'fds'], ext: ['nes', 'fds', 'unf', 'unif'], core: 'nes', thumbs: 'Nintendo - Nintendo Entertainment System', media: 'cart', cart: [0.12, 0.134, 0.018], cartColor: 0x8d8d8a, console: 'frontloader', year: 1985 },
  snes: { label: '16-Bit Super System', aliases: ['snes', 'super nintendo', 'sfc', 'super famicom', 'nintendo - super nintendo entertainment system'], ext: ['sfc', 'smc', 'swc', 'fig', 'bs'], core: 'snes', thumbs: 'Nintendo - Super Nintendo Entertainment System', media: 'cart', cart: [0.135, 0.11, 0.02], cartColor: 0x9e9ea4, console: 'super16', year: 1991 },
  n64: { label: '64-Bit Console', aliases: ['n64', 'nintendo 64', 'nintendo - nintendo 64'], ext: ['n64', 'z64', 'v64'], core: 'n64', thumbs: 'Nintendo - Nintendo 64', media: 'cart', cart: [0.116, 0.076, 0.018], cartColor: 0x3a3a3e, console: 'tri64', year: 1996 },
  gb: { label: 'Pocket Handheld', aliases: ['gb', 'game boy', 'gameboy', 'nintendo - game boy'], ext: ['gb'], core: 'gb', thumbs: 'Nintendo - Game Boy', media: 'smallcart', cart: [0.057, 0.065, 0.008], cartColor: 0x8f8f8c, console: 'handheld', year: 1989 },
  gbc: { label: 'Pocket Color', aliases: ['gbc', 'game boy color', 'gameboy color', 'nintendo - game boy color'], ext: ['gbc'], core: 'gb', thumbs: 'Nintendo - Game Boy Color', media: 'smallcart', cart: [0.057, 0.065, 0.008], cartColor: 0x2b2b30, console: 'handheld', year: 1998 },
  gba: { label: 'Pocket Advance', aliases: ['gba', 'game boy advance', 'gameboy advance', 'nintendo - game boy advance'], ext: ['gba'], core: 'gba', thumbs: 'Nintendo - Game Boy Advance', media: 'smallcart', cart: [0.057, 0.035, 0.008], cartColor: 0x55555c, console: 'handheld', year: 2001 },
  nds: { label: 'Dual Screen Handheld', aliases: ['nds', 'ds', 'nintendo ds', 'nintendo - nintendo ds'], ext: ['nds'], core: 'nds', thumbs: 'Nintendo - Nintendo DS', media: 'card', cart: [0.035, 0.033, 0.004], cartColor: 0x333338, console: 'handheld', year: 2004 },
  vb: { label: 'Virtual 3D Visor', aliases: ['vb', 'virtual boy', 'virtualboy', 'nintendo - virtual boy'], ext: ['vb', 'vboy'], core: 'vb', thumbs: 'Nintendo - Virtual Boy', media: 'smallcart', cart: [0.065, 0.07, 0.01], cartColor: 0x222222, console: 'handheld', year: 1995 },
  genesis: { label: '16-Bit Drive', aliases: ['genesis', 'mega drive', 'megadrive', 'md', 'sega genesis', 'sega - mega drive - genesis'], ext: ['md', 'gen', 'smd', 'bin'], core: 'segaMD', thumbs: 'Sega - Mega Drive - Genesis', media: 'cart', cart: [0.1, 0.13, 0.02], cartColor: 0x151515, console: 'drive16', year: 1989 },
  sms: { label: '8-Bit Master Unit', aliases: ['sms', 'master system', 'mastersystem', 'sega - master system - mark iii'], ext: ['sms'], core: 'segaMS', thumbs: 'Sega - Master System - Mark III', media: 'cart', cart: [0.1, 0.12, 0.018], cartColor: 0x1a1a1a, console: 'drive16', year: 1986 },
  sg1000: { label: '8-Bit Card Unit (SG-1000)', aliases: ['sg1000', 'sg-1000', 'sg 1000', 'sg', 'sega sg-1000', 'sega - sg-1000'], ext: ['sg'], core: 'segaMS', thumbs: 'Sega - SG-1000', media: 'cart', cart: [0.1, 0.12, 0.018], cartColor: 0x1a1a1a, console: 'drive16', year: 1983 },
  gg: { label: 'Color Handheld', aliases: ['gg', 'game gear', 'gamegear', 'sega - game gear'], ext: ['gg'], core: 'segaGG', thumbs: 'Sega - Game Gear', media: 'smallcart', cart: [0.068, 0.054, 0.01], cartColor: 0x1a1a1a, console: 'handheld', year: 1991 },
  segacd: { label: '16-Bit Disc Add-on', aliases: ['segacd', 'sega cd', 'mega cd', 'megacd', 'sega - mega-cd - sega cd'], ext: ['cue', 'chd', 'iso'], core: 'segaCD', thumbs: 'Sega - Mega-CD - Sega CD', media: 'disc', console: 'discbox', year: 1992 },
  s32x: { label: '32X Booster', aliases: ['32x', 'sega 32x', 'sega - 32x'], ext: ['32x'], core: 'sega32x', thumbs: 'Sega - 32X', media: 'cart', cart: [0.1, 0.13, 0.02], cartColor: 0x151515, console: 'drive16', year: 1994 },
  dreamcast: { label: 'Dream Disc Console (Dreamcast)', aliases: ['dreamcast', 'dc', 'sega dreamcast', 'sega - dreamcast'], ext: ['cdi', 'gdi', 'chd', 'cue'], core: null, nativeOnly: true, thumbs: 'Sega - Dreamcast', media: 'disc', console: 'discbox', year: 1999 },
  saturn: { label: '32-Bit Disc Console', aliases: ['saturn', 'sega saturn', 'sega - saturn'], ext: ['cue', 'chd', 'iso', 'ccd', 'mds'], core: 'segaSaturn', thumbs: 'Sega - Saturn', media: 'disc', console: 'discbox', year: 1995 },
  psx: { label: '32-Bit PlayDisc', aliases: ['psx', 'ps1', 'playstation', 'psone', 'sony - playstation'], ext: ['cue', 'chd', 'pbp', 'iso', 'img', 'm3u', 'ccd'], core: 'psx', thumbs: 'Sony - PlayStation', media: 'disc', console: 'discbox', year: 1995 },
  pce: { label: 'Turbo Card Console', aliases: ['pce', 'pc engine', 'pcengine', 'turbografx', 'turbografx-16', 'tg16', 'nec - pc engine - turbografx 16'], ext: ['pce', 'sgx'], core: 'pce', thumbs: 'NEC - PC Engine - TurboGrafx 16', media: 'card', cart: [0.085, 0.054, 0.003], cartColor: 0xe8e4da, console: 'mini', year: 1989 },
  atari2600: { label: 'Woodgrain VCS', aliases: ['atari 2600', 'atari2600', '2600', 'vcs', 'atari - 2600'], ext: ['a26'], core: 'atari2600', thumbs: 'Atari - 2600', media: 'cart', cart: [0.085, 0.1, 0.022], cartColor: 0x141414, console: 'woodgrain', year: 1977 },
  atari7800: { label: 'ProSystem', aliases: ['atari 7800', 'atari7800', '7800', 'atari - 7800'], ext: ['a78'], core: 'atari7800', thumbs: 'Atari - 7800', media: 'cart', cart: [0.085, 0.1, 0.022], cartColor: 0x2a2a2a, console: 'woodgrain', year: 1986 },
  lynx: { label: 'Color Portable', aliases: ['lynx', 'atari lynx', 'atari - lynx'], ext: ['lnx'], core: 'lynx', thumbs: 'Atari - Lynx', media: 'card', cart: [0.054, 0.034, 0.004], cartColor: 0x8e8e8e, console: 'handheld', year: 1989 },
  ngp: { label: 'Neo Pocket', aliases: ['ngp', 'ngpc', 'neo geo pocket', 'neo geo pocket color', 'snk - neo geo pocket color'], ext: ['ngp', 'ngc'], core: 'ngp', thumbs: 'SNK - Neo Geo Pocket Color', media: 'smallcart', cart: [0.045, 0.05, 0.006], cartColor: 0x2a2a2a, console: 'handheld', year: 1999 },
  ws: { label: 'Wonder Handheld', aliases: ['ws', 'wsc', 'wonderswan', 'wonderswan color', 'bandai - wonderswan color'], ext: ['ws', 'wsc'], core: 'ws', thumbs: 'Bandai - WonderSwan Color', media: 'smallcart', cart: [0.045, 0.05, 0.006], cartColor: 0x2a2a2a, console: 'handheld', year: 1999 },
  coleco: { label: 'Vision Console', aliases: ['coleco', 'colecovision', 'coleco - colecovision'], ext: ['col'], core: 'coleco', thumbs: 'Coleco - ColecoVision', media: 'cart', cart: [0.085, 0.1, 0.02], cartColor: 0x111111, console: 'woodgrain', year: 1982 },
  jaguar: { label: '64-Bit Cat', aliases: ['jaguar', 'atari jaguar', 'atari - jaguar'], ext: ['j64', 'jag'], core: 'jaguar', thumbs: 'Atari - Jaguar', media: 'cart', cart: [0.12, 0.09, 0.02], cartColor: 0x111111, console: 'tri64', year: 1993 },
  '3do': { label: 'Interactive Multiplayer', aliases: ['3do', 'the 3do company - 3do'], ext: ['cue', 'chd', 'iso'], core: '3do', thumbs: 'The 3DO Company - 3DO', media: 'disc', console: 'discbox', year: 1993 },
  wii: { label: 'Motion Console (Wii)', aliases: ['wii', 'nintendo wii', 'nintendo - wii', 'revolution'], ext: ['wbfs', 'rvz', 'wia', 'ciso', 'gcz', 'wad', 'iso'], core: null, nativeOnly: true, thumbs: 'Nintendo - Wii', media: 'dvd', cartColor: 0xf2f2f2, console: 'motion', year: 2006 },
  gc: { label: 'Cube Console (GameCube)', aliases: ['gc', 'gcn', 'ngc', 'gamecube', 'game cube', 'nintendo gamecube', 'nintendo - gamecube'], ext: ['gcm', 'rvz', 'ciso', 'gcz', 'iso'], core: null, nativeOnly: true, thumbs: 'Nintendo - GameCube', media: 'dvd', cartColor: 0x151515, console: 'cube', year: 2001 },
  ps2: { label: '128-Bit Slab (PS2)', aliases: ['ps2', 'playstation 2', 'sony - playstation 2'], ext: ['iso', 'chd', 'cso', 'bin', 'cue'], core: null, nativeOnly: true, thumbs: 'Sony - PlayStation 2', media: 'dvd', cartColor: 0x111111, console: 'slab2', year: 2000 },
  psp: { label: 'Portable Disc Handheld (PSP)', aliases: ['psp', 'playstation portable', 'sony - playstation portable'], ext: ['iso', 'cso', 'pbp', 'chd'], core: null, nativeOnly: true, thumbs: 'Sony - PlayStation Portable', media: 'card', cart: [0.065, 0.065, 0.006], cartColor: 0x1a1a1a, console: 'handheld', year: 2004 },
  arcade: { label: 'Arcade Supergun', aliases: ['arcade', 'mame', 'fbneo', 'fba', 'neogeo', 'neo geo', 'cps1', 'cps2', 'fbneo - arcade games'], ext: ['zip', '7z'], core: 'arcade', thumbs: 'FBNeo - Arcade Games', media: 'board', cart: [0.2, 0.14, 0.025], cartColor: 0x1f5a2a, console: 'supergun', year: 1990 },
};

export function systemForFolder(folder, sampleExt) {
  const f = folder.toLowerCase().trim();
  for (const [id, s] of Object.entries(SYSTEMS)) if (s.aliases.includes(f)) return id;
  for (const [id, s] of Object.entries(SYSTEMS)) if (s.aliases.some((a) => a.length > 3 && f.includes(a))) return id;
  if (sampleExt) for (const [id, s] of Object.entries(SYSTEMS)) if (s.ext.includes(sampleExt)) return id;
  return null;
}

export function systemForExt(e) {
  for (const [id, s] of Object.entries(SYSTEMS)) if (s.ext.includes(e) && s.media !== 'disc') return id;
  return null;
}

// Which systems a given console model accepts.
export function consoleAccepts(consoleSystem, gameSystem) {
  if (consoleSystem === gameSystem) return true;
  const family = [['gb', 'gbc', 'gba'], ['genesis', 's32x'], ['psx'], ['gc', 'wii']];
  return family.some((f) => f.includes(consoleSystem) && f.includes(gameSystem) && f.indexOf(consoleSystem) >= f.indexOf(gameSystem));
}
