/**
 * What the things on the floors without a team show of the office: how full
 * the tray is, whether a lamp is on. Pure.
 */
import type { Backend, OfficeStatus, Position, Project, Usage } from '@ai-office/contract';
import { faultOf } from '@/lib/backends';
import { projectLevel, shareOf, tightest, type Level } from '@/lib/budget';
import { projectName, type Person } from './model';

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
  /** One per project, on the wall in accounting. */
  meters?: readonly Meter[];
  /** One per position, in the cabinets of HR. */
  drawers?: readonly Hung[];
  /** One per archived project, on the shelves of the archive. */
  crates?: readonly Hung[];
  /** One per backend, in the engine room. */
  racks?: readonly Hung[];
  /** A tool still needs setting up: a card on the workbench. */
  unready?: boolean;
  /** Open staff requests: cards on the pinboard. */
  requests?: number;
}

/** Something in a row on a wall. */
export interface Hung {
  /** What a click on it opens, as the map's objects say it. */
  opens: string;
  name: string;
  /** Its frame in the art. */
  frame: string;
}

/** How much of its budget a project used. */
export interface Meter extends Hung {
  project: string;
  level: Level;
}

/** What hangs on a wall in rows: distances in tiles along it, and in pixels up and down. */
export const ROWS = {
  plaques: { across: 5, apart: 0.72, high: 74, drop: 24, most: 10 },
  meters: { across: 5, apart: 1.35, high: 82, drop: 38, most: 10 },
  // Six cabinets of four
  drawers: { across: 6, apart: 1.05, high: 70, drop: 17, most: 24 },
  // Three shelves of six
  crates: { across: 6, apart: 1.05, high: 53, drop: 24, most: 18 },
  racks: { across: 6, apart: 1.15, high: 3, drop: 0, most: 6 },
} as const;
export type Row = keyof typeof ROWS;

/** The things in such rows, and what each opens, if not what the wall does. */
export const hungOn = (row: Row, signs: Signs | undefined): ReadonlyArray<{ frame: string; opens?: string }> =>
  row === 'plaques'
    ? Array.from({ length: Math.min(signs?.plaques ?? 0, ROWS.plaques.most) }, () => ({ frame: 'plaque' }))
    : (signs?.[row] ?? []).map(({ frame, opens }) => ({ frame, opens }));

/** As many as fit, in their order; when not all do, those that matter most stay. */
function fitting<T extends Hung>(row: Row, all: readonly T[], matters: (one: T) => boolean): T[] {
  const kept = new Set([...all.filter(matters), ...all.filter(one => !matters(one))].slice(0, ROWS[row].most));
  return all.filter(one => kept.has(one));
}

const LIT = 4;
export const METER_FRAMES = ['meter', ...Array.from({ length: LIT }, (_, i) => `meter-ok-${i}`), 'meter-near', 'meter-full'];

/** The meters on the wall. When not all fit, those that run out stay. */
export function metersOf(projects: readonly Project[], usages: ReadonlyMap<string, Usage>): Meter[] {
  const meters = projects.map((project): Meter => {
    const usage = usages.get(project.id);
    const level = projectLevel(usage, project);
    const spend = tightest(usage?.budget?.spent ?? []);
    const lit = spend === undefined ? 0 : Math.min(LIT - 1, Math.floor(shareOf(spend) * LIT));
    const frame = level === 'none' ? 'meter' : level === 'ok' ? `meter-ok-${lit}` : `meter-${level}`;
    return { opens: `meters:${project.id}`, project: project.id, name: projectName(project), level, frame };
  });
  return fitting('meters', meters, m => m.level === 'near' || m.level === 'full');
}

export const DRAWER_FRAMES = ['drawer', 'drawer-held'];

/** Who holds a position: the CEO has one of its own. */
export const holdersOf = (position: string, people: readonly Person[]): Person[] =>
  people.filter(p => (p.role === 'ceo' ? 'ceo' : p.position) === position);

/** Positions as they are filed: by name. */
export const filed = (positions: Iterable<Position>): Position[] => [...positions].sort((a, b) => a.name.localeCompare(b.name));

/** The drawers: one whose position someone holds is ajar. When not all fit, those stay. */
export function drawersOf(positions: Iterable<Position>, people: readonly Person[]): Hung[] {
  const drawers = filed(positions).map(({ id, name }): Hung => ({
    opens: `drawers:${id}`,
    name,
    frame: holdersOf(id, people).length > 0 ? 'drawer-held' : 'drawer',
  }));
  return fitting('drawers', drawers, d => d.frame === 'drawer-held');
}

/** What is in the archive: the projects last archived first. */
export const archivedOf = (projects: readonly Project[]): Project[] =>
  projects.filter(p => p.status === 'archived').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** Their boxes: when not all fit, the last ones archived. */
export const cratesOf = (projects: readonly Project[]): Hung[] =>
  archivedOf(projects)
    .slice(0, ROWS.crates.most)
    .map(project => ({ opens: `crates:${project.id}`, name: projectName(project), frame: 'crate' }));

export const RACK_FRAMES = ['rack', 'rack-busy', 'rack-down'];

/** The racks: red for a backend that isn't used now, and why. When not all fit, those stay. */
export function racksOf(backends: readonly Backend[], status: OfficeStatus | undefined): Hung[] {
  const racks = backends.map(({ id }): Hung => {
    const fault = faultOf(status, id);
    const busy = (status?.scheduler.backends[id] ?? 0) > 0;
    return {
      opens: `racks:${id}`,
      name: fault === undefined ? id : `${id}: ${fault.failure.reason}`,
      frame: fault !== undefined ? 'rack-down' : busy ? 'rack-busy' : 'rack',
    };
  });
  return fitting('racks', racks, r => r.frame === 'rack-down');
}

/** A card per request, as far as they fit on the board. */
const CARDS = 6;

/** The frame of each thing that changes, by the frame its map names. */
export function framesOf(signs: Signs | undefined): ReadonlyMap<string, string> {
  const { tray = 0, thinking = false, note = false, undeliverable = 0, requests = 0, unready = false } = signs ?? {};
  return new Map([
    ['tray', tray === 0 ? 'tray' : `tray-${tray === 1 ? 1 : tray < 5 ? 2 : 3}`],
    ['pinboard', requests === 0 ? 'pinboard' : `pinboard-${Math.min(requests, CARDS)}`],
    ['bench', unready ? 'bench-note' : 'bench'],
    ['lamp', thinking ? 'lamp-on' : 'lamp'],
    ['reception', note ? 'reception-note' : 'reception'],
    ['bin', undeliverable > 0 ? 'bin-full' : 'bin'],
  ]);
}
