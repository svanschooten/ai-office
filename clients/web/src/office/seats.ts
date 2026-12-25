/**
 * Who sits or stands where on a floor. Pure. Places come from the floor's
 * map; each browser remembers who has which, so that a worker is at the
 * same desk tomorrow.
 */
import type { Facing, Point } from './iso';
import type { Person } from './model';

export interface Place extends Point {
  /** `manager`: by the whiteboard, for project managers. */
  kind: 'manager' | 'worker';
  facing: Facing;
  /** On a chair at a desk; its middle is the place. */
  seated: boolean;
  /** What someone idle does here, in the lounge or on the roof. */
  rest?: 'sit' | 'mug' | 'play' | undefined;
}

/** Who has which place on a floor, as indexes of its places. */
export type Seating = ReadonlyMap<string, number>;

/** Places by the whiteboard, the first ones of a project's map. */
export const BOARD_PLACES = 3;
/**
 * A project floor's maps, by how many desks they have. Each is the one
 * before with another row of desks, so a team can grow without anyone
 * moving.
 */
export const PROJECT_MAPS = [
  { map: 'project', desks: 10 },
  { map: 'project-16', desks: 16 },
  { map: 'project-22', desks: 22 },
] as const;
export type ProjectMap = (typeof PROJECT_MAPS)[number]['map'];

/** The smallest map with a desk for everyone, and with the desks they had `before`. */
export function projectMap(people: readonly Person[], before: Seating = new Map()): ProjectMap {
  // A manager who got a desk keeps it, also when there is room by the whiteboard
  const standing = people.filter(p => p.role === 'project_manager' && (before.get(p.id) ?? 0) < BOARD_PLACES).length;
  const desks = people.length - Math.min(standing, BOARD_PLACES);
  const last = Math.max(-1, ...people.map(p => before.get(p.id) ?? -1));
  const need = Math.max(desks, last + 1 - BOARD_PLACES);
  return (PROJECT_MAPS.find(m => m.desks >= need) ?? PROJECT_MAPS.at(-1)!).map;
}

/**
 * A place for each person, as an index in `places`. Whoever had one
 * `before` keeps it, so that nobody moves when someone comes or goes. The
 * others, in the order hired, sit as near as can be to those of their
 * workstream, and the first of one in the emptiest row. Managers stand by
 * the whiteboard while there is room. People beyond the last place get
 * none: the list beside the floor has everyone.
 */
export function placePeople(
  people: readonly Person[],
  places: readonly Place[],
  before: Seating = new Map()
): Map<string, number> {
  const placed = new Map<string, number>();
  const free = new Set(places.keys());
  const take = (id: string, place: number | undefined) => {
    if (place === undefined || !free.delete(place)) return;
    placed.set(id, place);
  };
  const manages = (p: Person) => p.role === 'project_manager';
  for (const person of people) {
    const place = before.get(person.id);
    // A worker by the whiteboard was its manager, or the map has changed
    if (place !== undefined && (manages(person) || places[place]?.kind === 'worker')) take(person.id, place);
  }

  const streams = new Map(people.filter(p => !manages(p)).map(p => [p.id, p.workstream]));
  const near = (person: Person): number | undefined => {
    const desks = [...free].filter(i => places[i]!.kind === 'worker');
    const taken = [...placed].filter(([, i]) => places[i]!.kind === 'worker');
    const mates = taken.filter(([id]) => streams.has(id) && streams.get(id) === person.workstream);
    const cost = (i: number) => {
      const { x, y } = places[i]!;
      return mates.length > 0
        ? Math.min(...mates.map(([, m]) => Math.hypot(places[m]!.x - x, places[m]!.y - y)))
        : taken.filter(([, t]) => places[t]!.y === y).length;
    };
    return desks.reduce<number | undefined>(
      (best, i) => (best === undefined || cost(i) < cost(best) ? i : best),
      undefined
    );
  };
  for (const person of people) {
    if (placed.has(person.id)) continue;
    const board = manages(person) ? [...free].find(i => places[i]!.kind === 'manager') : undefined;
    take(person.id, board ?? near(person));
  }
  return placed;
}

/** Everyone's places by floor, as this browser remembers them; none when it holds something else. */
export function readSeats(text: string | null): Map<string, Seating> {
  let saved: unknown;
  try {
    saved = JSON.parse(text ?? '{}');
  } catch {
    saved = {};
  }
  const entries = (value: unknown) => (typeof value === 'object' && value !== null ? Object.entries(value) : []);
  return new Map(
    entries(saved).map(([floor, seats]) => [
      floor,
      new Map(entries(seats).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) >= 0)),
    ])
  );
}

/** For `readSeats`, with the floors that are still there. */
export function writeSeats(seats: ReadonlyMap<string, Seating>, floors: readonly string[]): string {
  const kept = [...seats].filter(([floor, placed]) => floors.includes(floor) && placed.size > 0);
  return JSON.stringify(Object.fromEntries(kept.map(([floor, placed]) => [floor, Object.fromEntries(placed)])));
}

/** A number for someone, the same one every time. */
export function hashOf(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/** One of `count` outfits for someone. */
export const outfitOf = (id: string, count: number): number => hashOf(id) % count;
