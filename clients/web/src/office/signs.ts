/**
 * What the things in the lobby, the penthouse and accounting show of the
 * office: how full the tray is, whether a lamp is on. Pure.
 */
import type { Project, Usage } from '@ai-office/contract';
import { projectLevel, shareOf, tightest, type Level } from '@/lib/budget';
import { projectName } from './model';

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
}

/** How much of its budget a project used. */
export interface Meter {
  project: string;
  name: string;
  level: Level;
  /** Its frame in the art. */
  frame: string;
}

/** What hangs on a wall in rows, one per project: distances in tiles along it, and in pixels up and down. */
export const ROWS = {
  plaques: { across: 5, apart: 0.72, high: 74, drop: 24, most: 10 },
  meters: { across: 5, apart: 1.35, high: 82, drop: 38, most: 10 },
} as const;
export type Row = keyof typeof ROWS;

/** The things in such rows, and what each opens, if not what the wall does. */
export const hungOn = (row: Row, signs: Signs | undefined): ReadonlyArray<{ frame: string; opens?: string }> =>
  row === 'plaques'
    ? Array.from({ length: Math.min(signs?.plaques ?? 0, ROWS.plaques.most) }, () => ({ frame: 'plaque' }))
    : (signs?.meters ?? []).map(m => ({ frame: m.frame, opens: meterId(m.project) }));

/** A project's meter, as the map's objects say what they open. */
export const meterId = (project: string): string => `meters:${project}`;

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
    return { project: project.id, name: projectName(project), level, frame };
  });
  const urgent = (m: Meter) => m.level === 'near' || m.level === 'full';
  const kept = new Set([...meters.filter(urgent), ...meters.filter(m => !urgent(m))].slice(0, ROWS.meters.most));
  return meters.filter(m => kept.has(m));
}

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
