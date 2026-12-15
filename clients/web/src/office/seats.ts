/**
 * Who stands where on a floor. Pure. Places come from the floor's map;
 * remembering them per browser comes with the project floor (design/GAME.md,
 * step 4).
 */
import type { Facing, Point } from './iso';
import type { Person } from './model';

export interface Place extends Point {
  /** `manager`: by the whiteboard, for project managers. */
  kind: 'manager' | 'worker';
  facing: Facing;
}

/**
 * A place for each person, in the order hired, so that a new one moves
 * nobody. Managers stand by the whiteboard while there is room. People
 * beyond the last place get none: the list beside the floor has everyone.
 */
export function placePeople(people: readonly Person[], places: readonly Place[]): Map<string, Place> {
  const board = places.filter(p => p.kind === 'manager');
  const desks = places.filter(p => p.kind === 'worker');
  const placed = new Map<string, Place>();
  for (const person of people) {
    const place = (person.role === 'project_manager' ? board.shift() : undefined) ?? desks.shift();
    if (place !== undefined) placed.set(person.id, place);
  }
  return placed;
}

/** One of `count` outfits for someone, the same one every time. */
export function outfitOf(id: string, count: number): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % count;
}
