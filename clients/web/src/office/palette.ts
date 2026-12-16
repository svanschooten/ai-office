/**
 * Material ramps (design/GAME.md, "One sprite set, four themes").
 *
 * The art is drawn once, in key colors: each pixel of a room or a piece of
 * furniture names a material and a shade, not a color. At load the game
 * recolors the art for the theme from the ramps below, which follow the
 * concept art (design/sheets/office.html). Characters use their own
 * materials, recolored per outfit instead.
 *
 * Pure, and free of Vue and Phaser: the art generator imports it too.
 */

/** The materials of rooms and furniture, in key order. */
export const MATERIALS = [
  'floor',
  'floorAlt',
  'wall',
  'trim',
  'wood',
  'deskTop',
  'metal',
  'screen',
  'glass',
  'city',
  'paper',
  'note',
  'leaf',
  'pot',
  'post',
  'rug',
  // The building from outside
  'facade',
  'street',
  /** One shade per state of who is behind the window: working, waiting, paused, idle. */
  'lamp',
  /** What went wrong: the bin for undeliverable mail. */
  'alert',
  'blueprint',
] as const;
export type Material = (typeof MATERIALS)[number];

/** The parts of a character, recolored per outfit. */
export const BODY = ['skin', 'hair', 'shirt', 'trousers', 'shoes', 'eye'] as const;
export type BodyPart = (typeof BODY)[number];

/** Shades per material, darkest first. */
export const SHADES = 4;

export type Rgb = readonly [number, number, number];
/** One color per shade, darkest first. */
export type Ramp = readonly [string, string, string, string];

/**
 * The key color of a shade of a material. Red 255 marks room materials,
 * 254 body parts; no other art uses those reds with these steps.
 */
export function keyColor(index: number, shade: number, body = false): Rgb {
  return [body ? 254 : 255, 3 + index * 12, 3 + shade * 40];
}

export function materialKey(material: Material, shade: number): Rgb {
  return keyColor(MATERIALS.indexOf(material), shade);
}

export function bodyKey(part: BodyPart, shade: number): Rgb {
  return keyColor(BODY.indexOf(part), shade, true);
}

export type Style = 'cyber' | 'retro';
export type Mode = 'light' | 'dark';
export type ThemeName = `${Style}-${Mode}`;

export interface ScenePalette {
  /** Behind the building. */
  background: string;
  ramps: Record<Material, Ramp>;
}

/*
 * Light mode is day and dark mode is night: windows show sky or city
 * lights, and at night screens and neon glow.
 */
export const PALETTES: Record<ThemeName, ScenePalette> = {
  'cyber-dark': {
    background: '#05070d',
    ramps: {
      floor: ['#0b0f19', '#0f1624', '#121a29', '#1a2436'],
      floorAlt: ['#0b111d', '#101a2c', '#14203a', '#1c2b45'],
      wall: ['#0b0f19', '#131b2a', '#1a2538', '#243247'],
      trim: ['#0a6f7a', '#00b8d4', '#00f0ff', '#bffcff'],
      wood: ['#141d2b', '#1f2b3e', '#26344b', '#2b3a52'],
      deskTop: ['#1f2b3e', '#2b3a52', '#33445f', '#00f0ff'],
      metal: ['#1e2938', '#2a3650', '#3b4a62', '#55667f'],
      screen: ['#0b0f19', '#008fa3', '#00c8e0', '#bffcff'],
      glass: ['#03050a', '#05070d', '#0a0f1a', '#0e1526'],
      city: ['#a855f7', '#00f0ff', '#ffb800', '#ff2e63'],
      paper: ['#0a1822', '#0d2230', '#123042', '#00f0ff'],
      note: ['#00f0ff', '#a855f7', '#00ff99', '#ffb800'],
      leaf: ['#0b4f49', '#0b6f66', '#14b8a6', '#5eead4'],
      pot: ['#141d2b', '#1e2938', '#2a3650', '#00f0ff'],
      post: ['#05070d', '#007a8f', '#00b8d4', '#7ff6ff'],
      rug: ['#0d1220', '#111a2c', '#162238', '#a855f7'],
      facade: ['#0c111c', '#121826', '#1a2233', '#00f0ff'],
      street: ['#080b13', '#0b0f19', '#0f1522', '#007a8f'],
      lamp: ['#00ff99', '#ffb800', '#a855f7', '#1f6f7a'],
      alert: ['#3a0d1c', '#8f1a3a', '#ff2e63', '#ff9db5'],
      blueprint: ['#012a3a', '#00556b', '#00a5c4', '#bffcff'],
    },
  },
  'cyber-light': {
    background: '#d6ecf8',
    ramps: {
      floor: ['#c5d0dc', '#dfe6ee', '#eef2f7', '#ffffff'],
      floorAlt: ['#bfcbd8', '#d6dfe9', '#e5ebf2', '#f8fafc'],
      wall: ['#94a3b8', '#cbd5e1', '#e2e8f0', '#f8fafc'],
      trim: ['#075985', '#0369a1', '#0284c7', '#7dd3fc'],
      wood: ['#94a3b8', '#cbd5e1', '#e2e8f0', '#f1f5f9'],
      deskTop: ['#cbd5e1', '#e2e8f0', '#ffffff', '#0284c7'],
      metal: ['#334155', '#475569', '#64748b', '#94a3b8'],
      screen: ['#1e293b', '#0369a1', '#0ea5e9', '#e0f2fe'],
      glass: ['#9ccbe0', '#b4d9ea', '#cde6f3', '#e6f4fb'],
      city: ['#a9b9ca', '#b8c6d4', '#c7d2de', '#ffffff'],
      paper: ['#cbd5e1', '#e2e8f0', '#f1f5f9', '#0284c7'],
      note: ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24'],
      leaf: ['#0b6b62', '#0d9488', '#14b8a6', '#5eead4'],
      pot: ['#cbd5e1', '#e2e8f0', '#ffffff', '#0284c7'],
      post: ['#0f172a', '#0369a1', '#0284c7', '#7dd3fc'],
      rug: ['#b6c2d0', '#cbd5e1', '#dbe3ec', '#7c3aed'],
      facade: ['#cdd9e6', '#f1f5f9', '#e2e8f0', '#0284c7'],
      street: ['#7c8da3', '#94a3b8', '#dbe3ec', '#ffffff'],
      lamp: ['#34d399', '#fbbf24', '#a78bfa', '#9ccbe0'],
      alert: ['#7f1d1d', '#b91c1c', '#dc2626', '#fca5a5'],
      blueprint: ['#0c4a6e', '#0369a1', '#7dd3fc', '#f0f9ff'],
    },
  },
  'retro-light': {
    background: '#cfe0e8',
    ramps: {
      floor: ['#8a7b63', '#a68e69', '#b39b75', '#b9a27d'],
      floorAlt: ['#84755d', '#a08863', '#ad956f', '#b39c77'],
      wall: ['#b9ab94', '#d6cbb8', '#e8dfd0', '#f3ecdf'],
      trim: ['#4f3219', '#6b4423', '#8b5e34', '#b98552'],
      wood: ['#5a3b20', '#7a5230', '#8a5d36', '#9a6a3c'],
      deskTop: ['#7a5230', '#9a6a3c', '#aa7646', '#b98552'],
      metal: ['#3e382f', '#5b5346', '#7a7060', '#e6dccb'],
      screen: ['#2b302b', '#246f43', '#2f9e5b', '#c4f5d4'],
      glass: ['#a9bfca', '#bdd0d9', '#cfe0e8', '#e9eef0'],
      city: ['#9fadb5', '#b2bec4', '#c4ced3', '#ffffff'],
      paper: ['#8b5e34', '#b08559', '#c9a27a', '#d9b88f'],
      note: ['#fbe696', '#faf7f2', '#f2c9a0', '#b91c1c'],
      leaf: ['#255138', '#2f6a45', '#3f7d4e', '#5f9e6a'],
      pot: ['#7a3f22', '#9a512d', '#b5653a', '#cf8358'],
      post: ['#1c2229', '#9a6612', '#c9861a', '#e6b04a'],
      rug: ['#142946', '#1e3a60', '#284a78', '#d6cbb8'],
      facade: ['#cbbd9f', '#e8dcc6', '#a08f72', '#8b5e34'],
      street: ['#587340', '#6f8f4e', '#86a862', '#faf7f2'],
      lamp: ['#7fd69c', '#f5c451', '#c9a27a', '#dce8ec'],
      alert: ['#5f1414', '#8f1d1d', '#b91c1c', '#e08a7a'],
      blueprint: ['#142946', '#2b5486', '#9db8d8', '#f3ecdf'],
    },
  },
  'retro-dark': {
    background: '#0e0b08',
    ramps: {
      floor: ['#14100c', '#221a13', '#271e16', '#2b2119'],
      floorAlt: ['#120e0a', '#1f1812', '#241b14', '#281f17'],
      wall: ['#14100c', '#1f1913', '#2a2119', '#382e22'],
      trim: ['#2a1d12', '#3a2a1c', '#5a4129', '#7a5a3a'],
      wood: ['#2a1e13', '#3f2d1d', '#4a3522', '#573f28'],
      deskTop: ['#3f2d1d', '#573f28', '#634831', '#7a5a3a'],
      metal: ['#2b241c', '#4a3f33', '#5a5246', '#6b6152'],
      screen: ['#120e0a', '#b45309', '#f59e0b', '#fde68a'],
      glass: ['#0a0806', '#0e0b08', '#14100c', '#1c1712'],
      city: ['#f59e0b', '#c9b458', '#e9d58a', '#f59e0b'],
      paper: ['#2a2016', '#4a3826', '#5c4630', '#6e5539'],
      note: ['#c9b458', '#c6b499', '#c9a27a', '#dc2626'],
      leaf: ['#13271a', '#1d3b28', '#2f5d3e', '#3f7a52'],
      pot: ['#4a2c18', '#5f3820', '#7a4a2a', '#94603a'],
      post: ['#0e0b08', '#8a5d12', '#c9861a', '#e6b04a'],
      rug: ['#10142a', '#1a2140', '#222b52', '#7a6750'],
      facade: ['#1d1711', '#2a2119', '#33281e', '#7a5a3a'],
      street: ['#0f0c09', '#14100c', '#1f1912', '#7a6750'],
      lamp: ['#f59e0b', '#e9d58a', '#7a5a3a', '#4a3a22'],
      alert: ['#3a1010', '#6b1a1a', '#a32424', '#dc6a5a'],
      blueprint: ['#0d1730', '#1d3157', '#56729f', '#c6d3e8'],
    },
  },
};

/** Outfits: characters keep their own colors, varied per worker. */
export type Outfit = Record<BodyPart, Ramp>;

export const OUTFITS: readonly Outfit[] = [
  {
    skin: ['#8d5a3b', '#b07650', '#c98f63', '#e0aa7f'],
    hair: ['#1a1410', '#2b2018', '#3d2e22', '#55402f'],
    shirt: ['#0b5f6b', '#0e7c8b', '#14a3b5', '#5fd3e0'],
    trousers: ['#1b2030', '#262d42', '#323b55', '#3f4a68'],
    shoes: ['#0b0d12', '#161a22', '#22262f', '#2e333d'],
    eye: ['#0b0d12', '#0b0d12', '#ffffff', '#ffffff'],
  },
  {
    skin: ['#c2875f', '#dba27a', '#eebd95', '#f7d3b3'],
    hair: ['#7a2e12', '#a33f18', '#c4541f', '#e0743a'],
    shirt: ['#5b2a86', '#7a3ab3', '#9a55d6', '#c49af0'],
    trousers: ['#2b2b33', '#3a3a45', '#4a4a57', '#5c5c6b'],
    shoes: ['#3b1d0e', '#522a15', '#6b381d', '#7f4826'],
    eye: ['#0b0d12', '#0b0d12', '#ffffff', '#ffffff'],
  },
  {
    skin: ['#5a3a26', '#744b31', '#8f5d3d', '#a8744f'],
    hair: ['#0a0a0c', '#141418', '#1f1f25', '#2c2c35'],
    shirt: ['#8a5a00', '#b37600', '#d99a1a', '#f2c25a'],
    trousers: ['#24331f', '#30442a', '#3d5636', '#4b6a43'],
    shoes: ['#0b0d12', '#161a22', '#22262f', '#2e333d'],
    eye: ['#0b0d12', '#0b0d12', '#ffffff', '#ffffff'],
  },
];

export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const pack = ([r, g, b]: Rgb) => (r << 16) | (g << 8) | b;

/** From key color to themed color, for `recolor`. */
export type ColorMap = Map<number, Rgb>;

export function sceneColors(theme: ThemeName): ColorMap {
  const map: ColorMap = new Map();
  for (const material of MATERIALS) {
    PALETTES[theme].ramps[material].forEach((hex, shade) =>
      map.set(pack(materialKey(material, shade)), hexToRgb(hex))
    );
  }
  return map;
}

export function outfitColors(outfit: Outfit): ColorMap {
  const map: ColorMap = new Map();
  for (const part of BODY) {
    outfit[part].forEach((hex, shade) =>
      map.set(pack(bodyKey(part, shade)), hexToRgb(hex))
    );
  }
  return map;
}

/**
 * Recolor RGBA pixels in place: key colors become their mapped color,
 * other pixels and transparency stay as they are. Returns how many
 * pixels changed.
 */
export function recolor(pixels: Uint8ClampedArray | Uint8Array, colors: ColorMap): number {
  let changed = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const to = colors.get((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
    if (to === undefined) continue;
    pixels[i] = to[0];
    pixels[i + 1] = to[1];
    pixels[i + 2] = to[2];
    changed++;
  }
  return changed;
}

export function themeName(style: Style, mode: Mode): ThemeName {
  return `${style}-${mode}`;
}
