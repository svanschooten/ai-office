/**
 * Ways across a floor, around its furniture. Pure. People walk along the
 * grid, on cells of half a tile, and rather straight on than in a zigzag.
 */
import type { Footprint, Point } from './iso';

/** Cells per tile, each way. */
const CELLS = 2;
/** How far from furniture people stay, in tiles. */
const CLEAR = 0.15;
/** What a turn costs, in steps. */
const TURN = 1.5;

const WAYS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

export class Walkable {
  private readonly w: number;
  private readonly h: number;
  private readonly free: boolean[];

  /** A floor of `width` by `height` tiles with these things on it. */
  constructor(width: number, height: number, things: readonly Footprint[]) {
    this.w = width * CELLS;
    this.h = height * CELLS;
    this.free = Array.from({ length: this.w * this.h }, (_, i) => {
      const { x, y } = this.middle(i);
      return !things.some(
        t => x > t.x - CLEAR && x < t.x + t.w + CLEAR && y > t.y - CLEAR && y < t.y + t.d + CLEAR
      );
    });
  }

  private middle(cell: number): Point {
    return { x: ((cell % this.w) + 0.5) / CELLS, y: (Math.floor(cell / this.w) + 0.5) / CELLS };
  }

  /** The free cell nearest to a point, at least `off` tiles away; -1 when there is none. */
  private nearest(to: Point, off = 0): number {
    let best = -1;
    let least = Infinity;
    this.free.forEach((free, cell) => {
      const { x, y } = this.middle(cell);
      const far = Math.hypot(x - to.x, y - to.y);
      if (!free || far < off || far >= least) return;
      best = cell;
      least = far;
    });
    return best;
  }

  /** Where to stand to talk to someone at a place. */
  beside(place: Point): Point | undefined {
    const cell = this.nearest(place, 0.5);
    return cell === -1 ? undefined : this.middle(cell);
  }

  /**
   * The corners of the way between two points, both included. They may be
   * in the furniture, as a chair is: the way begins and ends beside it.
   * Undefined when there is none.
   */
  path(from: Point, to: Point): Point[] | undefined {
    const start = this.nearest(from);
    const end = this.nearest(to);
    if (start === -1 || end === -1) return undefined;
    // By cell and the way it was come to, as a turn costs something
    const states = this.free.length * WAYS.length;
    const cost = new Float64Array(states).fill(Infinity);
    const came = new Int32Array(states).fill(-1);
    const open = new Set<number>();
    WAYS.forEach((_, way) => {
      cost[start * WAYS.length + way] = 0;
      open.add(start * WAYS.length + way);
    });
    let at = -1;
    while (open.size > 0) {
      at = -1;
      for (const s of open) if (at === -1 || cost[s]! < cost[at]!) at = s;
      open.delete(at);
      const cell = Math.floor(at / WAYS.length);
      if (cell === end) break;
      const x = cell % this.w;
      const y = Math.floor(cell / this.w);
      WAYS.forEach(([dx, dy], way) => {
        const [nx, ny] = [x + dx, y + dy];
        if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h || !this.free[ny * this.w + nx]) return;
        const next = (ny * this.w + nx) * WAYS.length + way;
        const total = cost[at]! + 1 + (way === at % WAYS.length ? 0 : TURN);
        if (total >= cost[next]!) return;
        cost[next] = total;
        came[next] = at;
        open.add(next);
      });
      at = -1;
    }
    if (at === -1) return undefined;
    const points: Point[] = [to];
    for (let s = at; s !== -1; s = came[s]!) points.unshift(this.middle(Math.floor(s / WAYS.length)));
    points.unshift(from);
    return corners(points);
  }
}

/** Without the points a straight line passes anyway. */
function corners(points: readonly Point[]): Point[] {
  return points.filter((p, i) => {
    const [a, b] = [points[i - 1], points[i + 1]];
    if (a === undefined || b === undefined) return true;
    return Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-9;
  });
}
