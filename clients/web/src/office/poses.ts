/**
 * How someone's state looks on their floor (design/GAME.md, "Workers"):
 * told apart by pose and marker, not by color alone. Pure.
 */
import type { Facing } from './iso';
import type { Person } from './model';
import type { Place } from './seats';

/** Over someone's head; each is a frame `mark-<name>` of the furniture atlas. */
export const MARKERS = ['working', 'reply', 'capacity', 'paused', 'idle', 'hired'] as const;
export type Marker = (typeof MARKERS)[number];

export interface Pose {
  /** The animation, less the direction it is drawn in (`sprite` in iso.ts). */
  action: 'idle' | 'raise' | 'write' | 'sit' | 'type' | 'hand' | 'mug';
  facing: Facing;
  /** The screen at their desk is on. */
  screen: boolean;
  marker: Marker | undefined;
}

const AWAY: Record<Facing, Facing> = { ne: 'sw', sw: 'ne', nw: 'se', se: 'nw' };

function markerOf({ status, waitReason }: Person): Marker | undefined {
  if (status === 'waiting') return waitReason === 'reply' ? 'reply' : 'capacity';
  return MARKERS.find(m => m === status);
}

export function poseOf(person: Person, place: Pick<Place, 'kind' | 'facing' | 'seated' | 'rest'>): Pose {
  const { status } = person;
  const working = status === 'working';
  const marker = markerOf(person);
  const { facing } = place;
  if (place.seated) {
    if (working) return { action: 'type', facing, screen: true, marker };
    if (status === 'waiting') return { action: 'hand', facing, screen: false, marker };
    // The chair turned away from the desk
    return { action: 'sit', facing: status === 'paused' ? AWAY[facing] : facing, screen: false, marker };
  }
  // On a sofa, whatever their state; the rest is for who has nothing to do
  if (place.rest === 'sit') return { action: 'sit', facing, screen: false, marker };
  if (place.rest !== undefined && status === 'idle') {
    // Both hands on the buttons look like writing on a board
    return { action: place.rest === 'play' ? 'write' : 'mug', facing, screen: false, marker };
  }
  // A manager at work writes on the board behind them
  if (working && place.kind === 'manager') return { action: 'write', facing: AWAY[facing], screen: false, marker };
  return { action: status === 'waiting' ? 'raise' : 'idle', facing, screen: false, marker };
}
