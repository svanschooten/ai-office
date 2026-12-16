/**
 * What the things in the lobby and the penthouse show of the office: how
 * full the tray is, whether a lamp is on. Pure.
 */
export interface Signs {
  /** Things that wait for the user: paper in the tray. */
  tray: number;
  /** The CEO is thinking: its lamp is on. */
  thinking: boolean;
  /** There is a note at the reception. */
  note: boolean;
  /** Messages that could not be delivered and were not looked at, in the bin. */
  undeliverable: number;
  /** Completed projects, with a plaque each. */
  plaques: number;
}

/** How many plaques hang on the wall, at most. */
export const PLAQUES = 10;

/** The frame of each thing that changes, by the frame its map names. */
export function framesOf(signs: Signs | undefined): ReadonlyMap<string, string> {
  const { tray = 0, thinking = false, note = false, undeliverable = 0 } = signs ?? {};
  return new Map([
    ['tray', tray === 0 ? 'tray' : `tray-${tray === 1 ? 1 : tray < 5 ? 2 : 3}`],
    ['lamp', thinking ? 'lamp-on' : 'lamp'],
    ['reception', note ? 'reception-note' : 'reception'],
    ['bin', undeliverable > 0 ? 'bin-full' : 'bin'],
  ]);
}
