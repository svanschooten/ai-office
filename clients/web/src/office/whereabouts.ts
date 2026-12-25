/**
 * Where everyone on a floor belongs, and what they do to be there: walk over,
 * wait in the elevator, or be there at once. Pure; the floor's scene draws it.
 */
import type { Point } from './iso';
import type { Person } from './model';
import type { Place, Seating } from './seats';

/** Between those who come out of the elevator together, in milliseconds. */
export const APART = 800;

/** Who is where on a floor, as far as it matters for where they go next. */
export interface Whereabouts {
  place: Place;
  at: Point;
  trip: { to: 'place' | 'out' | 'visit' | 'pass'; wait?: number } | undefined;
}

export interface Seats {
  placed: Seating;
  places: readonly Place[];
  /** The places at the meeting table while the team meets; none otherwise. */
  table: readonly Place[];
}

/**
 * The place of each person: their own, or one at the meeting table for who is
 * free. `team` has those on a break too, so that everyone keeps their place at
 * the table, whoever else is there. Who has no place of their own is left out.
 */
export function placesOf(
  people: readonly Person[],
  team: readonly Person[],
  { placed, places, table }: Seats
): Array<{ person: Person; place: Place }> {
  const order = team.map(p => p.id).sort((a, b) => (placed.get(a) ?? Infinity) - (placed.get(b) ?? Infinity));
  return people.flatMap(person => {
    const own = places[placed.get(person.id) ?? -1];
    if (own === undefined) return [];
    const free = person.status === 'idle' || person.status === 'hired';
    return [{ person, place: (free ? table[order.indexOf(person.id)] : undefined) ?? own }];
  });
}

/** Where someone new on the floor is first: where they were on the map `before`, else at the `door`, else at their place. */
export function startOf(place: Place, before: Point | undefined, door: Point | undefined): Point {
  if (before === undefined) return door ?? place;
  // The place itself: they are there already
  return before.x === place.x && before.y === place.y ? place : before;
}

/** What someone does to be at `place`: be there now, set out for it, or go on with what they do. */
export function nextStep({ place: had, at, trip }: Whereabouts, place: Place, still: boolean): 'settle' | 'walk' | 'go on' {
  if (still) return 'settle';
  // Someone on a visit comes back to where they belong by then
  if (trip?.to === 'visit') return 'go on';
  if (had !== place || trip?.to === 'out') return 'walk';
  if (at === place) return 'settle';
  return trip === undefined ? 'walk' : 'go on';
}
