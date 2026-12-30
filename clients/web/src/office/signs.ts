/**
 * What the things on the floors show of the office: how full
 * the tray is, whether a lamp is on. Pure.
 */
import type { Backend, Notes, OfficeStatus, Playbook, Position, Project, Routine, Task, Usage } from '@svanschooten/ai-office-contract';
import { faultOf, waitOf } from '@/lib/backends';
import { ENDED } from '@/lib/states';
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
  /** Those not accepted yet: parcels on the delivery table. */
  delivered?: number;
  /** The routines on the lobby's calendar: `stopped` when one waits for the user. */
  routines?: 'none' | 'on' | 'stopped';
  /** One per project, on the wall in accounting. */
  meters?: readonly Meter[];
  /** One per position, in the cabinets of HR. */
  drawers?: readonly Hung[];
  /** One per archived project, on the shelves of the archive. */
  crates?: readonly Hung[];
  /** One per project, in the test lab. */
  benches?: readonly Hung[];
  /** One per playbook, on the shelves of the library. */
  playbooks?: readonly Hung[];
  /** One per project whose workers wrote something down, beside them. */
  notes?: readonly Hung[];
  /** Drafted lessons that wait for the user: paper in the tray on their shelf. */
  proposals?: number;
  /** Facts to remember that wait for the user: a slip in the penthouse's notebook. */
  facts?: number;
  /** One per backend, in the engine room. */
  racks?: readonly Hung[];
  /** A tool still needs setting up: a card on the workbench. */
  unready?: boolean;
  /** Open staff requests: cards on the pinboard. */
  requests?: number;
  /** The sign of a project's floor, by its frame. */
  sign?: string;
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

/** What hangs on a wall or stands in rows: distances in tiles along the wall and from it, and in pixels up and down. */
export const ROWS: Record<'plaques' | 'meters' | 'drawers' | 'crates' | 'racks' | 'benches' | 'playbooks' | 'notes', { across: number; apart: number; high: number; drop: number; deep?: number; most: number }> = {
  plaques: { across: 5, apart: 0.72, high: 74, drop: 24, most: 10 },
  meters: { across: 5, apart: 1.35, high: 82, drop: 38, most: 10 },
  // Six cabinets of four
  drawers: { across: 6, apart: 1.05, high: 70, drop: 17, most: 24 },
  // Three shelves of six
  crates: { across: 6, apart: 1.05, high: 53, drop: 24, most: 18 },
  // Three shelves of nine each
  playbooks: { across: 9, apart: 0.35, high: 53, drop: 24, most: 27 },
  notes: { across: 9, apart: 0.35, high: 53, drop: 24, most: 27 },
  racks: { across: 6, apart: 1.15, high: 3, drop: 0, most: 6 },
  // Three rows of four, on the floor
  benches: { across: 4, apart: 1.95, high: 0, drop: 0, deep: 2.9, most: 12 },
};
export type Row = keyof typeof ROWS;

/** The things in such rows, and what each opens, if not what the wall does. */
export const hungOn = (row: Row, signs: Signs | undefined): ReadonlyArray<{ frame: string; opens?: string }> =>
  row === 'plaques'
    ? Array.from({ length: Math.min(signs?.plaques ?? 0, ROWS.plaques.most) }, () => ({ frame: 'plaque' }))
    : (signs?.[row] ?? []).map(({ frame, opens }) => ({ frame, opens }));

/** As many as fit, in their order; when not all do, those that matter most stay. */
function fitting<T extends Hung>(row: Row, all: readonly T[], matters: (one: T) => boolean | number): T[] {
  const kept = new Set([...all].sort((a, b) => Number(matters(b)) - Number(matters(a))).slice(0, ROWS[row].most));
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

export const BOOK_FRAMES = ['book-0', 'book-1', 'book-2', 'binder'];

/** The playbooks: books of a few colors, as far as they fit. */
export const booksOf = (playbooks: readonly Playbook[]): Hung[] =>
  playbooks.slice(0, ROWS.playbooks.most).map(({ id, title }, i) => ({ opens: `playbooks:${id}`, name: title, frame: `book-${i % 3}` }));

/** A binder per project with notes, or whose notes can't be read, as far as they fit. */
export const bindersOf = (
  projects: readonly Project[],
  notes: ReadonlyMap<string, readonly Notes[]>,
  errors: ReadonlyMap<string, unknown> = new Map()
): Hung[] =>
  projects
    .filter(p => errors.has(p.id) || (notes.get(p.id) ?? []).length > 0)
    .slice(0, ROWS.notes.most)
    .map(project => ({
      opens: `notes:${project.id}`,
      name: errors.has(project.id) ? `${projectName(project)}: its notes can't be loaded` : projectName(project),
      frame: 'binder',
    }));

export const SIGN_FRAMES = ['go', 'paused', 'off'].flatMap(state => ['none', 'ok', 'near', 'full'].map(level => `sign-${state}-${level}`));

/** The sign of a project's floor: whether it goes on, and a bar for its budget. */
export function signOf(project: Pick<Project, 'status' | 'budget'>, usage: Usage | undefined): string {
  const state = project.status === 'paused' ? 'paused' : ['draft', 'archived', ...ENDED].includes(project.status) ? 'off' : 'go';
  return `sign-${state}-${projectLevel(usage, project)}`;
}

export type Verdict = 'none' | 'passed' | 'unsure' | 'failed';
export const BENCH_FRAMES = ['test-none', 'test-passed', 'test-unsure', 'test-failed'];

export type Checked = Task & { checkRun: NonNullable<Task['checkRun']> };

/** The tasks whose checks ran, the last ones first. */
export const checkedOf = (tasks: readonly Task[]): Checked[] =>
  tasks
    .filter((t): t is Checked => t.checkRun !== undefined && t.status !== 'cancelled')
    .sort((a, b) => b.checkRun.at.localeCompare(a.checkRun.at));

/** Those not done yet that a check they must pass failed. */
export const failingOf = (tasks: readonly Task[]): Checked[] =>
  checkedOf(tasks).filter(t => t.status !== 'done' && t.checkRun.results.some(r => r.required && r.outcome === 'failed'));

/** How a project's checks go: something fails, or else how the last ones went. */
export function verdictOf(tasks: readonly Task[]): Verdict {
  if (failingOf(tasks).length > 0) return 'failed';
  const last = checkedOf(tasks)[0];
  if (last === undefined) return 'none';
  return last.checkRun.results.every(r => r.outcome === 'passed') ? 'passed' : 'unsure';
}

/** The benches: one per project. When not all fit, those with something that fails stay, then those with checks. */
export function benchesOf(
  projects: readonly Project[],
  tasks: ReadonlyMap<string, readonly Task[]>,
  /** Of those whose tasks can't be read: not the same as nothing checked. */
  errors: ReadonlyMap<string, unknown> = new Map()
): Hung[] {
  const benches = projects.map((project): Hung => {
    const unread = errors.has(project.id);
    return {
      opens: `benches:${project.id}`,
      name: unread ? `${projectName(project)}: its tasks can't be loaded` : projectName(project),
      frame: `test-${unread ? 'unsure' : verdictOf(tasks.get(project.id) ?? [])}`,
    };
  });
  return fitting('benches', benches, b => (b.frame === 'test-failed' ? 2 : b.frame === 'test-none' ? 0 : 1));
}

export const RACK_FRAMES = ['rack', 'rack-busy', 'rack-down'];

/** The racks: red for a backend that isn't used now, and why. When not all fit, those stay. */
export function racksOf(backends: readonly Backend[], status: OfficeStatus | undefined): Hung[] {
  const racks = backends.map(({ id }): Hung => {
    const fault = faultOf(status, id);
    const away = waitOf(status, id) !== undefined;
    const busy = (status?.scheduler.backends[id] ?? 0) > 0;
    return {
      opens: `racks:${id}`,
      name: fault !== undefined ? `${id}: ${fault.failure.reason}` : away ? `${id}: can’t be reached, waiting for it` : id,
      frame: fault !== undefined || away ? 'rack-down' : busy ? 'rack-busy' : 'rack',
    };
  });
  return fitting('racks', racks, r => r.frame === 'rack-down');
}

/** What the calendar shows of the routines. */
export const calendarOf = (routines: readonly Routine[]): NonNullable<Signs['routines']> =>
  routines.some(r => r.status === 'stopped') ? 'stopped' : routines.some(r => r.status === 'on') ? 'on' : 'none';

/** A card per request, as far as they fit on the board. */
const CARDS = 6;

/** The parcels that fit on the delivery table. */
const PARCELS = 3;

/** The frame of each thing that changes, by the frame its map names. */
export function framesOf(signs: Signs | undefined): ReadonlyMap<string, string> {
  const { tray = 0, thinking = false, note = false, undeliverable = 0, requests = 0, unready = false, proposals = 0, delivered = 0, routines = 'none', facts = 0, sign = 'sign-go-none' } = signs ?? {};
  return new Map([
    ['tray', tray === 0 ? 'tray' : `tray-${tray === 1 ? 1 : tray < 5 ? 2 : 3}`],
    ['pinboard', requests === 0 ? 'pinboard' : `pinboard-${Math.min(requests, CARDS)}`],
    ['lessons', proposals > 0 ? 'lessons-new' : 'lessons'],
    ['bench', unready ? 'bench-note' : 'bench'],
    ['delivery', delivered === 0 ? 'delivery' : `delivery-${Math.min(delivered, PARCELS)}`],
    ['calendar', routines === 'none' ? 'calendar' : `calendar-${routines}`],
    ['memory', facts > 0 ? 'memory-new' : 'memory'],
    ['lamp', thinking ? 'lamp-on' : 'lamp'],
    ['reception', note ? 'reception-note' : 'reception'],
    ['sign-go-none', sign],
    ['bin', undeliverable > 0 ? 'bin-full' : 'bin'],
  ]);
}
