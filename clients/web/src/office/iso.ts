/**
 * 2:1 isometric geometry for the building, in tile space: x runs down to
 * the right on screen, y down to the left. Pure, for tests.
 */

export interface Grid {
  tileWidth: number;
  tileHeight: number;
  /** Where tile space's origin, the map's top corner, is on screen. */
  originX: number;
  originY: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A point in tile space (fractions allowed) on screen. */
export function toScreen(grid: Grid, tx: number, ty: number): Point {
  return {
    x: grid.originX + ((tx - ty) * grid.tileWidth) / 2,
    y: grid.originY + ((tx + ty) * grid.tileHeight) / 2,
  };
}

/** Tiled keeps isometric object positions in tile-height units on both axes. */
export function fromTiled(grid: Grid, px: number, py: number): Point {
  return { x: px / grid.tileHeight, y: py / grid.tileHeight };
}

/**
 * Which way a figure walking by (dx, dy) in tile space faces on screen.
 * People walk along the grid, so four directions do.
 */
export type Facing = 'se' | 'sw' | 'ne' | 'nw';

export function facing(dx: number, dy: number): Facing {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'se' : 'nw';
  return dy >= 0 ? 'sw' : 'ne';
}

/** The drawn direction for a facing, and whether to mirror it. */
export function sprite(face: Facing): { drawn: 'se' | 'ne'; flip: boolean } {
  return {
    drawn: face === 'se' || face === 'sw' ? 'se' : 'ne',
    flip: face === 'sw' || face === 'nw',
  };
}

export interface Route {
  points: readonly Point[];
  /** In tiles. */
  length: number;
}

export function route(points: readonly Point[]): Route {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  return { points, length };
}

/** Where on a route a figure is after `distance` tiles, looping around. */
export function along(r: Route, distance: number): Point & { facing: Facing } {
  const first = r.points[0] ?? { x: 0, y: 0 };
  if (r.length === 0 || r.points.length < 2) return { ...first, facing: 'se' };
  let left = ((distance % r.length) + r.length) % r.length;
  for (let i = 1; i < r.points.length; i++) {
    const a = r.points[i - 1]!;
    const b = r.points[i]!;
    const step = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= step || i === r.points.length - 1) {
      const t = step === 0 ? 0 : Math.min(1, left / step);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, facing: facing(b.x - a.x, b.y - a.y) };
    }
    left -= step;
  }
  return { ...first, facing: 'se' };
}

/**
 * The whole zoom for showing `content` in `view`, so pixels stay square: the
 * largest that fits, or one more when that crops no more than `crop` of the
 * content (dragging shows the rest). At least 1.
 */
export function fitZoom(
  viewW: number,
  viewH: number,
  contentW: number,
  contentH: number,
  { max = 4, crop = 0.3 } = {}
): number {
  const exact = Math.min(viewW / contentW, viewH / contentH);
  const fit = Math.floor(exact);
  const zoom = exact * (1 + crop) >= fit + 1 ? fit + 1 : fit;
  return Math.max(1, Math.min(max, zoom));
}
