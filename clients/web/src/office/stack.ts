/**
 * The whole building on screen: where each floor of the stack is drawn. In
 * art pixels, from the building's art (scripts/office-art.ts). Pure.
 */

import type { Access, Floor } from './model';

/** How high a floor is. */
export const STOREY = 22;
/** The building's size in tiles of 32x16: along its left face, and its right. */
export const FRONT = 7;
export const SIDE = 4;
/** Windows per floor: on the left face, and on the right beside the elevator. */
export const WINDOWS = FRONT + SIDE - 1;
/** Room above the roof's floor for what stands on it, and below the lowest floor's back corner for the ground. */
export const ABOVE = 20;
export const BELOW = 140;

export interface Stack {
  /** Where each floor's base is, from the roof down; down is positive, and the street is 0. */
  bases: number[];
  width: number;
  height: number;
  /** The top of all that is drawn. */
  top: number;
}

/** `floors` from the roof down, of which the last `basement` are below the street. */
export function stack(floors: number, basement: number): Stack {
  const bases = Array.from({ length: floors }, (_, i) => (i + 1 + basement - floors) * STOREY);
  const roof = (bases[0] ?? 0) - ABOVE;
  return { bases, width: (FRONT + SIDE) * 16, height: (bases.at(-1) ?? 0) + BELOW - roof, top: roof };
}

/** What a lit window shows of who is behind it. */
export type Light = 'working' | 'waiting' | 'paused' | 'idle';

/** A floor as the stack draws it. */
export interface Storey {
  id: string;
  look: 'roof' | 'storey' | 'lobby' | 'basement';
  access: Access;
  /** One per person, as far as there are windows. */
  lights: Light[];
}

function lightOf(status: string): Light {
  if (status === 'working' || status === 'waiting') return status;
  return status === 'paused' || status === 'stopped' ? 'paused' : 'idle';
}

export function storeyOf(floor: Floor): Storey {
  return {
    id: floor.id,
    look:
      floor.kind === 'roof' || floor.kind === 'lobby' ? floor.kind : floor.part === 'basement' ? 'basement' : 'storey',
    access: floor.access,
    // Those at work first, so a full floor doesn't hide them
    lights: floor.people
      .map(p => lightOf(p.status))
      .sort((a, b) => LIGHTS.indexOf(a) - LIGHTS.indexOf(b))
      .slice(0, WINDOWS),
  };
}
const LIGHTS: readonly Light[] = ['working', 'waiting', 'paused', 'idle'];
