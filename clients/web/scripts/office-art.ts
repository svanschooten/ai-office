/**
 * Placeholder art for the office building (design/GAME.md, "Art"): drawn in
 * code, in key colors, until a pack is chosen. Writes to public/office/:
 *
 *   tiles/floor.png, tiles/walls.png   Tiled tilesets, 2:1 isometric, 64x32
 *   sprites/furniture.png + .json      an atlas; `anchor` is the footprint's
 *                                      top corner
 *   chars/worker.png + .json           Aseprite export (hash, frame tags)
 *   maps/project.tmj                   a project floor, as Tiled saves it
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

const M = (m: Material, shade: number) => materialKey(m, shade);
const B = (p: BodyPart, shade: number) => bodyKey(p, shade);

// ------------------------------------------------- Isometric projection

/** Tile space (x, y) and height z in pixels, to image pixels. */
const iso =
  (ox: number, oy: number) =>
  (x: number, y: number, z = 0): Pt => [ox + (x - y) * (TW / 2), oy + (x + y) * (TH / 2) - z];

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

function wallTiles() {
  const kinds: Array<{ right?: boolean; left?: boolean; win?: boolean }> = [
    { right: true },
    { right: true, win: true },
    { left: true },
    { left: true, win: true },
    { right: true, left: true },
  ];
  const img = image(TW * kinds.length, WALL_TILE_H);
  kinds.forEach((k, i) => {
    const tile = image(TW, WALL_TILE_H);
    const P = iso(TW / 2, WALL_TILE_H - TH);
    if (k.left) wallFace(tile, P, 'left', k.win === true, 31 + i);
    if (k.right) wallFace(tile, P, 'right', k.win === true, 17 + i);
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

const FURNITURE: Piece[] = [
  {
    name: 'desk',
    footprint: { w: 2, d: 0.9 },
    // Two tiles along x; the screen faces +y, where its worker sits
    draw: (img, P) => {
      for (const [lx, ly] of [[0.08, 0.1], [1.84, 0.1], [0.08, 0.78], [1.84, 0.78]] as const) {
        box(img, P, lx, ly, 0, 0.08, 0.08, 15, { top: 'metal' });
      }
      box(img, P, 0.05, 0.05, 0, 1.9, 0.06, 13, { top: 'wood' });
      box(img, P, 0, 0, 15, 2, 0.9, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
      for (const sx of [0.25, 1.15]) {
        box(img, P, sx + 0.25, 0.12, 18, 0.1, 0.08, 6, { top: 'metal' });
        box(img, P, sx, 0.08, 24, 0.6, 0.08, 18, { top: 'metal' });
        // The screen, on the face toward the worker
        const s = (u: number, z: number) => P(sx + 0.04 + u * 0.52, 0.16, 26 + z);
        poly(img, [s(0, 0), s(1, 0), s(1, 14), s(0, 14)], M('screen', 1));
        for (let row = 0; row < 4; row++) {
          line(img, s(0.12, 11 - row * 3), s(0.12 + 0.2 + ((row * 37) % 50) / 100, 11 - row * 3), M('screen', 3));
        }
      }
      box(img, P, 0.7, 0.45, 18, 0.5, 0.18, 1, { top: 'metal' });
    },
  },
  {
    name: 'chair',
    footprint: { w: 0.5, d: 0.5 },
    draw: (img, P) => {
      box(img, P, 0.22, 0.22, 0, 0.06, 0.06, 7, { top: 'metal' });
      box(img, P, 0, 0, 7, 0.5, 0.5, 3, { top: 'metal', edge: true });
      box(img, P, 0, 0.42, 10, 0.5, 0.08, 14, { top: 'metal' });
    },
  },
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
      const r = random(11);
      for (let col = 0; col < 3; col++) {
        for (let k = 0; k < 4; k++) {
          const t = 0.2 + col * 0.95 + (k % 2) * 0.32;
          const z = 70 - Math.floor(k / 2) * 18 - (col === 2 ? 8 : 0);
          poly(img, [w(t, z - 10), w(t + 0.26, z - 10), w(t + 0.26, z), w(t, z)], M('note', Math.floor(r() * 3)));
        }
      }
      line(img, w(0.45, 64), w(1.3, 46), M('note', 3));
      line(img, w(1.4, 64), w(2.3, 56), M('note', 3));
    },
  },
  {
    name: 'boxes',
    footprint: { w: 1, d: 0.6 },
    draw: (img, P) => {
      box(img, P, 0.05, 0.05, 0, 0.5, 0.5, 12, { top: 'wood', edge: true });
      box(img, P, 0.55, 0.15, 0, 0.4, 0.4, 10, { top: 'wood', edge: true });
      box(img, P, 0.15, 0.12, 12, 0.42, 0.42, 10, { top: 'wood', edge: true });
    },
  },
  {
    name: 'table',
    footprint: { w: 2, d: 2 },
    // Two by two, for meetings
    draw: (img, P) => {
      box(img, P, 0.9, 0.9, 0, 0.2, 0.2, 14, { top: 'metal' });
      box(img, P, 0.1, 0.1, 14, 1.8, 1.8, 3, { top: 'deskTop', left: 'wood', right: 'wood', edge: true });
    },
  },
];

function furniture() {
  const pad = 200;
  const crops = FURNITURE.map(piece => {
    const img = image(pad * 2, pad * 2);
    piece.draw(img, iso(pad, pad));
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
  save('sprites/furniture.png', png(sheet));
  save(
    'sprites/furniture.json',
    JSON.stringify({ frames, meta: { image: 'furniture.png', format: 'RGBA8888', size: { w: sheet.w, h: sheet.h }, scale: '1' } }, null, 1)
  );
}

// ---------------------------------------------------------- Characters

const FW = 32;
const FH = 64;

/** One frame: `back` is seen from behind; `step` 0-3 is the walk cycle. */
function figure(back: boolean, step: number | null): Img {
  const img = image(FW, FH);
  const swing = step === null ? 0 : [0, 2, 0, -2][step]!;
  const bob = step === 1 || step === 3 ? -1 : 0;
  const y0 = 8 + bob;
  // Legs, then shoes; the leg in front reaches further down the frame
  const leg = (x: number, reach: number) => {
    rect(img, x, y0 + 36, 4, 14 + reach, B('trousers', 1));
    rect(img, x, y0 + 36, 1, 14 + reach, B('trousers', 2));
    rect(img, x - (back ? 0 : 0), y0 + 50 + reach, 5, 3, B('shoes', 1));
  };
  leg(11, swing > 0 ? 1 : swing < 0 ? -1 : 0);
  leg(17, swing < 0 ? 1 : swing > 0 ? -1 : 0);
  // Torso
  rect(img, 9, y0 + 19, 14, 18, B('shirt', 2));
  rect(img, 9, y0 + 19, 2, 18, B('shirt', 3));
  rect(img, 20, y0 + 19, 3, 18, B('shirt', 1));
  rect(img, 9, y0 + 35, 14, 2, B('shirt', 0));
  // Arms swing against the legs
  rect(img, 6, y0 + 20 - swing, 3, 13, B('shirt', 1));
  rect(img, 6, y0 + 33 - swing, 3, 3, B('skin', 2));
  rect(img, 23, y0 + 20 + swing, 3, 13, B('shirt', 0));
  rect(img, 23, y0 + 33 + swing, 3, 3, B('skin', 1));
  // Neck and head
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
  // A dark outline keeps figures readable on any floor
  const out = image(FW, FH);
  for (let y = 0; y < FH; y++) {
    for (let x = 0; x < FW; x++) {
      if (opaque(img, x, y)) continue;
      if (opaque(img, x - 1, y) || opaque(img, x + 1, y) || opaque(img, x, y - 1) || opaque(img, x, y + 1)) {
        set(out, x, y, [11, 13, 18]);
      }
    }
  }
  blit(out, img, 0, 0);
  return out;
}

function worker() {
  const frames: Array<{ tag: string; img: Img }> = [];
  for (const [tag, back] of [['walk-se', false], ['walk-ne', true]] as const) {
    for (let s = 0; s < 4; s++) frames.push({ tag, img: figure(back, s) });
  }
  frames.push({ tag: 'idle-se', img: figure(false, null) });
  frames.push({ tag: 'idle-ne', img: figure(true, null) });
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
              duration: f.tag.startsWith('walk') ? 160 : 1000,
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

function map(floorCount: number, wallCount: number) {
  const W = 12;
  const H = 9;
  const FLOOR = 1;
  const WALLS = FLOOR + floorCount;
  const floor: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // A rug under the meeting table, an aisle between the desks
      const rug = x >= 8 && x <= 10 && y >= 5 && y <= 7;
      const rugEdge = rug && (x === 10 || y === 7);
      floor.push(FLOOR + (rugEdge ? 3 : rug ? 2 : y === 4 || x === 7 ? 1 : 0));
    }
  }
  const walls = new Array<number>(W * H).fill(0);
  for (let x = 1; x < W; x++) walls[x] = WALLS + ([2, 6, 10].includes(x) ? 1 : 0);
  for (let y = 1; y < H; y++) walls[y * W] = WALLS + 2 + ([3, 6].includes(y) ? 1 : 0);
  walls[0] = WALLS + 4;

  let id = 1;
  const prop = (name: string, value: string | number) => ({ name, type: typeof value === 'number' ? 'int' : 'string', value });
  // Tiled stores isometric object positions in tile-height units on both axes
  const point = (name: string, type: string, tx: number, ty: number, props: Array<ReturnType<typeof prop>> = []) => ({
    id: id++,
    name,
    type,
    x: tx * TH,
    y: ty * TH,
    width: 0,
    height: 0,
    rotation: 0,
    visible: true,
    point: true,
    properties: props,
  });
  const route = (name: string, pts: Array<[number, number]>, outfit: number) => ({
    id: id++,
    name,
    type: 'route',
    x: pts[0]![0] * TH,
    y: pts[0]![1] * TH,
    width: 0,
    height: 0,
    rotation: 0,
    visible: true,
    polyline: pts.map(([x, y]) => ({ x: (x - pts[0]![0]) * TH, y: (y - pts[0]![1]) * TH })),
    properties: [prop('outfit', outfit)],
  });
  const objects = [
    point('whiteboard', 'furniture', 3, 0, [prop('sprite', 'whiteboard'), prop('opens', 'whiteboard')]),
    point('post box', 'furniture', 0.2, 6.2, [prop('sprite', 'postbox'), prop('opens', 'postbox')]),
    point('plant', 'furniture', 0.2, 0.3, [prop('sprite', 'plant')]),
    point('plant', 'furniture', 11.1, 0.2, [prop('sprite', 'plant')]),
    point('boxes', 'furniture', 0.3, 8.1, [prop('sprite', 'boxes'), prop('opens', 'boxes')]),
    point('meeting table', 'furniture', 8.5, 5.5, [prop('sprite', 'table'), prop('opens', 'plan')]),
    ...[
      [2, 2],
      [4.5, 2],
      [2, 6],
      [4.5, 6],
    ].flatMap(([x, y], i) => [
      point(`desk ${i + 1}`, 'furniture', x!, y!, [prop('sprite', 'desk'), prop('opens', 'desk')]),
      point(`seat ${i * 2 + 1}`, 'seat', x! + 0.5, y! + 1.25, [prop('sprite', 'chair')]),
      point(`seat ${i * 2 + 2}`, 'seat', x! + 1.4, y! + 1.25, [prop('sprite', 'chair')]),
    ]),
    route('walk to the whiteboard', [[1.5, 4.5], [7.5, 4.5], [7.5, 1.5], [3.5, 1.5], [3.5, 4.5], [1.5, 4.5]], 0),
    route('round the meeting table', [[7.5, 4.5], [11.2, 4.5], [11.2, 8.4], [7.5, 8.4], [7.5, 4.5]], 1),
    route('to the post box', [[1.5, 4.6], [1.5, 8.4], [6.8, 8.4], [6.8, 4.6], [1.5, 4.6]], 2),
  ];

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
    nextobjectid: id,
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
  save('maps/project.tmj', JSON.stringify(tilemap, null, 1));
}

const floors = floorTiles();
const walls = wallTiles();
furniture();
worker();
map(floors, walls);
