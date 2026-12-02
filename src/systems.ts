/**
 * P4ELEC game directories and supported single-file ROM extensions.
 * Other recognized game directories are scanned for archives and disc files.
 *
 * @see https://github.com/Kegg1701/P4ELEC/blob/9c19bfb2717a8790d96ee6104090e575966d5d00/AmberELEC/usr/config/emulationstation/es_systems.cfg
 */
const singleFileSystems: Record<string, readonly string[]> = {
  atari2600: ['.a26'],
  atari7800: ['.a78'],
  famicom: ['.nes'],
  fds: ['.fds'],
  gamegear: ['.gg'],
  gamegearh: ['.gg'],
  gb: ['.gb', '.gbc'],
  gba: ['.gba'],
  gbah: ['.gba'],
  gbc: ['.gb', '.gbc'],
  gbch: ['.gb', '.gbc'],
  gbh: ['.gb', '.gbc'],
  genesis: ['.gen', '.sg', '.smd'],
  genh: ['.gen', '.sg', '.smd'],
  mastersystem: ['.sms'],
  megadrive: ['.gen', '.sg', '.smd'],
  'megadrive-japan': ['.gen', '.sg', '.smd'],
  n64: ['.n64', '.v64', '.z64'],
  nds: ['.nds'],
  nes: ['.nes'],
  nesh: ['.nes'],
  ngp: ['.ngc', '.ngp'],
  ngpc: ['.ngc'],
  pcengine: ['.pce'],
  satellaview: ['.sfc', '.smc'],
  sega32x: ['.32x', '.smd'],
  'sg-1000': ['.sg'],
  'sc-3000': ['.sg'],
  sgfx: ['.pce'],
  sfc: ['.sfc', '.smc'],
  snes: ['.sfc', '.smc'],
  snesh: ['.sfc', '.smc'],
  tg16: ['.pce'],
  virtualboy: ['.vb'],
  wonderswan: ['.ws'],
  wonderswancolor: ['.wsc'],
};

const otherGameSystems = new Set([
  '3do',
  'advision',
  'amiga',
  'amiga1200',
  'amigacd32',
  'amstradcpc',
  'arcade',
  'atari5200',
  'atari800',
  'atarijaguar',
  'atarilynx',
  'atarist',
  'atomiswave',
  'c128',
  'c16',
  'c64',
  'cdi',
  'channelf',
  'coleco',
  'cps1',
  'cps2',
  'cps3',
  'dreamcast',
  'easyrpg',
  'ep64-128',
  'fbneo',
  'gamate',
  'gameandwatch',
  'gameking',
  'gamemaster',
  'gamepocketcomputer',
  'gx4000',
  'intellivision',
  'mame',
  'megacd',
  'megaduck',
  'msx',
  'msx2',
  'naomi',
  'neocd',
  'neogeo',
  'odyssey',
  'pc',
  'pc88',
  'pc98',
  'pcenginecd',
  'pcfx',
  'pokemini',
  'psp',
  'pspminis',
  'psx',
  'pv1000',
  'saturn',
  'scummvm',
  'scv',
  'segacd',
  'snesmsu1',
  'sufami',
  'supervision',
  'tg16cd',
  'thomson',
  'tvc',
  'vectrex',
  'vic20',
  'videopac',
  'x1',
  'x68000',
  'zx81',
  'zxspectrum',
]);

const ambiguousMdSystems = new Set([
  'genesis',
  'genh',
  'megadrive',
  'megadrive-japan',
  'sega32x',
]);

export function isGameSystem(system: string): boolean {
  return (
    Object.hasOwn(singleFileSystems, system) || otherGameSystems.has(system)
  );
}

export function isSingleFileGame(system: string, extension: string): boolean {
  return singleFileSystems[system]?.includes(extension) ?? false;
}

export function requiresManualReview(
  system: string,
  extension: string,
): boolean {
  return (
    (extension === '.md' && ambiguousMdSystems.has(system)) ||
    (system === 'snesmsu1' && ['.sfc', '.smc'].includes(extension))
  );
}
