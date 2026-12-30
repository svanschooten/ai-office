/**
 * Placeholder art for the office building (design/GAME.md, "Art"): drawn in
 * code, in key colors, until a pack is chosen. Writes to public/office/:
 *
 *   tiles/floor.png, tiles/walls.png   Tiled tilesets, 2:1 isometric, 64x32
 *   sprites/furniture.png + .json      an atlas; `anchor` is the footprint's
 *                                      top corner
 *   sprites/building.png + .json       the whole building's parts, 32x16 tiles;
 *                                      `anchor` is the back corner of its base
 *   chars/worker.png + .json           Aseprite export (hash, frame tags)
 *   maps/*.tmj                         a project floor with 10, 16 or 22 desks,
 *                                      the lounge, the lobby, the penthouse,
 *                                      accounting, HR, the archive, the engine room,
 *                                      the test lab, the library and the roof
 *                                      terrace, as Tiled saves them
 *
 * Run from clients/web:  node --experimental-strip-types scripts/office-art.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  bodyKey,
  materialKey,
  type BodyPart,
  type Material,
  type Rgb,
} from '../src/office/palette.ts';
import { MARKERS, type Marker } from '../src/office/poses.ts';
import { PROJECT_MAPS } from '../src/office/seats.ts';
import { FRONT, SIDE, STOREY } from '../src/office/stack.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'office');
const TW = 64;
const TH = 32;

// ---------------------------------------------------------------- PNG

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
function png(img: Img): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0);
  ihdr.writeUInt32BE(img.h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h);
  for (let y = 0; y < img.h; y++) {
    raw[y * (img.w * 4 + 1)] = 0;
    raw.set(img.px.subarray(y * img.w * 4, (y + 1) * img.w * 4), y * (img.w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ]);
}
function save(path: string, data: Buffer | string) {
  const file = join(OUT, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`wrote public/office/${path}`);
}

// ---------------------------------------------------------------- Raster

interface Img {
  w: number;
  h: number;
  px: Uint8Array;
}
const image = (w: number, h: number): Img => ({ w, h, px: new Uint8Array(w * h * 4) });
type Pt = readonly [number, number];

function set(img: Img, x: number, y: number, c: Rgb) {
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  img.px.set([c[0], c[1], c[2], 255], (y * img.w + x) * 4);
}
function opaque(img: Img, x: number, y: number) {
  return x >= 0 && y >= 0 && x < img.w && y < img.h && img.px[(y * img.w + x) * 4 + 3] !== 0;
}
/** A convex polygon, sampled at pixel centers. */
function poly(img: Img, pts: readonly Pt[], c: Rgb) {
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]);
  for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
    for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      let pos = false;
      let neg = false;
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i]!;
        const [bx, by] = pts[(i + 1) % pts.length]!;
        const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (cross > 1e-9) pos = true;
        if (cross < -1e-9) neg = true;
      }
      if (!(pos && neg)) set(img, x, y, c);
    }
  }
}
function line(img: Img, [x0, y0]: Pt, [x1, y1]: Pt, c: Rgb) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i++) {
    set(img, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, c);
  }
}
function rect(img: Img, x: number, y: number, w: number, h: number, c: Rgb) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(img, x + i, y + j, c);
}
function blit(dst: Img, src: Img, dx: number, dy: number, flip = false) {
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const s = (y * src.w + (flip ? src.w - 1 - x : x)) * 4;
      if (src.px[s + 3] === 0) continue;
      dst.px.set(src.px.subarray(s, s + 4), ((dy + y) * dst.w + dx + x) * 4);
    }
  }
}
/** Seeded, so the art is the same on every run. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** Outlines and what is seen against the light: the same in every theme. */
const INK: Rgb = [11, 13, 18];

const M = (m: Material, shade: number) => materialKey(m, shade);
const B = (p: BodyPart, shade: number) => bodyKey(p, shade);

// ------------------------------------------------- Isometric projection

/** Tile space (x, y) and height z in pixels, to image pixels. */
const iso =
  (ox: number, oy: number, tw = TW) =>
  (x: number, y: number, z = 0): Pt => [ox + (x - y) * (tw / 2), oy + (x + y) * (tw / 4) - z];

interface Faces {
  top: Material;
  left?: Material;
  right?: Material;
  /** Light the top's front edges with shade 3: neon in Cyber, a lip in Retro. */
  edge?: boolean;
}
/** A box from (x, y, z) to (x + w, y + d, z + h); only the faces in view. */
function box(img: Img, P: ReturnType<typeof iso>, x: number, y: number, z: number, w: number, d: number, h: number, f: Faces) {
  const left = f.left ?? f.top;
  const right = f.right ?? f.top;
  poly(img, [P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)], M(left, 1));
  poly(img, [P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)], M(right, 0));
  poly(img, [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)], M(f.top, 2));
  if (f.edge) {
    line(img, P(x, y + d, z + h), P(x + w, y + d, z + h), M(f.top, 3));
    line(img, P(x + w, y, z + h), P(x + w, y + d, z + h), M(f.top, 3));
  }
}

// ---------------------------------------------------------------- Floor

function floorTiles() {
  const names = ['floor', 'floorAlt', 'rug', 'rugEdge'] as const;
  const img = image(TW * names.length, TH);
  names.forEach((name, i) => {
    const tile = image(TW, TH);
    const P = iso(TW / 2, 0);
    const mat: Material = name === 'floor' ? 'floor' : name === 'floorAlt' ? 'floorAlt' : 'rug';
    poly(tile, [P(0, 0), P(1, 0), P(1, 1), P(0, 1)], M(mat, 2));
    // Seams along the back edges, so tiles read as a grid; carpet tiles
    // show theirs in the rug's accent
    const seam = mat === 'rug' ? M('rug', 3) : M(mat, 1);
    line(tile, P(0, 0), P(1, 0), seam);
    line(tile, P(0, 0), P(0, 1), seam);
    if (name === 'rugEdge') {
      // The rug's front edges close the grid
      line(tile, P(0, 1), P(1, 1), seam);
      line(tile, P(1, 0), P(1, 1), seam);
    }
    const r = random(7 + i);
    for (let k = 0; k < 6; k++) {
      const [sx, sy] = P(0.15 + r() * 0.7, 0.15 + r() * 0.7);
      set(tile, sx, sy, M(mat, name === 'floor' ? 3 : 0));
    }
    blit(img, tile, i * TW, 0);
  });
  save('tiles/floor.png', png(img));
  return names.length;
}

// ---------------------------------------------------------------- Walls

const WALL = 92;
const WALL_TILE_H = 128;

function wallFace(img: Img, P: ReturnType<typeof iso>, side: 'right' | 'left', windowed: boolean, seed: number) {
  // The back-right wall stands on the cell's top-right edge (y = 0), the
  // back-left one on its top-left edge (x = 0)
  const at = (t: number, z: number) => (side === 'right' ? P(t, 0, z) : P(0, t, z));
  poly(img, [at(0, 0), at(1, 0), at(1, WALL), at(0, WALL)], M('wall', side === 'right' ? 1 : 2));
  // The top edge, lit; a cap with depth would be cut off at the tile's edge
  poly(img, [at(0, WALL - 3), at(1, WALL - 3), at(1, WALL), at(0, WALL)], M('wall', 3));
  // Trim along the floor: a neon line in Cyber, a wood rail in Retro
  poly(img, [at(0, 0), at(1, 0), at(1, 5), at(0, 5)], M('trim', 1));
  line(img, at(0, 3), at(1, 3), M('trim', 2));
  line(img, at(0, WALL - 1), at(1, WALL - 1), M('trim', 2));
  if (!windowed) return;
  const [t0, t1, z0, z1] = [0.14, 0.86, 30, 78];
  poly(img, [at(t0, z0), at(t1, z0), at(t1, z1), at(t0, z1)], M('metal', 1));
  poly(img, [at(t0 + 0.04, z0 + 2), at(t1 - 0.04, z0 + 2), at(t1 - 0.04, z1 - 2), at(t0 + 0.04, z1 - 2)], M('glass', 2));
  // The city outside: a skyline, lit windows at night
  const r = random(seed);
  for (let t = t0 + 0.06; t < t1 - 0.06; t += 0.08) {
    const top = z0 + 6 + r() * 22;
    poly(img, [at(t, z0 + 2), at(t + 0.07, z0 + 2), at(t + 0.07, top), at(t, top)], M('glass', 0));
    for (let k = 0; k < 3; k++) {
      if (r() < 0.55) {
        const [x, y] = at(t + 0.02 + r() * 0.04, z0 + 4 + r() * (top - z0 - 6));
        set(img, x, y, M('city', Math.floor(r() * 4)));
      }
    }
  }
  // Mullion
  line(img, at(0.5, z0), at(0.5, z1), M('metal', 2));
}

/** The edge of the roof: a railing, and the city behind it; the sky is what is behind the map. */
function railing(img: Img, P: ReturnType<typeof iso>, side: 'right' | 'left', seed: number) {
  const at = (t: number, z: number) => (side === 'right' ? P(t, 0, z) : P(0, t, z));
  const r = random(seed);
  // Those far away first
  for (const [shade, low, high] of [[3, 34, 40], [2, 16, 26]] as const) {
    for (let k = 0; k < 4; k++) {
      const [t, top] = [k / 4, low + r() * high];
      poly(img, [at(t, 0), at(t + 0.25, 0), at(t + 0.25, top), at(t, top)], M('glass', shade));
      for (let n = 0; n < 5; n++) {
        if (r() < 0.6) {
          const [x, y] = at(t + 0.04 + r() * 0.17, 8 + r() * (top - 12));
          set(img, x, y, M('city', Math.floor(r() * 4)));
        }
      }
    }
  }
  poly(img, [at(0, 0), at(1, 0), at(1, 5), at(0, 5)], M('trim', 1));
  line(img, at(0, 3), at(1, 3), M('trim', 2));
  for (const t of [0.02, 0.5]) for (const d of [0, 0.03]) line(img, at(t + d, 5), at(t + d, 25), M('metal', 2));
  for (const z of [12, 18]) line(img, at(0, z), at(1, z), M('metal', 1));
  for (const z of [24, 25, 26]) line(img, at(0, z), at(1, z), M('metal', 3));
}

function wallTiles() {
  const kinds: Array<{ right?: boolean; left?: boolean; win?: boolean; open?: boolean }> = [
    { right: true },
    { right: true, win: true },
    { left: true },
    { left: true, win: true },
    { right: true, left: true },
    // Outside
    { right: true, open: true },
    { right: true, open: true },
    { left: true, open: true },
    { left: true, open: true },
    { right: true, left: true, open: true },
  ];
  const img = image(TW * kinds.length, WALL_TILE_H);
  kinds.forEach((k, i) => {
    const tile = image(TW, WALL_TILE_H);
    const P = iso(TW / 2, WALL_TILE_H - TH);
    if (k.left) k.open ? railing(tile, P, 'left', 31 + i) : wallFace(tile, P, 'left', k.win === true, 31 + i);
    if (k.right) k.open ? railing(tile, P, 'right', 17 + i) : wallFace(tile, P, 'right', k.win === true, 17 + i);
    blit(img, tile, i * TW, 0);
  });
  save('tiles/walls.png', png(img));
  return kinds.length;
}

// ----------------------------------------------------------- Furniture

interface Piece {
  name: string;
  /** Tiles it stands on, from its top corner; for depth sorting. */
  footprint: { w: number; d: number };
  draw: (img: Img, P: ReturnType<typeof iso>) => void;
}

/** A chair's top corner, from the place of its screen on the desk. */
const SEAT = { x: 0.25, y: 1.1 };
/** A screen on a desk, from its lower left corner. */
const screen = (P: ReturnType<typeof iso>, x: number, y: number): Pt[] => [
  P(x, y, 26),
  P(x + 0.52, y, 26),
  P(x + 0.52, y, 40),
  P(x, y, 40),
];

const FURNITURE: Piece[] = [
  {
    name: 'desk',
    footprint: { w: 2, d: 0.9 },
    // Two tiles along x; the screens face +y, where their workers sit. They
    // are dark: `screen` goes over one that is on
    draw: (img, P) => {
      for (const [lx, ly] of [[0.08, 0.1], [1.84, 0.1], [0.08, 0.78], [1.84, 0.78]] as const) {
        box(img, P, lx, ly, 0, 0.08, 0.08, 15, { top: 'metal' });
      }
      box(img, P, 0.05, 0.05, 0, 1.9, 0.06, 13, { top: 'wood' });
      box(img, P, 0, 0, 15, 2, 0.9, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
      for (const sx of [0.25, 1.15]) {
        box(img, P, sx + 0.25, 0.12, 18, 0.1, 0.08, 6, { top: 'metal' });
        box(img, P, sx, 0.08, 24, 0.6, 0.08, 18, { top: 'metal' });
        poly(img, screen(P, sx + 0.04, 0.16), M('screen', 0));
      }
      box(img, P, 0.7, 0.45, 18, 0.5, 0.18, 1, { top: 'metal' });
    },
  },
  {
    name: 'screen',
    footprint: { w: 0.5, d: 0 },
    // Placed at the chair before it: its desk stands SEAT away
    draw: (img, P) => {
      const [x, y] = [0.04, 0.16 - SEAT.y];
      poly(img, screen(P, x, y), M('screen', 1));
      const s = (u: number, z: number) => P(x + u * 0.52, y, 26 + z);
      for (let row = 0; row < 4; row++) {
        line(img, s(0.12, 11 - row * 3), s(0.12 + 0.2 + ((row * 37) % 50) / 100, 11 - row * 3), M('screen', 3));
      }
    },
  },
  {
    name: 'chair',
    footprint: { w: 0.5, d: 0.5 },
    // Its back is apart, to go before or behind whoever sits on it
    draw: (img, P) => {
      box(img, P, 0.22, 0.22, 0, 0.06, 0.06, 7, { top: 'metal' });
      box(img, P, 0, 0, 7, 0.5, 0.5, 3, { top: 'metal', edge: true });
    },
  },
  { name: 'chair-back', footprint: { w: 0.5, d: 0.5 }, draw: (img, P) => box(img, P, 0, 0.42, 10, 0.5, 0.08, 14, { top: 'metal' }) },
  { name: 'chair-turned', footprint: { w: 0.5, d: 0.5 }, draw: (img, P) => box(img, P, 0, 0, 10, 0.5, 0.08, 14, { top: 'metal' }) },
  {
    name: 'plant',
    footprint: { w: 0.7, d: 0.7 },
    draw: (img, P) => {
      box(img, P, 0.1, 0.1, 0, 0.5, 0.5, 12, { top: 'pot', edge: true });
      const r = random(5);
      const [cx, cy] = P(0.35, 0.35, 30);
      for (let k = 0; k < 900; k++) {
        const a = r() * Math.PI * 2;
        const d = Math.sqrt(r());
        const x = cx + Math.cos(a) * d * 14;
        const y = cy + Math.sin(a) * d * 16;
        const shade = y < cy - 6 ? 3 : y < cy + 2 ? 2 : y < cy + 9 ? 1 : 0;
        set(img, x, y, M('leaf', Math.max(0, Math.min(3, shade + (r() < 0.2 ? -1 : 0)))));
      }
    },
  },
  // On the roof
  {
    name: 'garden-bench-sw',
    footprint: { w: 2, d: 0.8 },
    draw: (img, P) => {
      for (const [x, y] of [[0.1, 0.1], [1.8, 0.1], [0.1, 0.65], [1.8, 0.65]] as const) box(img, P, x, y, 0, 0.1, 0.1, 8, { top: 'metal' });
      for (const z of [13, 19]) box(img, P, 0, 0, z, 2, 0.08, 4, { top: 'wood', edge: true });
      for (const y of [0.12, 0.35, 0.58]) box(img, P, 0, y, 8, 2, 0.19, 2, { top: 'wood', edge: true });
    },
  },
  {
    name: 'garden-bench-se',
    footprint: { w: 0.8, d: 2 },
    draw: (img, P) => {
      for (const [x, y] of [[0.1, 0.1], [0.1, 1.8], [0.65, 0.1], [0.65, 1.8]] as const) box(img, P, x, y, 0, 0.1, 0.1, 8, { top: 'metal' });
      for (const z of [13, 19]) box(img, P, 0, 0, z, 0.08, 2, 4, { top: 'wood', edge: true });
      for (const x of [0.12, 0.35, 0.58]) box(img, P, x, 0, 8, 0.19, 2, 2, { top: 'wood', edge: true });
    },
  },
  {
    name: 'planter',
    footprint: { w: 2.4, d: 0.6 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 2.4, 0.6, 11, { top: 'pot', edge: true });
      for (const [k, size] of [7, 9, 8, 7].entries()) bush(img, P(0.35 + k * 0.57, 0.3, 17), size);
      const r = random(12);
      for (let k = 0; k < 9; k++) {
        const [x, y] = P(0.2 + r() * 2, 0.3, 16 + r() * 8);
        rect(img, x, y, 2, 2, M('note', k % 4));
      }
    },
  },
  {
    name: 'parasol',
    footprint: { w: 1.2, d: 1.2 },
    draw: (img, P) => {
      box(img, P, 0.4, 0.4, 0, 0.4, 0.4, 2, { top: 'metal' });
      box(img, P, 0.55, 0.55, 2, 0.1, 0.1, 58, { top: 'metal' });
      box(img, P, 0.1, 0.1, 17, 1, 1, 2, { top: 'deskTop', edge: true });
      for (const [x, y] of [[0.25, 0.75], [0.8, 0.3]] as const) box(img, P, x, y, 19, 0.13, 0.13, 4, { top: 'paper' });
      // Its cloth hangs down from the pole, in eight parts
      const top = P(0.6, 0.6, 76);
      const rim = Array.from({ length: 8 }, (_, k) => {
        const a = ((k + 0.5) / 8) * Math.PI * 2;
        return P(0.6 + Math.cos(a) * 1.05, 0.6 + Math.sin(a) * 1.05, 58);
      });
      // The far ones first
      for (const k of [4, 5, 3, 6, 2, 7, 1, 0]) poly(img, [top, rim[k]!, rim[(k + 1) % 8]!], k % 2 === 0 ? M('alert', 2) : M('trim', 3));
    },
  },
  {
    name: 'telescope',
    footprint: { w: 0.6, d: 0.6 },
    draw: (img, P) => {
      for (const [x, y] of [[0.05, 0.5], [0.55, 0.5], [0.3, 0]] as const) for (const d of [0, 0.05]) line(img, P(x + d, y, 0), P(0.3 + d, 0.3, 26), M('metal', 1));
      const [a, b] = [P(0.3, 0.75, 25), P(0.3, -0.35, 41)];
      for (let up = 0; up < 5; up++) line(img, [a[0], a[1] - up], [b[0], b[1] - up], M('metal', up < 2 ? 1 : 3));
      rect(img, b[0] - 1, b[1] - 6, 3, 8, M('trim', 2));
    },
  },
  {
    name: 'lantern',
    footprint: { w: 0.3, d: 0.3 },
    draw: (img, P) => {
      box(img, P, 0.05, 0.05, 0, 0.2, 0.2, 3, { top: 'metal' });
      box(img, P, 0.12, 0.12, 3, 0.06, 0.06, 47, { top: 'metal' });
      const [x, y] = P(0.15, 0.15, 50);
      rect(img, x - 4, y - 9, 9, 10, M('metal', 0));
      rect(img, x - 3, y - 8, 7, 8, M('lamp', 1));
      rect(img, x - 3, y - 11, 7, 2, M('metal', 1));
    },
  },
  {
    name: 'postbox',
    footprint: { w: 0.7, d: 0.7 },
    draw: (img, P) => {
      box(img, P, 0.1, 0.1, 0, 0.6, 0.6, 30, { top: 'post', edge: true });
      const s = (u: number, z: number) => P(0.18 + u * 0.44, 0.7, z);
      poly(img, [s(0, 22), s(1, 22), s(1, 25), s(0, 25)], M('post', 0));
      poly(img, [s(0.1, 8), s(0.9, 8), s(0.9, 16), s(0.1, 16)], M('post', 3));
    },
  },
  {
    name: 'whiteboard',
    footprint: { w: 3, d: 0.1 },
    // On the back-right wall, three tiles wide
    draw: (img, P) => {
      const w = (t: number, z: number) => P(t, 0.02, z);
      poly(img, [w(0, 28), w(3, 28), w(3, 82), w(0, 82)], M('paper', 3));
      poly(img, [w(0.06, 30), w(2.94, 30), w(2.94, 80), w(0.06, 80)], M('paper', 1));
      // To do, under way, done: the notes are the project's tasks
      for (const t of [1, 2]) line(img, w(t, 34), w(t, 76), M('paper', 3));
    },
  },
  ...[0, 1, 2].map(
    (column): Piece => ({
      name: `note-${column}`,
      footprint: { w: 0.22, d: 0 },
      draw: (img, P) => {
        poly(img, [P(0, 0, -8), P(0.22, 0, -8), P(0.22, 0, 0), P(0, 0, 0)], M('note', column));
      },
    })
  ),
  {
    name: 'pallet',
    footprint: { w: 1, d: 1 },
    draw: (img, P) => box(img, P, 0, 0, 0, 1, 1, 2, { top: 'wood', edge: true }),
  },
  { name: 'box', footprint: { w: 0.42, d: 0.42 }, draw: (img, P) => box(img, P, 0, 0, 0, 0.42, 0.42, 10, { top: 'deskTop', edge: true }) },
  {
    name: 'table',
    footprint: { w: 2, d: 2 },
    // Two by two, for meetings
    draw: (img, P) => {
      box(img, P, 0.9, 0.9, 0, 0.2, 0.2, 14, { top: 'metal' });
      box(img, P, 0.1, 0.1, 14, 1.8, 1.8, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
    },
  },
  // In the back-right wall, a tile and a bit wide
  ...[false, true].map(
    (open): Piece => ({
      name: open ? 'elevator-open' : 'elevator',
      footprint: { w: 1.4, d: 0.1 },
      draw: (img, P) => {
        const w = (t: number, z: number) => P(t, 0.02, z);
        const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
        panel(0, 1.4, 0, 76, M('metal', 1));
        panel(0.12, 1.28, 0, 70, open ? M('metal', 0) : M('metal', 2));
        if (open) {
          // Light from inside, and the doors at either side
          panel(0.3, 1.1, 4, 66, M('lamp', 1));
          panel(0.12, 0.26, 0, 70, M('metal', 3));
          panel(1.14, 1.28, 0, 70, M('metal', 3));
        } else line(img, w(0.7, 0), w(0.7, 70), M('metal', 0));
        panel(0.55, 0.85, 71, 75, M('lamp', open ? 0 : 3));
      },
    })
  ),
  {
    // Seen from its front: whoever sits on it looks down-left
    name: 'sofa-sw',
    footprint: { w: 2, d: 0.9 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 2, 0.28, 24, { top: 'pot', edge: true });
      box(img, P, 0, 0.28, 0, 0.18, 0.62, 16, { top: 'pot', edge: true });
      box(img, P, 0.18, 0.28, 0, 1.64, 0.62, 10, { top: 'pot', edge: true });
      box(img, P, 1.82, 0.28, 0, 0.18, 0.62, 16, { top: 'pot', edge: true });
    },
  },
  {
    // And here down-right
    name: 'sofa-se',
    footprint: { w: 0.9, d: 2 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 0.28, 2, 24, { top: 'pot', edge: true });
      box(img, P, 0.28, 0, 0, 0.62, 0.18, 16, { top: 'pot', edge: true });
      box(img, P, 0.28, 0.18, 0, 0.62, 1.64, 10, { top: 'pot', edge: true });
      box(img, P, 0.28, 1.82, 0, 0.62, 0.18, 16, { top: 'pot', edge: true });
    },
  },
  {
    name: 'low-table',
    footprint: { w: 1.2, d: 0.8 },
    draw: (img, P) => {
      box(img, P, 0.1, 0.1, 0, 1, 0.6, 6, { top: 'metal' });
      box(img, P, 0, 0, 6, 1.2, 0.8, 2, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
      box(img, P, 0.3, 0.3, 8, 0.12, 0.12, 4, { top: 'paper' });
      box(img, P, 0.75, 0.4, 8, 0.12, 0.12, 4, { top: 'paper' });
    },
  },
  {
    name: 'coffee',
    footprint: { w: 2, d: 0.6 },
    // A counter with the machine and some mugs on it
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 2, 0.6, 18, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
      box(img, P, 0.3, 0.1, 18, 0.6, 0.4, 18, { top: 'metal', edge: true });
      const s = (u: number, z: number) => P(0.3 + u * 0.6, 0.5, z);
      poly(img, [s(0.2, 20), s(0.8, 20), s(0.8, 28), s(0.2, 28)], M('metal', 0));
      poly(img, [s(0.15, 30), s(0.35, 30), s(0.35, 33), s(0.15, 33)], M('lamp', 0));
      for (const x of [1.15, 1.4, 1.65]) box(img, P, x, 0.25, 18, 0.12, 0.12, 4, { top: 'paper' });
    },
  },
  {
    name: 'arcade',
    footprint: { w: 0.8, d: 0.7 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 0.8, 0.7, 24, { top: 'post', edge: true });
      box(img, P, 0, 0, 24, 0.8, 0.4, 30, { top: 'post', edge: true });
      const s = (u: number, z: number) => P(u * 0.8, 0.4, z);
      poly(img, [s(0.1, 29), s(0.9, 29), s(0.9, 45), s(0.1, 45)], M('screen', 0));
      for (const [u, z] of [[0.2, 41], [0.45, 41], [0.7, 41], [0.32, 37], [0.58, 37], [0.45, 31]] as const) {
        poly(img, [s(u, z), s(u + 0.12, z), s(u + 0.12, z + 2), s(u, z + 2)], M('screen', 3));
      }
      poly(img, [s(0.1, 48), s(0.9, 48), s(0.9, 52), s(0.1, 52)], M('lamp', 1));
    },
  },
  {
    // In the back-left wall: double doors to the street
    name: 'entrance',
    footprint: { w: 0.1, d: 2 },
    draw: (img, P) => {
      const w = (t: number, z: number) => P(0.02, t, z);
      const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
      panel(0, 2, 0, 74, M('metal', 1));
      for (const [a, b] of [[0.12, 0.96], [1.04, 1.88]] as const) {
        panel(a, b, 2, 62, M('glass', 2));
        panel(a, b, 2, 10, M('metal', 2));
        line(img, w(a + 0.1, 30), w(a + 0.45, 58), M('glass', 3));
      }
      for (const t of [0.86, 1.14]) line(img, w(t, 26), w(t, 40), M('metal', 3));
      panel(0.3, 1.7, 65, 71, M('lamp', 1));
    },
  },
  {
    name: 'directory',
    footprint: { w: 2, d: 0.1 },
    // On the back-right wall: a line per floor
    draw: (img, P) => {
      const w = (t: number, z: number) => P(t, 0.02, z);
      const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
      panel(0, 2, 24, 84, M('metal', 2));
      panel(0.07, 1.93, 27, 81, M('screen', 0));
      panel(0.2, 1.2, 73, 77, M('screen', 3));
      for (let row = 0; row < 6; row++) {
        const z = 65 - row * 6.5;
        panel(0.2, 0.34, z, z + 3, M('screen', 2));
        panel(0.46, 1 + ((row * 37) % 50) / 100, z, z + 2, M('screen', 2));
        panel(1.66, 1.78, z, z + 3, M('lamp', row % 3 === 1 ? 1 : 0));
      }
    },
  },
  {
    name: 'plaque',
    footprint: { w: 0.46, d: 0 },
    // One per completed project, hung on the back-right wall by its top left corner
    draw: (img, P) => {
      const w = (t: number, z: number) => P(t, 0.02, z);
      poly(img, [w(0, -18), w(0.46, -18), w(0.46, 0), w(0, 0)], M('wood', 1));
      poly(img, [w(0.06, -15), w(0.4, -15), w(0.4, -3), w(0.06, -3)], M('lamp', 1));
      line(img, w(0.12, -7), w(0.34, -7), M('wood', 0));
      line(img, w(0.15, -11), w(0.31, -11), M('wood', 0));
    },
  },
  // How much of its budget a project used: more lamps are lit, and past the
  // limit there is a mark on it. Hung as the plaque is
  ...([['meter', 0, 'metal', 1], ['meter-ok-0', 1, 'lamp', 0], ['meter-ok-1', 2, 'lamp', 0], ['meter-ok-2', 3, 'lamp', 0], ['meter-ok-3', 4, 'lamp', 0], ['meter-near', 5, 'lamp', 1], ['meter-full', 6, 'alert', 2]] as const).map(
    ([name, lit, material, shade]): Piece => ({
      name,
      footprint: { w: 1, d: 0 },
      draw: (img, P) => {
        const panel = (t0: number, t1: number, z0: number, z1: number, c: Rgb) => {
          const w = (t: number, z: number) => P(t, 0.02, z);
          poly(img, [w(t0, z0), w(t1, z0), w(t1, z1), w(t0, z1)], c);
        };
        panel(0, 1, -26, 0, M('metal', 2));
        panel(0.06, 0.94, -23, -3, INK);
        for (let k = 0; k < 6; k++) {
          const t = 0.13 + k * 0.126;
          panel(t, t + 0.09, -20, -13 + k, k < lit ? M(material, shade) : M('metal', 0));
        }
        if (lit === 6) panel(0.12, 0.88, -7, -5, M('alert', 3));
      },
    })
  ),
  // On the wall by a project's elevator: a play sign while it goes on, two bars
  // while it is paused and a square once it has ended, over how much of its
  // budget is gone
  ...(['go', 'paused', 'off'] as const).flatMap(state =>
    ([['none', 0, 'metal', 0], ['ok', 0.4, 'lamp', 0], ['near', 0.8, 'lamp', 1], ['full', 1, 'alert', 2]] as const).map(
      ([level, share, material, shade]): Piece => ({
        name: `sign-${state}-${level}`,
        footprint: { w: 1.1, d: 0.1 },
        draw: (img, P) => {
          const w = (t: number, z: number) => P(t, 0.02, z);
          const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
          panel(0, 1.1, 40, 80, M('metal', 2));
          panel(0.06, 1.04, 43, 77, INK);
          if (state === 'go') poly(img, [w(0.38, 55), w(0.38, 74), w(0.8, 64.5)], M('lamp', 0));
          else if (state === 'paused') for (const t of [0.34, 0.62]) panel(t, t + 0.15, 55, 74, M('lamp', 1));
          else panel(0.38, 0.72, 57, 72, M('metal', 1));
          panel(0.14, 0.96, 46, 51, M('metal', 0));
          if (share > 0) panel(0.14, 0.14 + 0.82 * share, 46, 51, M(material, shade));
        },
      })
    )
  ),
  {
    // A desk with the open ledger, and an adding machine with its paper
    name: 'ledger',
    footprint: { w: 2, d: 0.9 },
    draw: (img, P) => {
      for (const [lx, ly] of [[0.08, 0.1], [1.84, 0.1], [0.08, 0.78], [1.84, 0.78]] as const) box(img, P, lx, ly, 0, 0.08, 0.08, 15, { top: 'metal' });
      box(img, P, 0.05, 0.05, 0, 1.9, 0.06, 13, { top: 'wood' });
      box(img, P, 0, 0, 15, 2, 0.9, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
      box(img, P, 0.12, 0.14, 18, 1.02, 0.64, 2, { top: 'wood' });
      const page = (x: number, y: number) => P(x, y, 21);
      for (const x of [0.16, 0.65]) {
        poly(img, [page(x, 0.18), page(x + 0.45, 0.18), page(x + 0.45, 0.74), page(x, 0.74)], M('note', 1));
        for (const y of [0.28, 0.38, 0.48, 0.58]) line(img, page(x + 0.07, y), page(x + 0.38, y), INK);
      }
      line(img, page(0.63, 0.18), page(0.63, 0.74), INK);
      box(img, P, 1.35, 0.3, 18, 0.45, 0.45, 6, { top: 'metal', edge: true });
      for (let k = 0; k < 9; k++) {
        const [x, y] = P(1.44 + (k % 3) * 0.12, 0.42 + Math.floor(k / 3) * 0.12, 24);
        rect(img, x - 1, y - 1, 2, 2, k === 8 ? M('alert', 2) : M('note', 1));
      }
      const roll = (x: number, z: number) => P(x, 0.32, z);
      poly(img, [roll(1.42, 24), roll(1.7, 24), roll(1.7, 36), roll(1.42, 36)], M('note', 1));
      for (const z of [27, 30, 33]) line(img, roll(1.47, z), roll(1.62, z), INK);
    },
  },
  {
    // Against the back-right wall; a drawer goes over each of its four slots
    name: 'cabinet',
    footprint: { w: 1.05, d: 0.5 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 1.05, 0.5, 73, { top: 'metal', edge: true });
      for (let k = 0; k < 4; k++) {
        const [z0, z1] = [4 + k * 17, 18 + k * 17];
        poly(img, [P(0.05, 0.5, z0), P(1, 0.5, z0), P(1, 0.5, z1), P(0.05, 0.5, z1)], M('metal', 0));
      }
    },
  },
  // One per position, placed by its top left corner; ajar, with folders in
  // it, while someone holds the position
  ...[false, true].map(
    (held): Piece => ({
      name: held ? 'drawer-held' : 'drawer',
      footprint: { w: 1.05, d: 0 },
      draw: (img, P) => {
        const out = held ? 0.24 : 0;
        const f = (t: number, z: number) => P(t, out, z);
        if (held) {
          box(img, P, 0.05, 0, -15, 0.95, out, 13, { top: 'metal' });
          poly(img, [P(0.1, 0, -2), P(0.95, 0, -2), P(0.95, out, -2), P(0.1, out, -2)], INK);
          for (const [k, y] of [0.05, 0.13].entries()) poly(img, [P(0.15 + k * 0.2, y, -3), P(0.65 + k * 0.2, y, -3), P(0.65 + k * 0.2, y, 2), P(0.15 + k * 0.2, y, 2)], M('note', k));
        }
        poly(img, [f(0.05, -15), f(1, -15), f(1, -1), f(0.05, -1)], M('metal', 2));
        line(img, f(0.05, -1), f(1, -1), M('metal', 3));
        poly(img, [f(0.33, -7), f(0.72, -7), f(0.72, -3), f(0.33, -3)], M(held ? 'note' : 'paper', 1));
        poly(img, [f(0.4, -12), f(0.65, -12), f(0.65, -10), f(0.4, -10)], INK);
      },
    })
  ),
  {
    // Three shelves on the back-right wall, for the boxes of the archive
    name: 'shelves',
    footprint: { w: 1.05, d: 0.5 },
    draw: (img, P) => {
      for (const x of [0.06, 0.95]) box(img, P, x, 0, 0, 0.06, 0.04, 74, { top: 'metal' });
      for (const z of [3, 27, 51]) box(img, P, 0, 0, z, 1.05, 0.5, 2, { top: 'wood', edge: true });
    },
  },
  {
    // An archived project's; placed as the shelves are, at the height of one
    name: 'crate',
    footprint: { w: 1.05, d: 0.5 },
    draw: (img, P) => {
      box(img, P, 0.16, 0.06, 0, 0.72, 0.38, 9, { top: 'deskTop' });
      box(img, P, 0.14, 0.04, 9, 0.76, 0.42, 3, { top: 'deskTop', edge: true });
      const f = (t: number, z: number) => P(t, 0.44, z);
      poly(img, [f(0.34, 2), f(0.7, 2), f(0.7, 7), f(0.34, 7)], M('paper', 3));
      line(img, f(0.4, 4), f(0.62, 4), INK);
    },
  },
  // A playbook each, and a binder per project with notes; placed on the shelves
  ...(['screen', 'alert', 'leaf', 'paper'] as const).map(
    (cover, i): Piece => ({
      name: cover === 'paper' ? 'binder' : `book-${i}`,
      footprint: { w: 0.35, d: 0.5 },
      draw: (img, P) => {
        const high = cover === 'paper' ? 18 : 17 - i;
        box(img, P, 0.04, 0.06, 0, 0.28, 0.36, high, { top: 'paper', left: cover, right: cover });
        const f = (t: number, z: number) => P(t, 0.42, z);
        if (cover === 'paper') {
          // A label, and the ring to pull it out by
          poly(img, [f(0.09, 9), f(0.27, 9), f(0.27, 15), f(0.09, 15)], M('screen', 1));
          const [x, y] = f(0.18, 4);
          rect(img, x - 1, y - 1, 3, 3, INK);
        } else for (const z of [4, high - 4]) line(img, f(0.05, z), f(0.31, z), M(cover, 3));
      },
    })
  ),
  // The lessons, against the back-left wall: a low case of books, and a tray
  // on it with paper while a draft waits
  ...[false, true].map(
    (waits): Piece => ({
      name: waits ? 'lessons-new' : 'lessons',
      footprint: { w: 0.6, d: 2.6 },
      draw: (img, P) => {
        box(img, P, 0, 0, 0, 0.6, 2.6, 36, { top: 'wood', edge: true });
        const f = (t: number, z: number) => P(0.6, t, z);
        for (const [row, z] of [3, 19].entries()) {
          poly(img, [f(0.1, z), f(2.5, z), f(2.5, z + 14), f(0.1, z + 14)], INK);
          for (let k = 0; k < 11; k++) {
            // A gap here and there
            if ((k + row * 4) % 9 === 6) continue;
            const t = 0.14 + k * 0.21;
            const h = 9 + ((k * 7 + row * 3) % 4);
            poly(img, [f(t, z + 1), f(t + 0.17, z + 1), f(t + 0.17, z + h), f(t, z + h)], M((['lamp', 'leaf', 'note', 'paper'] as const)[(k * 3 + row) % 4]!, 1));
          }
        }
        box(img, P, 0.1, 0.8, 36, 0.4, 1, 4, { top: 'metal', edge: true });
        const s = (x: number, y: number, z: number) => P(x, y, z);
        poly(img, [s(0.14, 0.86, 40), s(0.46, 0.86, 40), s(0.46, 1.74, 40), s(0.14, 1.74, 40)], INK);
        if (!waits) return;
        box(img, P, 0.15, 0.9, 40, 0.3, 0.78, 5, { top: 'paper' });
        for (const x of [0.22, 0.3, 0.38]) line(img, s(x, 1, 45), s(x, 1.55, 45), INK);
      },
    })
  ),
  {
    // For the audit log, against the back-left wall
    name: 'files',
    footprint: { w: 0.55, d: 0.95 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 0.55, 0.95, 62, { top: 'metal', edge: true });
      const f = (t: number, z: number) => P(0.55, t, z);
      for (let k = 0; k < 4; k++) {
        const z = 3 + k * 15;
        poly(img, [f(0.07, z), f(0.88, z), f(0.88, z + 13), f(0.07, z + 13)], M('metal', 2));
        line(img, f(0.07, z + 13), f(0.88, z + 13), M('metal', 3));
        poly(img, [f(0.3, z + 7), f(0.65, z + 7), f(0.65, z + 11), f(0.3, z + 11)], M('paper', 2));
        poly(img, [f(0.37, z + 3), f(0.58, z + 3), f(0.58, z + 5), f(0.37, z + 5)], INK);
      }
    },
  },
  {
    // Where a rack stands or can stand, against the back-right wall
    name: 'plinth',
    footprint: { w: 1.05, d: 0.75 },
    draw: (img, P) => box(img, P, 0, 0, 0, 1.05, 0.75, 3, { top: 'pot', edge: true }),
  },
  // One per backend: its lights are on while it works; one that isn't used
  // is dark, with a red panel that says so
  ...(['rack', 'rack-busy', 'rack-down'] as const).map(
    (name): Piece => ({
      name,
      footprint: { w: 1.05, d: 0.75 },
      draw: (img, P) => {
        box(img, P, 0.05, 0.05, 0, 0.95, 0.6, 72, { top: 'metal', edge: true });
        const f = (t: number, z: number) => P(t, 0.65, z);
        const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [f(a, z0), f(b, z0), f(b, z1), f(a, z1)], c);
        panel(0.11, 0.94, 3, 69, INK);
        for (let k = 0; k < 6; k++) {
          const z = 5 + k * 10.5;
          panel(0.15, 0.9, z, z + 8, M('metal', name === 'rack-down' ? 0 : 1));
          line(img, f(0.15, z + 8), f(0.9, z + 8), M('metal', name === 'rack-down' ? 1 : 3));
          if (name === 'rack-down') continue;
          // Its drives, and the lights beside them
          for (const t of [0.2, 0.28, 0.36, 0.44]) line(img, f(t, z + 2), f(t, z + 6), INK);
          const lit = name === 'rack-busy' ? 3 : 1;
          for (let i = 0; i < 3; i++) {
            const [x, y] = f(0.58 + i * 0.11, z + 5);
            rect(img, x, y, 2, 2, i < lit ? M('lamp', name === 'rack-busy' ? 0 : 3) : M('metal', 0));
          }
        }
        if (name !== 'rack-down') return;
        panel(0.24, 0.81, 28, 56, M('alert', 2));
        panel(0.48, 0.57, 38, 52, INK);
        panel(0.48, 0.57, 32, 35, INK);
      },
    })
  ),
  {
    // The office's own: a sloping desk of switches before two screens
    name: 'console',
    footprint: { w: 2.6, d: 1.1 },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 2.6, 0.35, 44, { top: 'metal', edge: true });
      const f = (t: number, z: number) => P(t, 0.35, z);
      for (const [k, t] of [0.12, 1.36].entries()) {
        poly(img, [f(t, 25), f(t + 1.12, 25), f(t + 1.12, 41), f(t, 41)], INK);
        poly(img, [f(t + 0.04, 26), f(t + 1.08, 26), f(t + 1.08, 40), f(t + 0.04, 40)], M('screen', 0));
        // A graph on one, bars on the other
        if (k === 0) [[0.1, 29], [0.35, 34], [0.55, 31], [0.8, 37], [1.02, 35]].forEach(([x, z], i, all) => i > 0 && line(img, f(t + all[i - 1]![0]!, all[i - 1]![1]!), f(t + x!, z!), M('screen', 3)));
        else for (const [i, z] of [31, 36, 33, 38, 30].entries()) poly(img, [f(t + 0.12 + i * 0.19, 27), f(t + 0.23 + i * 0.19, 27), f(t + 0.23 + i * 0.19, z), f(t + 0.12 + i * 0.19, z)], M('screen', 3));
      }
      box(img, P, 0, 0.35, 0, 2.6, 0.75, 14, { top: 'metal' });
      const b = (x: number, y: number) => P(x, y, 22 - (y - 0.35) * 10.6);
      poly(img, [P(2.6, 0.35, 14), P(2.6, 1.1, 14), b(2.6, 0.35)], M('metal', 0));
      poly(img, [b(0, 0.35), b(2.6, 0.35), b(2.6, 1.1), b(0, 1.1)], M('metal', 2));
      line(img, b(0, 1.1), b(2.6, 1.1), M('metal', 3));
      for (let i = 0; i < 9; i++) {
        for (let j = 0; j < 2; j++) {
          const [x, y] = b(0.25 + i * 0.26, 0.55 + j * 0.28);
          rect(img, x - 2, y - 1, 4, 2, (i * 2 + j) % 7 === 3 ? M('alert', 2) : (i + j) % 3 === 0 ? M('lamp', 1) : M('paper', 2));
        }
      }
    },
  },
  // For the tools, against the back-left wall; with a card when one needs setting up
  ...[false, true].map(
    (note): Piece => ({
      name: note ? 'bench-note' : 'bench',
      footprint: { w: 0.9, d: 2.4 },
      draw: (img, P) => {
        const w = (t: number, z: number) => P(0.03, t, z);
        poly(img, [w(0.1, 32), w(2.3, 32), w(2.3, 74), w(0.1, 74)], M('wood', 0));
        poly(img, [w(0.16, 34), w(2.24, 34), w(2.24, 72), w(0.16, 72)], M('wood', 2));
        const thick = (t0: number, z0: number, t1: number, z1: number, c: Rgb) => {
          for (const d of [0, 0.04, 0.08]) line(img, w(t0 + d, z0), w(t1 + d, z1), c);
        };
        // A hammer, a wrench, a screwdriver and a saw
        thick(0.45, 40, 0.45, 60, M('metal', 0));
        poly(img, [w(0.28, 59), w(0.72, 59), w(0.72, 66), w(0.28, 66)], M('metal', 1));
        thick(0.98, 40, 0.98, 62, M('metal', 3));
        for (const t of [0.88, 1.08]) thick(t, 61, t, 67, M('metal', 3));
        thick(1.4, 40, 1.4, 50, M('alert', 2));
        line(img, w(1.44, 50), w(1.44, 66), M('metal', 3));
        poly(img, [w(1.7, 42), w(1.84, 42), w(2.1, 66), w(1.7, 66)], M('metal', 3));
        for (const [x, y] of [[0.05, 0.05], [0.75, 0.05], [0.05, 2.25], [0.75, 2.25]] as const) box(img, P, x, y, 0, 0.1, 0.1, 15, { top: 'wood' });
        box(img, P, 0, 0, 15, 0.9, 2.4, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
        // A toolbox
        box(img, P, 0.25, 0.3, 18, 0.35, 0.7, 8, { top: 'alert', edge: true });
        if (!note) return;
        const c = (x: number, y: number) => P(x, y, 18);
        const card = (x: number, y: number, z: number) => P(x, y, 18 + z);
        poly(img, [c(0.3, 1.4), c(0.72, 1.4), c(0.72, 2.05), c(0.3, 2.05)], INK);
        poly(img, [card(0.5, 1.35, 0), card(0.5, 2.05, 0), card(0.5, 2.05, 15), card(0.5, 1.35, 15)], INK);
        poly(img, [card(0.5, 1.4, 1), card(0.5, 2, 1), card(0.5, 2, 14), card(0.5, 1.4, 14)], M('note', 1));
        for (const z of [4, 7, 10]) line(img, card(0.5, 1.5, z), card(0.5, 1.9, z), INK);
      },
    })
  ),
  // One per project, for the checks on its work: a screen that says how they
  // went, by a sign as well as a color
  ...(['none', 'passed', 'unsure', 'failed'] as const).map(
    (verdict): Piece => ({
      name: `test-${verdict}`,
      footprint: { w: 1.7, d: 0.9 },
      draw: (img, P) => {
        for (const [x, y] of [[0.05, 0.05], [1.55, 0.05], [0.05, 0.75], [1.55, 0.75]] as const) box(img, P, x, y, 0, 0.1, 0.1, 15, { top: 'metal' });
        box(img, P, 0, 0, 15, 1.7, 0.9, 3, { top: 'deskTop', left: 'metal', right: 'metal', edge: true });
        box(img, P, 0.1, 0.1, 18, 0.85, 0.3, 24, { top: 'metal', edge: true });
        const f = (t: number, z: number) => P(0.1 + t, 0.4, 18 + z);
        const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [f(a, z0), f(b, z0), f(b, z1), f(a, z1)], c);
        panel(0.06, 0.79, 3, 21, INK);
        const ground = { none: M('screen', 0), passed: M('leaf', 2), unsure: M('lamp', 1), failed: M('alert', 2) }[verdict];
        panel(0.1, 0.75, 4, 20, ground);
        const stroke = (t0: number, z0: number, t1: number, z1: number, c: Rgb) => {
          for (const up of [0, 1, 2]) line(img, f(t0, z0 + up), f(t1, z1 + up), c);
        };
        if (verdict === 'none') stroke(0.25, 11, 0.6, 11, M('screen', 1));
        if (verdict === 'passed') {
          stroke(0.22, 10, 0.36, 6, INK);
          stroke(0.36, 6, 0.63, 15, INK);
        }
        if (verdict === 'failed') {
          stroke(0.24, 6, 0.61, 15, INK);
          stroke(0.24, 15, 0.61, 6, INK);
        }
        if (verdict === 'unsure') {
          panel(0.38, 0.48, 10, 18, INK);
          panel(0.38, 0.48, 6, 8, INK);
        }
        // Flasks before the wall of the bench, on a mat
        poly(img, [P(1.05, 0.2, 18), P(1.62, 0.2, 18), P(1.62, 0.75, 18), P(1.05, 0.75, 18)], M('metal', 1));
        for (const [x, y, m] of [[1.2, 0.42, 'note'], [1.46, 0.5, 'leaf']] as const) {
          const [cx, cy] = P(x, y, 18);
          for (let k = 0; k < 9; k++) {
            const half = k < 5 ? 5 - k : 1;
            rect(img, cx - half, cy - k - 1, half * 2, 1, k < 4 ? M(m, 2) : M('glass', 3));
          }
        }
      },
    })
  ),
  {
    // How models compare, on the back-left wall
    name: 'scoreboard',
    footprint: { w: 0.1, d: 3 },
    draw: (img, P) => {
      const w = (t: number, z: number) => P(0.02, t, z);
      const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
      panel(0, 3, 28, 82, M('metal', 1));
      panel(0.08, 2.92, 31, 79, M('screen', 0));
      const colors = [M('screen', 3), M('lamp', 1), M('note', 1)];
      for (const [k, long] of [2.3, 1.7, 1.1].entries()) {
        const z = 66 - k * 14;
        // Read from the left, which is the far end of this wall
        let t = 2.75;
        for (const [i, part] of [0.45, 0.35, 0.2].entries()) {
          panel(t - long * part, t, z, z + 8, colors[i]!);
          t -= long * part;
        }
      }
    },
  },
  // The routines: a month with its days marked, and a note on it when one stopped
  ...(['calendar', 'calendar-on', 'calendar-stopped'] as const).map(
    (name): Piece => ({
      name,
      footprint: { w: 0.1, d: 1.7 },
      draw: (img, P) => {
        const w = (t: number, z: number) => P(0.02, t, z);
        const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
        panel(0, 1.7, 28, 80, M('paper', 1));
        panel(0.05, 1.65, 30, 68, M('paper', 3));
        panel(0, 1.7, 69, 80, M('alert', 1));
        for (const t of [0.4, 1.3]) panel(t - 0.05, t + 0.05, 77, 84, M('metal', 2));
        for (let k = 0; k < 20; k++) {
          // Read from the left, which is the far end of this wall
          const [t, z] = [1.38 - (k % 5) * 0.3, 60 - Math.floor(k / 5) * 9];
          const marked = name !== 'calendar' && k % 5 === 1;
          panel(t, t + 0.2, z, z + 6, marked ? M('trim', 2) : M('paper', 1));
        }
        if (name !== 'calendar-stopped') return;
        panel(0.1, 0.75, 32, 50, M('note', 1));
        panel(0.38, 0.47, 38, 48, M('alert', 1));
        panel(0.38, 0.47, 34, 36, M('alert', 1));
      },
    })
  ),
  // Staff requests, on the back-left wall
  ...[0, 1, 2, 3, 4, 5, 6].map(
    (cards): Piece => ({
      name: cards === 0 ? 'pinboard' : `pinboard-${cards}`,
      footprint: { w: 0.1, d: 3 },
      draw: (img, P) => {
        const w = (t: number, z: number) => P(0.02, t, z);
        const panel = (a: number, b: number, z0: number, z1: number, c: Rgb) => poly(img, [w(a, z0), w(b, z0), w(b, z1), w(a, z1)], c);
        panel(0, 3, 28, 82, M('wood', 0));
        panel(0.08, 2.92, 31, 79, M('wood', 2));
        for (let k = 0; k < cards; k++) {
          const [a, z] = [0.24 + (k % 3) * 0.88, k < 3 ? 57 : 34];
          panel(a, a + 0.66, z, z + 19, M('paper', 3));
          panel(a + 0.04, a + 0.62, z + 1, z + 18, M('note', k % 3));
          for (const up of [5, 9, 12]) line(img, w(a + 0.12, z + up), w(a + (up === 5 ? 0.38 : 0.52), z + up), INK);
          const [x, y] = w(a + 0.33, z + 18);
          rect(img, x - 1, y - 1, 3, 3, M('alert', 2));
        }
      },
    })
  ),
  // With a card on it when there is something to read
  ...[false, true].map(
    (note): Piece => ({
      name: note ? 'reception-note' : 'reception',
      footprint: { w: 3, d: 0.9 },
      draw: (img, P) => {
        box(img, P, 0, 0, 0, 3, 0.5, 16, { top: 'deskTop', left: 'wood', right: 'wood' });
        box(img, P, 0, 0.5, 0, 3, 0.4, 22, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
        const f = (t: number, z: number) => P(t, 0.9, z);
        poly(img, [f(0.1, 5), f(2.9, 5), f(2.9, 7), f(0.1, 7)], M('trim', 2));
        box(img, P, 2.2, 0.62, 22, 0.3, 0.12, 5, { top: 'metal' });
        if (!note) return;
        const c = (t: number, z: number) => P(0.7 + t, 0.75, 22 + z);
        poly(img, [c(-0.05, 0), c(0.75, 0), c(0.75, 19), c(-0.05, 19)], INK);
        poly(img, [c(0, 1), c(0.7, 1), c(0.7, 18), c(0, 18)], M('lamp', 1));
        for (const z of [13, 9, 5]) line(img, c(0.12, z), c(z === 5 ? 0.4 : 0.58, z), INK);
      },
    })
  ),
  {
    name: 'mailroom',
    footprint: { w: 0.5, d: 2 },
    // Pigeonholes against the back-left wall, with some letters in them
    draw: (img, P) => {
      box(img, P, 0, 0, 0, 0.5, 2, 48, { top: 'wood', edge: true });
      const f = (t: number, z: number) => P(0.5, t, z);
      for (let row = 0; row < 4; row++) {
        for (let column = 0; column < 5; column++) {
          const [t, z] = [0.1 + column * 0.37, 5 + row * 10.5];
          poly(img, [f(t, z), f(t + 0.3, z), f(t + 0.3, z + 8), f(t, z + 8)], INK);
          if ((row * 5 + column * 3) % 4 < 2) poly(img, [f(t + 0.04, z), f(t + 0.26, z), f(t + 0.26, z + 3), f(t + 0.04, z + 3)], M('note', (row + column) % 3));
        }
      }
    },
  },
  // With a parcel per completed project that waits for you to look at it
  ...[0, 1, 2, 3].map(
    (parcels): Piece => ({
      name: parcels === 0 ? 'delivery' : `delivery-${parcels}`,
      footprint: { w: 2.2, d: 0.9 },
      draw: (img, P) => {
        for (const [x, y] of [[0.05, 0.05], [2.05, 0.05], [0.05, 0.75], [2.05, 0.75]] as const) box(img, P, x, y, 0, 0.1, 0.1, 13, { top: 'metal' });
        box(img, P, 0, 0, 13, 2.2, 0.9, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
        for (const [x, y, size, high] of ([[0.2, 0.22, 0.5, 12], [0.9, 0.3, 0.4, 9], [1.5, 0.18, 0.52, 14]] as const).slice(0, parcels)) {
          box(img, P, x, y, 16, size, size, high, { top: 'paper', edge: true });
          // A ribbon over its middle, and down its sides
          const [a, b, z] = [size * 0.4, size * 0.6, 16 + high];
          poly(img, [P(x + a, y, z), P(x + b, y, z), P(x + b, y + size, z), P(x + a, y + size, z)], M('trim', 2));
          poly(img, [P(x, y + a, z), P(x + size, y + a, z), P(x + size, y + b, z), P(x, y + b, z)], M('trim', 2));
          poly(img, [P(x + a, y + size, 16), P(x + b, y + size, 16), P(x + b, y + size, z), P(x + a, y + size, z)], M('trim', 1));
          poly(img, [P(x + size, y + a, 16), P(x + size, y + b, 16), P(x + size, y + b, z), P(x + size, y + a, z)], M('trim', 1));
        }
      },
    })
  ),
  // For mail that can't be delivered
  ...[false, true].map(
    (full): Piece => ({
      name: full ? 'bin-full' : 'bin',
      footprint: { w: 0.6, d: 0.6 },
      draw: (img, P) => {
        box(img, P, 0, 0, 0, 0.6, 0.6, 15, { top: 'alert', edge: true });
        poly(img, [P(0.08, 0.08, 15), P(0.52, 0.08, 15), P(0.52, 0.52, 15), P(0.08, 0.52, 15)], INK);
        if (!full) return;
        for (const [x, y, z] of [[0.18, 0.34, 15], [0.38, 0.22, 15], [0.3, 0.32, 19]] as const) {
          const [cx, cy] = P(x, y, z);
          rect(img, cx - 5, cy - 6, 10, 9, INK);
          rect(img, cx - 4, cy - 5, 8, 7, M('note', 1));
          line(img, [cx - 3, cy - 1], [cx + 1, cy - 4], INK);
          line(img, [cx, cy], [cx + 3, cy - 2], INK);
        }
      },
    })
  ),
  // Lit while the CEO thinks
  ...[false, true].map(
    (on): Piece => ({
      name: on ? 'lamp-on' : 'lamp',
      footprint: { w: 0.5, d: 0.5 },
      draw: (img, P) => {
        box(img, P, 0.08, 0.08, 0, 0.34, 0.34, 2, { top: 'metal' });
        box(img, P, 0.21, 0.21, 2, 0.08, 0.08, 42, { top: 'metal' });
        if (on) {
          // Light on the floor around it
          for (let k = 0; k < 40; k++) {
            const a = (k / 40) * Math.PI * 2;
            set(img, P(0.25, 0.25)[0] + Math.cos(a) * 22, P(0.25, 0.25)[1] + Math.sin(a) * 11, M('lamp', 1));
          }
        }
        const shade = (t: number, u: number, z: number) => P(t, u, z);
        poly(img, [shade(0, 0.5, 42), shade(0.5, 0.5, 42), shade(0.42, 0.42, 58), shade(0.08, 0.42, 58)], M(on ? 'lamp' : 'metal', on ? 1 : 2));
        poly(img, [shade(0.5, 0, 42), shade(0.5, 0.5, 42), shade(0.42, 0.42, 58), shade(0.42, 0.08, 58)], M(on ? 'lamp' : 'metal', 1));
        poly(img, [shade(0.08, 0.08, 58), shade(0.42, 0.08, 58), shade(0.42, 0.42, 58), shade(0.08, 0.42, 58)], M('metal', on ? 3 : 1));
      },
    })
  ),
  // Your tray, filling with paper
  ...[0, 4, 10, 18].map(
    (high, i): Piece => ({
      name: i === 0 ? 'tray' : `tray-${i}`,
      footprint: { w: 1.1, d: 0.9 },
      draw: (img, P) => {
        for (const [x, y] of [[0.05, 0.05], [0.95, 0.05], [0.05, 0.75], [0.95, 0.75]] as const) box(img, P, x, y, 0, 0.1, 0.1, 13, { top: 'metal' });
        box(img, P, 0, 0, 13, 1.1, 0.9, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
        box(img, P, 0.15, 0.12, 16, 0.8, 0.66, 3, { top: 'metal', edge: true });
        poly(img, [P(0.2, 0.17, 19), P(0.9, 0.17, 19), P(0.9, 0.73, 19), P(0.2, 0.73, 19)], M('metal', 0));
        for (let z = 0; z < high; z += 2) {
          const off = ((z * 7) % 5) / 50;
          const at = (x: number, y: number, up: number) => P(0.24 + off + x, 0.2 + off / 2 + y, 18 + z + up);
          poly(img, [at(0, 0.46, 0), at(0.56, 0.46, 0), at(0.56, 0.46, 2), at(0, 0.46, 2)], M('note', z % 4 === 0 ? 1 : 0));
          poly(img, [at(0.56, 0, 0), at(0.56, 0.46, 0), at(0.56, 0.46, 2), at(0.56, 0, 2)], INK);
          poly(img, [at(0, 0, 2), at(0.56, 0, 2), at(0.56, 0.46, 2), at(0, 0.46, 2)], M('note', 1));
          if (z + 2 >= high) for (const y of [0.12, 0.22, 0.32]) line(img, at(0.1, y, 2), at(0.44, y, 2), INK);
        }
      },
    })
  ),
  // What the office remembers of you: a notebook open on its stand, and a slip in it when something waits
  ...(['memory', 'memory-new'] as const).map(
    (name): Piece => ({
      name,
      footprint: { w: 1, d: 0.8 },
      draw: (img, P) => {
        box(img, P, 0.25, 0.2, 0, 0.5, 0.4, 3, { top: 'metal', edge: true });
        box(img, P, 0.42, 0.32, 3, 0.16, 0.16, 24, { top: 'metal' });
        // It slopes to whoever stands before it
        const b = (x: number, y: number, up = 0) => P(x, y, 36 - y * 11 + up);
        poly(img, [b(1, 0, -3), b(1, 0.8, -3), b(1, 0.8), b(1, 0)], M('wood', 0));
        poly(img, [b(0, 0.8, -3), b(1, 0.8, -3), b(1, 0.8), b(0, 0.8)], M('wood', 1));
        poly(img, [b(0, 0), b(1, 0), b(1, 0.8), b(0, 0.8)], M('wood', 3));
        poly(img, [b(0.08, 0.1, 1), b(0.92, 0.1, 1), b(0.92, 0.7, 1), b(0.08, 0.7, 1)], M('trim', 1));
        poly(img, [b(0.13, 0.13, 3), b(0.48, 0.13, 3), b(0.48, 0.66, 3), b(0.13, 0.66, 3)], M('paper', 3));
        poly(img, [b(0.52, 0.13, 3), b(0.87, 0.13, 3), b(0.87, 0.66, 3), b(0.52, 0.66, 3)], M('paper', 3));
        line(img, b(0.5, 0.13, 2), b(0.5, 0.66, 2), INK);
        for (const y of [0.24, 0.34, 0.44, 0.54]) {
          line(img, b(0.19, y, 3), b(0.43, y, 3), M('paper', 1));
          line(img, b(0.57, y, 3), b(0.81, y, 3), M('paper', 1));
        }
        if (name === 'memory') return;
        poly(img, [b(0.58, -0.06, 6), b(0.84, -0.06, 6), b(0.84, 0.42, 5), b(0.58, 0.42, 5)], M('note', 1));
        for (const y of [0.1, 0.2, 0.3]) line(img, b(0.63, y, 6), b(0.79, y, 6), INK);
      },
    })
  ),
  {
    name: 'drafting',
    footprint: { w: 1.8, d: 1.1 },
    // Its board tilts to whoever stands before it; the blueprint is blank
    draw: (img, P) => {
      for (const x of [0.15, 1.55]) {
        box(img, P, x, 0.2, 0, 0.1, 0.1, 30, { top: 'metal' });
        box(img, P, x, 0.8, 0, 0.1, 0.1, 18, { top: 'metal' });
      }
      const b = (x: number, y: number, up = 0) => P(x, y, 36 - y * 17 + up);
      poly(img, [b(1.8, 0, -3), b(1.8, 1.1, -3), b(1.8, 1.1), b(1.8, 0)], M('wood', 0));
      poly(img, [b(0, 1.1, -3), b(1.8, 1.1, -3), b(1.8, 1.1), b(0, 1.1)], M('wood', 1));
      poly(img, [b(0, 0), b(1.8, 0), b(1.8, 1.1), b(0, 1.1)], M('wood', 3));
      poly(img, [b(0.12, 0.1), b(1.68, 0.1), b(1.68, 1), b(0.12, 1)], M('blueprint', 1));
      for (const x of [0.38, 0.64, 0.9, 1.16, 1.42]) line(img, b(x, 0.1), b(x, 1), M('blueprint', 2));
      for (const y of [0.32, 0.55, 0.78]) line(img, b(0.12, y), b(1.68, y), M('blueprint', 2));
      for (const [x, y] of [[0.12, 0.1], [1.68, 0.1], [0.12, 1], [1.68, 1]] as const) rect(img, b(x, y)[0] - 1, b(x, y)[1] - 1, 3, 3, M('lamp', 1));
    },
  },
  {
    // On its way to the post box or from it; placed by its bottom corner's middle
    name: 'letter',
    footprint: { w: 0, d: 0 },
    draw: (img, P) => {
      const [x, y] = P(0, 0);
      rect(img, x - 8, y - 11, 16, 11, INK);
      rect(img, x - 7, y - 10, 14, 9, M('paper', 1));
      line(img, [x - 7, y - 10], [x - 1, y - 5], M('paper', 3));
      line(img, [x + 6, y - 10], [x, y - 5], M('paper', 3));
    },
  },
];

/** On a dark plate, to read on any wall or floor; placed by its bottom corner's middle. */
const lamp = (c: Rgb) => (img: Img, x: number, y: number) => {
  rect(img, x + 3, y + 2, 3, 5, c);
  rect(img, x + 2, y + 3, 5, 3, c);
};
const MARKS: Record<Marker | 'working-off', (img: Img, x: number, y: number) => void> = {
  // A lamp that blinks
  working: lamp(M('lamp', 0)),
  'working-off': lamp(M('metal', 1)),
  // A question mark
  reply: (img, x, y) => {
    for (const [i, j, w] of [[2, 0, 5], [1, 1, 2], [6, 1, 2], [5, 2, 3], [4, 3, 3], [4, 4, 2], [4, 5, 2], [4, 7, 2], [4, 8, 2]] as const) {
      rect(img, x + i, y + j, w, 1, M('lamp', 1));
    }
  },
  // An hourglass
  capacity: (img, x, y) => {
    for (const [i, j, w] of [[1, 0, 7], [2, 1, 5], [2, 2, 5], [3, 3, 3], [4, 4, 1], [3, 5, 3], [2, 6, 5], [2, 7, 5], [1, 8, 7]] as const) {
      rect(img, x + i, y + j, w, 1, M('lamp', 1));
    }
  },
  paused: (img, x, y) => {
    rect(img, x + 1, y + 1, 2, 7, M('lamp', 2));
    rect(img, x + 6, y + 1, 2, 7, M('lamp', 2));
  },
  // A ring, steady or dashed
  idle: (img, x, y) => {
    for (const [i, j, w, h] of [[3, 1, 3, 1], [3, 7, 3, 1], [1, 3, 1, 3], [7, 3, 1, 3], [2, 2, 1, 1], [6, 2, 1, 1], [2, 6, 1, 1], [6, 6, 1, 1]] as const) {
      rect(img, x + i, y + j, w, h, M('metal', 3));
    }
  },
  hired: (img, x, y) => {
    for (const [i, j, w, h] of [[0, 0, 3, 1], [0, 0, 1, 3], [6, 0, 3, 1], [8, 0, 1, 3], [0, 8, 3, 1], [0, 6, 1, 3], [6, 8, 3, 1], [8, 6, 1, 3]] as const) {
      rect(img, x + i, y + j, w, h, M('lamp', 1));
    }
  },
};
const MARKER_PIECES = ([...MARKERS, 'working-off'] as const).map(
  (name): Piece => ({
    name: `mark-${name}`,
    footprint: { w: 0, d: 0 },
    draw: (img, P) => {
      const [x, y] = P(0, 0);
      rect(img, x - 6, y - 13, 13, 11, INK);
      rect(img, x - 5, y - 14, 11, 13, INK);
      rect(img, x - 1, y - 1, 3, 1, INK);
      MARKS[name](img, x - 4, y - 12);
    },
  })
);

/** Draws the pieces into one atlas, each cropped to what it covers. */
function atlas(name: string, pieces: readonly Piece[], tw = TW) {
  const pad = 260;
  const crops = pieces.map(piece => {
    const img = image(pad * 2, pad * 2);
    piece.draw(img, iso(pad, pad, tw));
    let [x0, y0, x1, y1] = [img.w, img.h, 0, 0];
    for (let y = 0; y < img.h; y++) {
      for (let x = 0; x < img.w; x++) {
        if (!opaque(img, x, y)) continue;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
    const crop = image(x1 - x0 + 1, y1 - y0 + 1);
    for (let y = 0; y < crop.h; y++) {
      crop.px.set(img.px.subarray(((y0 + y) * img.w + x0) * 4, ((y0 + y) * img.w + x1 + 1) * 4), y * crop.w * 4);
    }
    return { name: piece.name, footprint: piece.footprint, crop, ax: pad - x0, ay: pad - y0 };
  });
  const width = crops.reduce((s, c) => s + c.crop.w + 2, 0);
  const sheet = image(width, Math.max(...crops.map(c => c.crop.h)));
  const frames: Record<string, unknown> = {};
  let x = 0;
  for (const c of crops) {
    blit(sheet, c.crop, x, 0);
    frames[c.name] = {
      frame: { x, y: 0, w: c.crop.w, h: c.crop.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: c.crop.w, h: c.crop.h },
      sourceSize: { w: c.crop.w, h: c.crop.h },
      // Where the footprint's top corner is, as a fraction of the frame
      anchor: { x: c.ax / c.crop.w, y: c.ay / c.crop.h },
      footprint: c.footprint,
    };
    x += c.crop.w + 2;
  }
  save(`sprites/${name}.png`, png(sheet));
  save(
    `sprites/${name}.json`,
    JSON.stringify({ frames, meta: { image: `${name}.png`, format: 'RGBA8888', size: { w: sheet.w, h: sheet.h }, scale: '1' } }, null, 1)
  );
}

// -------------------------------------------------------- The building

/** A tile of the building from outside, half as wide as a room's. */
const BW = 32;
type Projection = ReturnType<typeof iso>;
type Quad = readonly [number, number, number, number];
/** A patch of the left face (along x) or the right one (along y): from, to, low, high. */
const front = (P: Projection, [a, b, z0, z1]: Quad): Pt[] => [P(a, SIDE, z0), P(b, SIDE, z0), P(b, SIDE, z1), P(a, SIDE, z1)];
const side = (P: Projection, [a, b, z0, z1]: Quad): Pt[] => [P(FRONT, a, z0), P(FRONT, b, z0), P(FRONT, b, z1), P(FRONT, a, z1)];
const pane = (k: number): Quad => [k + 0.18, k + 0.82, 6, 17];

function storey(img: Img, P: Projection, windows: boolean) {
  box(img, P, 0, 0, 0, FRONT, SIDE, STOREY, { top: 'facade' });
  if (windows) {
    for (let k = 0; k < FRONT; k++) poly(img, front(P, pane(k)), M('glass', 1));
    for (let k = 1; k < SIDE; k++) poly(img, side(P, pane(k)), M('glass', 0));
  }
  // The elevator shaft, on the right face's far end
  poly(img, side(P, [0.15, 0.85, 0, STOREY]), M('metal', 2));
  line(img, P(0, SIDE, STOREY), P(FRONT, SIDE, STOREY), M('facade', 3));
  line(img, P(FRONT, 0, STOREY), P(FRONT, SIDE, STOREY), M('facade', 3));
}

/** Someone behind a window, lit for their state: told apart by more than color. */
const LAMPS = ['working', 'waiting', 'paused', 'idle'] as const;
function litWindow(face: 'front' | 'side', state: number): Piece {
  const k = face === 'front' ? 0 : 1;
  const at = (P: Projection, quad: Quad) => (face === 'front' ? front(P, quad) : side(P, quad));
  return {
    name: `window-${face}-${LAMPS[state]!}`,
    footprint: { w: 1, d: 1 },
    draw: (img, P) => {
      poly(img, at(P, pane(k)), M('lamp', state));
      const [x, y] = at(P, [k + 0.5, k + 0.5, 6, 6])[0]!;
      // Standing; idle: sitting, so lower
      const up = state === 3 ? 2 : 4;
      rect(img, x - 1, y - up, 3, up, INK);
      rect(img, x - 1, y - up - 3, 2, 2, INK);
      // Waiting: a raised hand; paused: the blind half down
      if (state === 1) rect(img, x + 2, y - 8, 1, 5, INK);
      if (state === 2) poly(img, at(P, [k + 0.18, k + 0.82, 11, 17]), M('metal', 1));
    },
  };
}

/** Two pixels thick, to stand out from the line between floors. */
function outline(img: Img, P: Projection, c: Rgb) {
  for (const z of [0, 1, STOREY, STOREY + 1]) {
    line(img, P(0, SIDE, z), P(FRONT, SIDE, z), c);
    line(img, P(FRONT, SIDE, z), P(FRONT, 0, z), c);
  }
  for (const [x, y] of [[0, SIDE], [FRONT, SIDE], [FRONT, 0]] as const) {
    line(img, P(x, y, 0), P(x, y, STOREY), c);
  }
}

function bush(img: Img, [cx, cy]: Pt, size: number) {
  const r = random(9);
  for (let k = 0; k < size * size * 12; k++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * size;
    const y = Math.sin(a) * d;
    set(img, cx + Math.cos(a) * d, cy + y, M('leaf', y < -size / 3 ? 3 : y < size / 3 ? 2 : 1));
  }
}

const YARD = 3;
const BUILDING: Piece[] = [
  { name: 'storey', footprint: { w: FRONT, d: SIDE }, draw: (img, P) => storey(img, P, true) },
  { name: 'basement', footprint: { w: FRONT, d: SIDE }, draw: (img, P) => storey(img, P, false) },
  {
    name: 'lobby',
    footprint: { w: FRONT, d: SIDE },
    draw: (img, P) => {
      storey(img, P, false);
      for (const [a, b] of [[0.3, 2.2], [4.8, 6.7]] as const) poly(img, front(P, [a, b, 4, 17]), M('glass', 1));
      poly(img, front(P, [2.6, 4.4, 0, 17]), M('trim', 2));
      line(img, P(3.5, SIDE, 0), P(3.5, SIDE, 17), M('facade', 0));
      box(img, P, 2.3, SIDE, 17, 2.4, 0.5, 2, { top: 'trim' });
    },
  },
  {
    name: 'roof',
    footprint: { w: FRONT, d: SIDE },
    draw: (img, P) => {
      box(img, P, 0, 0, 0, FRONT, SIDE, 2, { top: 'facade' });
      box(img, P, 0.4, 0.3, 2, 1.2, 1, 12, { top: 'facade' });
      box(img, P, 5.4, 0.4, 2, 0.12, 0.12, 26, { top: 'metal' });
      box(img, P, 3, 2.4, 2, 1.4, 0.4, 3, { top: 'wood', edge: true });
      for (const [x, y] of [[1.8, 2.6], [5.8, 2.4]] as const) {
        box(img, P, x, y, 2, 0.5, 0.5, 4, { top: 'pot' });
        bush(img, P(x + 0.25, y + 0.25, 10), 4);
      }
      // The railing
      for (let k = 0; k <= FRONT; k += 0.5) line(img, P(k, SIDE, 2), P(k, SIDE, 7), M('metal', 3));
      for (let k = 0; k <= SIDE; k += 0.5) line(img, P(FRONT, k, 2), P(FRONT, k, 7), M('metal', 3));
      line(img, P(0, SIDE, 7), P(FRONT, SIDE, 7), M('metal', 3));
      line(img, P(FRONT, 0, 7), P(FRONT, SIDE, 7), M('metal', 3));
    },
  },
  {
    // Someone on a break; on the roof, placed by where they stand
    name: 'roof-person',
    footprint: { w: 1, d: 1 },
    draw: (img, P) => {
      const [x, y] = P(0, 0, 2);
      rect(img, x - 2, y - 7, 5, 8, INK);
      rect(img, x - 1, y - 10, 3, 4, INK);
      rect(img, x - 1, y - 6, 3, 6, M('lamp', 3));
      rect(img, x, y - 9, 1, 2, M('lamp', 1));
    },
  },
  { name: 'outline', footprint: { w: FRONT, d: SIDE }, draw: (img, P) => outline(img, P, M('post', 2)) },
  {
    name: 'ground',
    footprint: { w: FRONT, d: SIDE },
    // Cut open in front, so the basement shows
    draw: (img, P) => {
      const depth = STOREY * 2 + 4;
      box(img, P, -YARD, -YARD, -depth, FRONT + 2 * YARD, SIDE + 2 * YARD, depth, { top: 'street' });
      const strip = (y0: number, y1: number) => [P(-YARD, y0), P(FRONT + YARD, y0), P(FRONT + YARD, y1), P(-YARD, y1)];
      poly(img, strip(SIDE + 0.6, SIDE + 1.4), M('metal', 3));
      poly(img, strip(SIDE + 1.6, SIDE + YARD), M('metal', 1));
      for (let x = 0.3 - YARD; x < FRONT + YARD - 0.5; x += 1.2) line(img, P(x, SIDE + 2.3), P(x + 0.5, SIDE + 2.3), M('street', 3));
      for (const [x, y] of [[-2.2, 0.5], [-2.2, 2.6], [8.2, -2.3], [8.2, 1.4]] as const) {
        box(img, P, x, y, 0, 0.2, 0.2, 7, { top: 'wood' });
        bush(img, P(x + 0.1, y + 0.1, 12), 6);
      }
    },
  },
  {
    name: 'skyline',
    footprint: { w: FRONT, d: SIDE },
    // Far away, so flat; repeats to the side
    draw: (img, P) => {
      const [x0, y0] = P(0, 0);
      const r = random(3);
      for (let x = 0; x < 252; x += 9) {
        const h = 40 + Math.floor(r() * 70);
        rect(img, x0 + x, y0 - h, 8, h, M('glass', 3));
        for (let k = 0; k < 6; k++) {
          if (r() < 0.5) set(img, x0 + x + 1 + r() * 6, y0 - h + 3 + r() * (h - 6), M('city', Math.floor(r() * 4)));
        }
      }
    },
  },
  ...LAMPS.flatMap((_, i) => [litWindow('front', i), litWindow('side', i)]),
];

// ---------------------------------------------------------- Characters

const FW = 32;
const FH = 64;

/** The same for everyone: torso, neck and head, hung from `y0`. */
function bust(img: Img, y0: number, back: boolean) {
  rect(img, 9, y0 + 19, 14, 18, B('shirt', 2));
  rect(img, 9, y0 + 19, 2, 18, B('shirt', 3));
  rect(img, 20, y0 + 19, 3, 18, B('shirt', 1));
  rect(img, 9, y0 + 35, 14, 2, B('shirt', 0));
  rect(img, 14, y0 + 16, 4, 3, B('skin', 1));
  rect(img, 10, y0 + 3, 12, 13, B('skin', 2));
  rect(img, 19, y0 + 3, 3, 13, B('skin', 1));
  if (back) {
    rect(img, 9, y0 + 1, 14, 14, B('hair', 1));
    rect(img, 10, y0 + 1, 3, 12, B('hair', 2));
  } else {
    rect(img, 9, y0 + 1, 14, 5, B('hair', 1));
    rect(img, 9, y0 + 1, 3, 10, B('hair', 1));
    rect(img, 11, y0 + 1, 6, 2, B('hair', 2));
    // Facing down-right: eyes toward the right
    rect(img, 14, y0 + 9, 2, 2, B('eye', 0));
    rect(img, 19, y0 + 9, 2, 2, B('eye', 0));
    rect(img, 15, y0 + 13, 3, 1, B('skin', 0));
  }
}
/** An arm hanging from the shoulder, `length` long, and its hand. */
function arm(img: Img, x: number, y: number, length: number, shade: number) {
  rect(img, x, y, 3, length, B('shirt', shade));
  rect(img, x, y + length, 3, 3, B('skin', shade + 1));
}
/** An arm raised beside the head. */
function raised(img: Img, y0: number) {
  rect(img, 23, y0 + 4, 3, 19, B('shirt', 1));
  rect(img, 23, y0, 3, 4, B('skin', 2));
}
/** A dark outline keeps figures readable on any floor. */
function outlined(img: Img): Img {
  const out = image(FW, FH);
  for (let y = 0; y < FH; y++) {
    for (let x = 0; x < FW; x++) {
      if (opaque(img, x, y)) continue;
      if (opaque(img, x - 1, y) || opaque(img, x + 1, y) || opaque(img, x, y - 1) || opaque(img, x, y + 1)) {
        set(out, x, y, INK);
      }
    }
  }
  blit(out, img, 0, 0);
  return out;
}

/** Standing or walking: `back` is seen from behind; `step` 0-3 is the walk cycle. */
function figure(back: boolean, step: number | null, arms: 'down' | 'raised' | 'writing' | 'mug' = 'down', beat = 0): Img {
  const img = image(FW, FH);
  const swing = step === null ? 0 : [0, 2, 0, -2][step]!;
  const bob = step === 1 || step === 3 ? -1 : 0;
  const y0 = 8 + bob;
  // Legs, then shoes; the leg in front reaches further down the frame
  const leg = (x: number, reach: number) => {
    rect(img, x, y0 + 36, 4, 14 + reach, B('trousers', 1));
    rect(img, x, y0 + 36, 1, 14 + reach, B('trousers', 2));
    rect(img, x, y0 + 50 + reach, 5, 3, B('shoes', 1));
  };
  leg(11, swing > 0 ? 1 : swing < 0 ? -1 : 0);
  leg(17, swing < 0 ? 1 : swing > 0 ? -1 : 0);
  bust(img, y0, back);
  // Arms swing against the legs
  arm(img, 6, y0 + 20 - swing, 13, 1);
  if (arms === 'down') arm(img, 23, y0 + 20 + swing, 13, 0);
  else if (arms === 'raised') raised(img, y0);
  else if (arms === 'mug') {
    // Held before the chest
    rect(img, 22, y0 + 20, 4, 8, B('shirt', 0));
    rect(img, 18, y0 + 26, 7, 3, B('shirt', 0));
    rect(img, 16, y0 + 25, 3, 4, B('skin', 2));
    rect(img, 14, y0 + 21, 5, 5, B('eye', 0));
    rect(img, 15, y0 + 22, 3, 4, B('skin', 3));
  } else {
    // Reaching for the board
    rect(img, 23, y0 + 17, 4, 5, B('shirt', 0));
    rect(img, 26, y0 + 11 + beat * 2, 3, 8, B('shirt', 0));
    rect(img, 26, y0 + 8 + beat * 2, 3, 3, B('skin', 2));
  }
  return outlined(img);
}

/** On a chair; its seat is ten pixels up. `back`: at the desk, seen from behind. */
function sitting(back: boolean, arms: 'down' | 'raised' | 'typing', beat = 0): Img {
  const img = image(FW, FH);
  const y0 = 15;
  // Thighs go the way they look: up to the right, or down to it
  const leg = (x: number) => {
    const knee = back ? -3 : 3;
    rect(img, x, y0 + 34, 6, 5, B('trousers', 1));
    rect(img, x + 5, y0 + 34 + knee, 5, 5, B('trousers', 2));
    rect(img, x + 6, y0 + 38 + knee, 4, back ? 5 : 6, B('trousers', 1));
    rect(img, x + 6, y0 + (back ? 40 : 46), 5, 2, B('shoes', 1));
  };
  if (back) leg(17);
  bust(img, y0, back);
  if (!back) {
    leg(11);
    leg(17);
  }
  arm(img, 6, y0 + 20, 11, 1);
  if (arms === 'down') arm(img, 23, y0 + 20, 11, 0);
  else if (arms === 'raised') raised(img, y0);
  else {
    rect(img, 23, y0 + 21, 4, 6, B('shirt', 0));
    rect(img, 26, y0 + 22 - beat, 3, 4, B('shirt', 0));
    rect(img, 28, y0 + 20 - beat, 3, 3, B('skin', 2));
  }
  return outlined(img);
}

function worker() {
  const frames: Array<{ tag: string; img: Img }> = [];
  for (const [tag, back] of [['walk-se', false], ['walk-ne', true]] as const) {
    for (let s = 0; s < 4; s++) frames.push({ tag, img: figure(back, s) });
  }
  frames.push({ tag: 'idle-se', img: figure(false, null) });
  frames.push({ tag: 'idle-ne', img: figure(true, null) });
  // What poses.ts asks for
  frames.push({ tag: 'raise-se', img: figure(false, null, 'raised') });
  for (const beat of [0, 1]) frames.push({ tag: 'write-ne', img: figure(true, null, 'writing', beat) });
  frames.push({ tag: 'sit-se', img: sitting(false, 'down') });
  frames.push({ tag: 'sit-ne', img: sitting(true, 'down') });
  for (const beat of [0, 1]) frames.push({ tag: 'type-ne', img: sitting(true, 'typing', beat) });
  frames.push({ tag: 'hand-ne', img: sitting(true, 'raised') });
  frames.push({ tag: 'mug-se', img: figure(false, null, 'mug') });
  const sheet = image(FW * frames.length, FH);
  frames.forEach((f, i) => blit(sheet, f.img, i * FW, 0));
  save('chars/worker.png', png(sheet));
  const tags: Array<{ name: string; from: number; to: number; direction: string }> = [];
  frames.forEach((f, i) => {
    const last = tags.at(-1);
    if (last?.name === f.tag) last.to = i;
    else tags.push({ name: f.tag, from: i, to: i, direction: 'forward' });
  });
  save(
    'chars/worker.json',
    JSON.stringify(
      {
        frames: Object.fromEntries(
          frames.map((f, i) => [
            String(i),
            {
              frame: { x: i * FW, y: 0, w: FW, h: FH },
              rotated: false,
              trimmed: false,
              spriteSourceSize: { x: 0, y: 0, w: FW, h: FH },
              sourceSize: { w: FW, h: FH },
              duration: f.tag.startsWith('walk') ? 160 : f.tag.startsWith('type') ? 300 : 1000,
            },
          ])
        ),
        meta: {
          app: 'https://www.aseprite.org/',
          version: '1.3',
          image: 'worker.png',
          format: 'RGBA8888',
          size: { w: sheet.w, h: sheet.h },
          scale: '1',
          frameTags: tags,
          layers: [{ name: 'Layer 1', opacity: 255, blendMode: 'normal' }],
          slices: [],
        },
      },
      null,
      1
    )
  );
}

// ------------------------------------------------------------------ Map

interface Plan {
  file: string;
  /** Tiles along y. */
  rows: number;
  /** Whether a tile has carpet, and is its front edge. */
  rug: (x: number, y: number) => { on: boolean; edge: boolean };
  aisle: (x: number, y: number) => boolean;
  /** Which wall tiles have a window: along x, and along y. */
  windows?: { right: readonly number[]; left: readonly number[] };
  /** On the roof: a railing for walls, but where the elevator comes up. */
  outside?: true;
  objects: () => MapObject[];
}
type MapProp = { name: string; type: string; value: string };
const prop = (name: string, value: string): MapProp => ({ name, type: 'string', value });
// Tiled stores isometric object positions in tile-height units on both axes
const point = (name: string, type: string, tx: number, ty: number, properties: MapProp[] = []) => ({
  name,
  type,
  x: tx * TH,
  y: ty * TH,
  width: 0,
  height: 0,
  rotation: 0,
  visible: true,
  point: true,
  properties,
});
type MapObject = ReturnType<typeof point>;
const carpet = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => {
  const on = x >= x0 && x <= x1 && y >= y0 && y <= y1;
  return { on, edge: on && (x === x1 || y === y1) };
};
/** Where someone stands, and which way they look. */
const place = (kind: 'manager' | 'worker', x: number, y: number, facing: string, rest?: 'sit' | 'mug' | 'play') =>
  point(kind, 'place', x, y, [prop('facing', facing), ...(rest === undefined ? [] : [prop('rest', rest)])]);
/** Where people come and go, the same on every floor: the doors, and the spot before them. */
const ELEVATOR = [
  point('elevator', 'furniture', 8.3, 0, [prop('sprite', 'elevator')]),
  point('elevator door', 'door', 9, 0.45),
];
/** Around the meeting table, looking at it. */
const MEETING = (
  [
    [8.6, 5.1, 'sw'],
    [8.1, 6.7, 'se'],
    [10.9, 6.7, 'nw'],
    [9.4, 7.9, 'ne'],
    [9.5, 5.1, 'sw'],
    [8.1, 5.9, 'se'],
    [10.9, 7.5, 'nw'],
    [10.2, 7.9, 'ne'],
  ] as const
).map(([x, y, facing], i) => point(`at the table ${i + 1}`, 'meeting', x, y, [prop('facing', facing)]));

/** Desks of a project floor, two seats each, row by row: a bigger floor only adds rows. */
const DESKS: ReadonlyArray<readonly [number, number]> = [
  [2, 2],
  [4.5, 2],
  [8.5, 2],
  // The meeting table takes the rest of this row
  [2, 6],
  [4.5, 6],
  ...[10, 14].flatMap(y => [2, 4.5, 8.5].map(x => [x, y] as const)),
];

const PLANS: Plan[] = [
  ...PROJECT_MAPS.map(
    ({ map, desks }, extra): Plan => ({
      file: `maps/${map}.tmj`,
      rows: 9 + extra * 4,
      // Under the meeting table; an aisle between the desks
      rug: carpet(8, 5, 10, 7),
      aisle: (x, y) => (y > 0 && y % 4 === 0) || x === 7,
      objects: () => [
        point('whiteboard', 'furniture', 3, 0, [prop('sprite', 'whiteboard'), prop('opens', 'whiteboard')]),
        point('floor sign', 'furniture', 7.1, 0, [prop('sprite', 'sign-go-none'), prop('opens', 'sign')]),
        point('post box', 'furniture', 0.2, 4.2, [prop('sprite', 'postbox'), prop('opens', 'postbox')]),
        point('plant', 'furniture', 0.2, 0.3, [prop('sprite', 'plant')]),
        point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
        point('finished work', 'furniture', 0.2, 5.6, [prop('sprite', 'pallet'), prop('opens', 'boxes')]),
        point('meeting table', 'furniture', 8.5, 5.5, [prop('sprite', 'table'), prop('opens', 'plan')]),
        // Places keep their number on a bigger floor: those by the board, then the seats
        place('manager', 3.9, 0.5, 'sw'),
        place('manager', 5.4, 0.5, 'sw'),
        place('manager', 7.2, 0.9, 'sw'),
        ...DESKS.slice(0, desks / 2).flatMap(([x, y], i) => [
          point(`desk ${i + 1}`, 'furniture', x, y, [prop('sprite', 'desk')]),
          ...[0, 0.9].map((dx, k) =>
            point(`seat ${i * 2 + k + 1}`, 'seat', x + SEAT.x + dx, y + SEAT.y, [prop('sprite', 'chair'), prop('facing', 'ne')])
          ),
        ]),
        ...ELEVATOR,
        ...MEETING,
      ],
    })
  ),
  {
    file: 'maps/lobby.tmj',
    rows: 9,
    rug: carpet(3, 5, 7, 8),
    // From the street to the elevator
    aisle: (_, y) => y === 2,
    windows: { right: [10], left: [] },
    objects: () => [
      point('calendar', 'furniture', 0, 4, [prop('sprite', 'calendar'), prop('opens', 'calendar')]),
      point('directory', 'furniture', 1.6, 0, [prop('sprite', 'directory'), prop('opens', 'directory')]),
      point('plaques', 'plaques', 4.4, 0, [prop('opens', 'plaques')]),
      point('front door', 'furniture', 0, 1.5, [prop('sprite', 'entrance'), prop('opens', 'door')]),
      point('street', 'entrance', 0.5, 2.5),
      point('reception', 'furniture', 4, 3.5, [prop('sprite', 'reception'), prop('opens', 'note')]),
      point('mail room', 'furniture', 0.1, 6.1, [prop('sprite', 'mailroom'), prop('opens', 'mail')]),
      point('undeliverable mail', 'furniture', 0.2, 8.25, [prop('sprite', 'bin'), prop('opens', 'mail')]),
      point('delivery table', 'furniture', 8.4, 5.2, [prop('sprite', 'delivery'), prop('opens', 'delivery')]),
      point('sofa', 'furniture', 4.6, 5.8, [prop('sprite', 'sofa-sw')]),
      point('low table', 'furniture', 5, 7.3, [prop('sprite', 'low-table')]),
      point('plant', 'furniture', 0.2, 0.3, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/penthouse.tmj',
    rows: 9,
    rug: carpet(2, 2, 7, 5),
    aisle: () => false,
    // The best view in the house
    windows: { right: [1, 2, 3, 4, 5, 6, 7, 10, 11], left: [1, 2, 3, 4, 5, 6, 7, 8] },
    objects: () => [
      point('desk', 'furniture', 4, 2.8, [prop('sprite', 'desk')]),
      point('seat', 'seat', 4 + SEAT.x, 2.8 + SEAT.y, [prop('sprite', 'chair'), prop('facing', 'ne')]),
      point('lamp', 'furniture', 6.4, 2.7, [prop('sprite', 'lamp')]),
      point('tray', 'furniture', 1.9, 4.3, [prop('sprite', 'tray'), prop('opens', 'tray')]),
      point('notebook', 'furniture', 1.9, 2.4, [prop('sprite', 'memory'), prop('opens', 'memory')]),
      point('drafting table', 'furniture', 8.6, 4.4, [prop('sprite', 'drafting'), prop('opens', 'blueprint')]),
      point('sofa', 'furniture', 0.6, 6, [prop('sprite', 'sofa-se')]),
      point('low table', 'furniture', 2.2, 6.6, [prop('sprite', 'low-table')]),
      point('plant', 'furniture', 0.2, 0.3, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/accounting.tmj',
    rows: 9,
    rug: carpet(3, 3, 7, 6),
    aisle: () => false,
    // The meters have the wall on the right
    windows: { right: [10], left: [2, 4, 6] },
    objects: () => [
      point('meters', 'meters', 1.1, 0, [prop('opens', 'meters')]),
      point('ledger', 'furniture', 4.4, 4, [prop('sprite', 'ledger'), prop('opens', 'ledger')]),
      point('seat', 'seat', 4.4 + SEAT.x, 4 + SEAT.y, [prop('sprite', 'chair'), prop('facing', 'ne')]),
      point('sofa', 'furniture', 0.6, 6, [prop('sprite', 'sofa-se')]),
      point('low table', 'furniture', 2.2, 6.6, [prop('sprite', 'low-table')]),
      point('plant', 'furniture', 0.2, 0.9, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/hr.tmj',
    rows: 9,
    rug: carpet(3, 4, 8, 7),
    aisle: () => false,
    windows: { right: [10], left: [1, 7] },
    objects: () => [
      ...Array.from({ length: 6 }, (_, i) =>
        point(`cabinet ${i + 1}`, 'furniture', 0.7 + i * 1.05, 0, [prop('sprite', 'cabinet'), prop('opens', 'drawers')])
      ),
      point('drawers', 'drawers', 0.7, 0.5, [prop('opens', 'drawers')]),
      point('pinboard', 'furniture', 0, 2.8, [prop('sprite', 'pinboard'), prop('opens', 'pinboard')]),
      point('desk', 'furniture', 4.6, 4.6, [prop('sprite', 'desk')]),
      point('seat', 'seat', 4.6 + SEAT.x, 4.6 + SEAT.y, [prop('sprite', 'chair'), prop('facing', 'ne')]),
      point('plant', 'furniture', 0.2, 6.8, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/archive.tmj',
    rows: 9,
    rug: carpet(3, 4, 8, 7),
    aisle: () => false,
    // In the basement
    windows: { right: [], left: [] },
    objects: () => [
      ...Array.from({ length: 6 }, (_, i) =>
        point(`shelves ${i + 1}`, 'furniture', 0.9 + i * 1.05, 0, [prop('sprite', 'shelves'), prop('opens', 'crates')])
      ),
      point('boxes', 'crates', 0.9, 0, [prop('opens', 'crates')]),
      ...[1.6, 2.55, 3.5, 4.45].map((y, i) => point(`cabinet ${i + 1}`, 'furniture', 0, y, [prop('sprite', 'files'), prop('opens', 'cabinets')])),
      point('desk', 'furniture', 4.6, 4.6, [prop('sprite', 'desk')]),
      point('seat', 'seat', 4.6 + SEAT.x, 4.6 + SEAT.y, [prop('sprite', 'chair'), prop('facing', 'ne')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/engine.tmj',
    rows: 9,
    rug: carpet(3, 4, 8, 7),
    aisle: () => false,
    // In the basement
    windows: { right: [], left: [] },
    objects: () => [
      ...Array.from({ length: 6 }, (_, i) =>
        point(`plinth ${i + 1}`, 'furniture', 0.9 + i * 1.15, 0, [prop('sprite', 'plinth'), prop('opens', 'racks')])
      ),
      point('racks', 'racks', 0.9, 0, [prop('opens', 'racks')]),
      point('console', 'furniture', 4.4, 4.2, [prop('sprite', 'console'), prop('opens', 'control')]),
      point('workbench', 'furniture', 0, 3.4, [prop('sprite', 'bench'), prop('opens', 'tools')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/lab.tmj',
    rows: 9,
    rug: () => ({ on: false, edge: false }),
    aisle: () => false,
    windows: { right: [1, 3, 5, 7, 10], left: [1, 7] },
    objects: () => [
      point('benches', 'benches', 1.2, 1, [prop('opens', 'benches')]),
      point('scoreboard', 'furniture', 0, 2.8, [prop('sprite', 'scoreboard'), prop('opens', 'scoreboard')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/library.tmj',
    rows: 9,
    rug: carpet(2, 4, 8, 7),
    aisle: () => false,
    windows: { right: [10], left: [1, 7] },
    objects: () => [
      ...Array.from({ length: 6 }, (_, i) =>
        point(`shelves ${i + 1}`, 'furniture', 0.7 + i * 1.05 + (i < 3 ? 0 : 0.3), 0, [prop('sprite', 'shelves'), prop('opens', i < 3 ? 'playbooks' : 'notes')])
      ),
      point('playbooks', 'playbooks', 0.7, 0, [prop('opens', 'playbooks')]),
      point('notes', 'notes', 4.15, 0, [prop('opens', 'notes')]),
      point('lessons', 'furniture', 0, 2.8, [prop('sprite', 'lessons'), prop('opens', 'lessons')]),
      point('desk', 'furniture', 4.6, 4.6, [prop('sprite', 'desk')]),
      point('seat', 'seat', 4.6 + SEAT.x, 4.6 + SEAT.y, [prop('sprite', 'chair'), prop('facing', 'ne')]),
      point('sofa', 'furniture', 0.6, 6, [prop('sprite', 'sofa-se')]),
      point('low table', 'furniture', 2.2, 6.6, [prop('sprite', 'low-table')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/roof.tmj',
    rows: 9,
    rug: carpet(1, 2, 5, 6),
    aisle: (x, y) => (x + y) % 2 === 0,
    outside: true,
    objects: () => [
      point('planter', 'furniture', 3.1, 0.2, [prop('sprite', 'planter')]),
      point('telescope', 'furniture', 6.5, 0.5, [prop('sprite', 'telescope')]),
      point('bench', 'furniture', 2.8, 2.6, [prop('sprite', 'garden-bench-sw')]),
      point('bench', 'furniture', 1.4, 3.8, [prop('sprite', 'garden-bench-se')]),
      point('parasol', 'furniture', 7.9, 4.2, [prop('sprite', 'parasol')]),
      point('planter', 'furniture', 3.4, 8.2, [prop('sprite', 'planter')]),
      point('lantern', 'furniture', 1.6, 2.7, [prop('sprite', 'lantern')]),
      point('lantern', 'furniture', 10.8, 6.4, [prop('sprite', 'lantern')]),
      point('plant', 'furniture', 0.2, 0.3, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 0.2, 8.1, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 8.1, [prop('sprite', 'plant')]),
      // The best places first
      place('worker', 3.3, 3.1, 'sw', 'sit'),
      place('worker', 1.9, 4.4, 'se', 'sit'),
      place('worker', 6.8, 1.6, 'ne'),
      place('worker', 7.6, 5.7, 'se', 'mug'),
      place('worker', 4.2, 3.1, 'sw', 'sit'),
      place('worker', 1.9, 5.3, 'se', 'sit'),
      place('worker', 9.5, 5.2, 'sw', 'mug'),
      place('worker', 2.2, 0.6, 'ne'),
      place('worker', 0.6, 6.8, 'nw'),
      ...[
        [5.6, 6.9],
        [10.2, 3.2],
        [9.4, 7.4],
        [7.2, 7.8],
      ].map(([x, y], i) => place('worker', x!, y!, i % 2 === 0 ? 'se' : 'sw', 'mug')),
      ...ELEVATOR,
    ],
  },
  {
    file: 'maps/lounge.tmj',
    rows: 9,
    rug: carpet(1, 3, 8, 6),
    aisle: () => false,
    objects: () => [
      point('plant', 'furniture', 0.2, 0.3, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
      point('plant', 'furniture', 0.2, 8.1, [prop('sprite', 'plant')]),
      point('arcade cabinet', 'furniture', 1.3, 0.15, [prop('sprite', 'arcade')]),
      point('arcade cabinet', 'furniture', 2.5, 0.15, [prop('sprite', 'arcade')]),
      point('coffee machine', 'furniture', 4.6, 0.15, [prop('sprite', 'coffee')]),
      ...[0.8, 5.2].flatMap(x => [
        point('sofa', 'furniture', x + 1.2, 2.8, [prop('sprite', 'sofa-sw')]),
        point('sofa', 'furniture', x, 4, [prop('sprite', 'sofa-se')]),
        point('low table', 'furniture', x + 1.6, 4.6, [prop('sprite', 'low-table')]),
      ]),
      // The best places first
      ...[0.8, 5.2].flatMap(x => [
        place('worker', x + 1.7, 3.4, 'sw', 'sit'),
        place('worker', x + 0.6, 4.6, 'se', 'sit'),
      ]),
      place('worker', 1.7, 1.3, 'ne', 'play'),
      place('worker', 5.3, 1.4, 'sw', 'mug'),
      ...[0.8, 5.2].flatMap(x => [
        place('worker', x + 2.6, 3.4, 'sw', 'sit'),
        place('worker', x + 0.6, 5.5, 'se', 'sit'),
      ]),
      place('worker', 2.9, 1.3, 'ne', 'play'),
      ...[
        [6.6, 1.7],
        [9.8, 3.8],
        [10.4, 5.6],
        [3.6, 7.4],
        [5, 7.8],
        [8.4, 7.4],
        [9.6, 7.6],
        [10.2, 2.4],
      ].map(([x, y], i) => place('worker', x!, y!, i % 2 === 0 ? 'sw' : 'se', 'mug')),
      ...ELEVATOR,
    ],
  },
];

function map(plan: Plan, floorCount: number, wallCount: number) {
  const W = 12;
  const H = plan.rows;
  const FLOOR = 1;
  const WALLS = FLOOR + floorCount;
  const floor: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const rug = plan.rug(x, y);
      floor.push(FLOOR + (rug.edge ? 3 : rug.on ? 2 : plan.aisle(x, y) ? 1 : 0));
    }
  }
  const walls = new Array<number>(W * H).fill(0);
  const { right, left } = plan.windows ?? { right: [2, 6, 10], left: Array.from({ length: H }, (_, y) => y).filter(y => y % 3 === 0) };
  for (let x = 1; x < W; x++) walls[x] = WALLS + (right.includes(x) ? 1 : 0);
  for (let y = 1; y < H; y++) walls[y * W] = WALLS + 2 + (left.includes(y) ? 1 : 0);
  walls[0] = WALLS + 4;
  if (plan.outside) {
    for (let x = 1; x < W; x++) walls[x] = x === 8 || x === 9 ? WALLS : WALLS + 5 + (x % 2);
    for (let y = 1; y < H; y++) walls[y * W] = WALLS + 7 + (y % 2);
    walls[0] = WALLS + 9;
  }

  const objects = plan.objects().map((o, i) => ({ id: i + 1, ...o }));

  const tilemap = {
    compressionlevel: -1,
    width: W,
    height: H,
    infinite: false,
    orientation: 'isometric',
    renderorder: 'right-down',
    tiledversion: '1.11.2',
    tilewidth: TW,
    tileheight: TH,
    type: 'map',
    version: '1.10',
    nextlayerid: 4,
    nextobjectid: objects.length + 1,
    layers: [
      { id: 1, name: 'floor', type: 'tilelayer', width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data: floor },
      { id: 2, name: 'walls', type: 'tilelayer', width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data: walls },
      { id: 3, name: 'objects', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects },
    ],
    tilesets: [
      { firstgid: FLOOR, name: 'floor', image: '../tiles/floor.png', imagewidth: TW * floorCount, imageheight: TH, tilewidth: TW, tileheight: TH, tilecount: floorCount, columns: floorCount, margin: 0, spacing: 0 },
      { firstgid: WALLS, name: 'walls', image: '../tiles/walls.png', imagewidth: TW * wallCount, imageheight: WALL_TILE_H, tilewidth: TW, tileheight: WALL_TILE_H, tilecount: wallCount, columns: wallCount, margin: 0, spacing: 0 },
    ],
  };
  save(plan.file, JSON.stringify(tilemap, null, 1));
}

const floors = floorTiles();
const walls = wallTiles();
atlas('furniture', [...FURNITURE, ...MARKER_PIECES]);
atlas('building', BUILDING, BW);
worker();
for (const plan of PLANS) map(plan, floors, walls);
