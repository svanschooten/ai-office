/**
 * What the game is told to show, and what it reports back. It holds no
 * office state of its own (design/GAME.md, "Structure").
 */
import type { ThemeName } from '../palette';
import type { Storey } from '../stack';
import type { Person } from '../model';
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
  map: 'project' | 'room';
  people: readonly Person[];
  /** The person to mark. */
  marked: string | undefined;
}

export type View = BuildingView | FloorView;

/** Where a floor's label goes, in pixels on the stage. */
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
  /** The building was drawn or moved: where its labels go. */
  onLabels: (places: LabelPlace[]) => void;
  onPerson: (id: string) => void;
  /** An object was clicked: what it opens, and its name in the map. */
  onOpen: (opens: string, name: string) => void;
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
  /** Who stands where on each floor visited, as indexes of its places: they keep them. */
  readonly seats: Map<string, ReadonlyMap<string, number>>;
}
