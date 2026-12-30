/**
 * Routines (ADR-032): a small job or a project that the office starts at set
 * times. The user approves it once, with what each run may use.
 */
import type { OutsideChoice } from './connections';
import type { ProjectBudget, ProjectId } from './types';

/** From Sunday on, as `Date` counts them. */
export const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/**
 * When it runs, by the clock of the office's computer: every day, or only on
 * the days named, of the week or of the month.
 */
export interface Schedule {
  /** `HH:MM`, one or more. */
  at: string[];
  weekdays?: Weekday[] | undefined;
  /** From 1 to 31; the last day of a month that is shorter. */
  monthDays?: number[] | undefined;
}

export const ROUTINE_KINDS = ['job', 'project'] as const;
export type RoutineKind = (typeof ROUTINE_KINDS)[number];

export const ROUTINE_STATUSES = [
  'on',
  /** By the user. */
  'paused',
  /** By the office, after runs that went wrong. */
  'stopped',
] as const;
export type RoutineStatus = (typeof ROUTINE_STATUSES)[number];

/** So many in a row that went wrong, and it stops. */
export const MAX_ROUTINE_FAILURES = 3;

export type RunBudget = Pick<ProjectBudget, 'tokens' | 'cost'>;

/** What a routine does, and when. */
export interface RoutinePlan extends OutsideChoice {
  name: string;
  kind: RoutineKind;
  /** What to do, for each run the same. */
  description: string;
  rootDirectory: string;
  schedule: Schedule;
  /** What one run may use; `budgets.job` for a small job without. */
  budget?: RunBudget | undefined;
  /** Who does a small job; the assistant when unset. */
  position?: string | undefined;
  /** For a small job: both, or the position's own. */
  backend?: string | undefined;
  model?: string | undefined;
}

export interface Routine extends RoutinePlan {
  /** `R1`, `R2`, … */
  id: string;
  status: RoutineStatus;
  /** Runs in a row that went wrong. */
  failures: number;
  /** Unset when it isn't on. */
  nextAt?: string | undefined;
  createdAt: string;
}

export const RUN_OUTCOMES = [
  'running',
  'completed',
  'failed',
  /** Called off by the user. */
  'cancelled',
  /** Not started, as the one before wasn't done. */
  'skipped',
] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

export interface RoutineRun {
  /** From 1, within its routine. */
  number: number;
  routineId: string;
  /** The time it was for; unset when the user started it. */
  dueAt?: string | undefined;
  startedAt: string;
  endedAt?: string | undefined;
  outcome: RunOutcome;
  /** The job or project that it made. */
  projectId?: ProjectId | undefined;
  /** Why it went wrong or was skipped. */
  note?: string | undefined;
  /** What its models used, input and output. */
  tokens: number;
  /** In US dollars, where the models have a price. */
  cost: number;
}

/** A routine as clients see it, with its last run. */
export interface RoutineView extends Routine {
  lastRun?: RoutineRun | undefined;
}

export type RoutineChanges = {
  /** A limit that isn't named stays; null takes it away. */
  budget?:
    { [Limit in keyof RunBudget]?: RunBudget[Limit] | null } | null | undefined;
} & {
  [Field in keyof Omit<RoutinePlan, 'kind' | 'budget'>]?:
    | RoutinePlan[Field]
    /** Back to what goes without it. */
    | (undefined extends RoutinePlan[Field] ? null : never)
    | undefined;
};

/** Whether the user has seen the positions, playbooks and checks in a folder. */
export interface FolderSeen {
  acceptOfficeFiles?: boolean | undefined;
}

/** What the user does with them. No agent can do any of it. */
export interface RoutineService {
  list(): Promise<RoutineView[]>;
  get(id: string): Promise<RoutineView>;
  /** The newest first. */
  runs(id: string): Promise<RoutineRun[]>;
  add(plan: RoutinePlan, seen?: FolderSeen): Promise<RoutineView>;
  edit(
    id: string,
    changes: RoutineChanges,
    seen?: FolderSeen
  ): Promise<RoutineView>;
  pause(id: string): Promise<RoutineView>;
  /** What was missed meanwhile isn't done. */
  resume(id: string, seen?: FolderSeen): Promise<RoutineView>;
  /** Now, whatever its times are, also when it is paused. */
  run(id: string, seen?: FolderSeen): Promise<RoutineRun>;
  /** With its history; what its runs made stays. */
  remove(id: string): Promise<void>;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isTime = (text: string): boolean => TIME.test(text);

/** Further than any two times of a schedule can be apart. */
const MOST_DAYS = 62;

function isOn({ weekdays, monthDays }: Schedule, day: Date): boolean {
  if (weekdays !== undefined) return weekdays.includes(WEEKDAYS[day.getDay()]!);
  if (monthDays === undefined) return true;
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
  return monthDays.some(n => Math.min(n, last) === day.getDate());
}

/**
 * The first time after `after`. A time that a clock change skips comes as much
 * later as the clock went forward; one that it repeats comes once.
 */
export function nextTime(schedule: Schedule, after: Date): Date {
  const times = [...new Set(schedule.at)].sort();
  for (let ahead = 0; ahead <= MOST_DAYS; ahead++) {
    const [year, month, date] = [
      after.getFullYear(),
      after.getMonth(),
      after.getDate() + ahead,
    ];
    // Noon is there on every day, also when the clocks change
    if (!isOn(schedule, new Date(year, month, date, 12))) continue;
    for (const time of times) {
      const [hours, minutes] = time.split(':').map(Number);
      const at = new Date(year, month, date, hours, minutes);
      if (at > after) return at;
    }
  }
  throw new RangeError('The schedule names no time');
}

const listed = (parts: readonly string[]) =>
  parts.length < 2
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Such as `Monday and Thursday at 08:00`. */
export function describeSchedule({
  at,
  weekdays,
  monthDays,
}: Schedule): string {
  const byDay = (a: Weekday, b: Weekday) =>
    // A week starts on Monday
    ((WEEKDAYS.indexOf(a) + 6) % 7) - ((WEEKDAYS.indexOf(b) + 6) % 7);
  const days =
    weekdays !== undefined
      ? listed([...weekdays].sort(byDay).map(capital))
      : monthDays !== undefined
        ? `Day ${listed([...monthDays].sort((a, b) => a - b).map(String))} of the month`
        : 'Every day';
  return `${days} at ${listed([...at].sort())}`;
}
