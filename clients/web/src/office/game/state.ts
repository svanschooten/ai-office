/**
 * What the game is told to show, and what it reports back. It holds no
 * office state of its own (design/GAME.md, "Structure").
 */
import type { ThemeName } from '../palette';
import type { Storey } from '../stack';
import type { Person, Work } from '../model';
import type { Seating } from '../seats';
import type { Signs } from '../signs';
import type { Wheel } from '../wheel';

/** The whole building, from outside. */
export interface BuildingView {
  kind: 'building';
  /** From the roof down. */
  storeys: readonly Storey[];
  /** The floor to outline. */
  marked: string | undefined;
}

/** One floor, from inside. */
export interface FloorView {
  kind: 'floor';
  id: string;
  map: 'project' | 'lounge' | 'lobby' | 'penthouse' | 'accounting' | 'hr' | 'archive' | 'engine' | 'lab' | 'library' | 'roof';
  people: readonly Person[];
  /** Who works here and is elsewhere: their desks stay theirs. */
  away: readonly Person[];
  /** The team is at the meeting table, less those who are busy. */
  meeting: boolean;
  /** What its whiteboard and boxes show: nothing on floors without them, or while it isn't known. */
  work: Work | undefined;
  /** What its things show, on the floors without a team. */
  signs: Signs | undefined;
  /** Its lights are out. */
  dark: boolean;
  /** The person to mark. */
  marked: string | undefined;
}

export type View = BuildingView | FloorView;

/** Where the label of a floor or a person goes, in pixels on the stage. */
export interface LabelPlace {
  id: string;
  x: number;
  y: number;
}

export interface Reports {
  /** A floor of the building was clicked. */
  onFloor: (id: string) => void;
  /** The pointer is over a floor of the building, or over none. */
  onHover: (id: string | undefined) => void;
  /** The building or the floor was drawn or moved: where the labels of its floors or people go. */
  onLabels: (places: LabelPlace[]) => void;
  onPerson: (id: string) => void;
  /** The pointer is over a person, or over something on the wall, by what that opens; or over none. */
  onPoint: (id: string | undefined) => void;
  /** An object was clicked: what it opens, as its map says. */
  onOpen: (opens: string) => void;
  /** Someone came to someone else, or said it from where they are. */
  onSay: (id: string, text: string, message: string | undefined) => void;
  /** Someone got another place: who has which on the floors visited. */
  onSeats: (seats: ReadonlyMap<string, Seating>) => void;
  /** The wheel asks for the next floor, up or down. */
  onStep: (up: boolean) => void;
  /** Zoomed all the way out of a floor. */
  onOut: () => void;
  onFail: (message: string) => void;
}

export interface GameState {
  theme: ThemeName;
  /** Figures stand still, for `prefers-reduced-motion`. */
  still: boolean;
  view: View;
  readonly report: Reports;
  readonly wheel: Wheel;
  /** Who has which place on each floor: they keep them. */
  readonly seats: Map<string, Seating>;
}
