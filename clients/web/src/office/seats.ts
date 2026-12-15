/**
 * Who stands where on a floor. Pure. Places come from the floor's map,
 * and are kept while the building is open; remembering them per browser
 * comes with the project floor (design/GAME.md, step 4).
 */
import type { Facing, Point } from './iso';
import type { Person } from './model';

export interface Place extends Point {
  /** `manager`: by the whiteboard, for project managers. */
  kind: 'manager' | 'worker';
  facing: Facing;
}

/**
 * A place for each person, as an index in `places`. Whoever had one
 * `before` keeps it, so that nobody moves when someone comes or goes; the
 * others take what is free, in the order hired. Managers stand by the
 * whiteboard while there is room. People beyond the last place get none:
 * the list beside the floor has everyone.
 */
export function placePeople(
  people: readonly Person[],
  places: readonly Place[],
  before: ReadonlyMap<string, number> = new Map()
): Map<string, number> {
  const placed = new Map<string, number>();
  const free = new Set(places.keys());
  for (const { id } of people) {
    const place = before.get(id);
    if (place !== undefined && free.delete(place)) placed.set(id, place);
  }
  const take = (kind: Place['kind']) => {
    const place = [...free].find(i => places[i]!.kind === kind);
    if (place !== undefined) free.delete(place);
    return place;
  };
  for (const { id, role } of people) {
    if (placed.has(id)) continue;
    const place = (role === 'project_manager' ? take('manager') : undefined) ?? take('worker');
    if (place !== undefined) placed.set(id, place);
  }
  return placed;
}

/** One of `count` outfits for someone, the same one every time. */
export function outfitOf(id: string, count: number): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % count;
}
