/** Routines as the UI shows and takes them. Days and times are by the clock of the office's computer. Pure. */
import type { TextRule } from './text-rule';
import type { Routine, RoutineRun, Schedule } from '@svanschooten/ai-office-contract';
import { CircleCheck, CircleOff, CircleSlash, CircleX, Loader, Pause, Repeat, TriangleAlert } from '@lucide/vue';
import { tokens } from './format';
import { copyGrant, sameGrants, startOutside, unfinished, UNFINISHED, type Grant } from './outside';
import { limitsOf, type TypedLimits } from './result';
import type { StateLook } from './states';

export type Weekday = NonNullable<Schedule['weekdays']>[number];
/** A week starts on Monday. */
export const WEEK: readonly Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const WORKDAYS = WEEK.slice(0, 5);
export const dayName = (day: Weekday): string => day.charAt(0).toUpperCase() + day.slice(1);

const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`);
const isWorkdays = (days: readonly Weekday[]) => days.length === WORKDAYS.length && WORKDAYS.every(d => days.includes(d));
const inOrder = (days: readonly number[]) => [...days].sort((a, b) => a - b);

/** Such as `Monday and Thursday at 08:00`. */
export function whenOf({ at, weekdays, monthDays }: Schedule): string {
  const days =
    weekdays !== undefined
      ? isWorkdays(weekdays)
        ? 'Monday to Friday'
        : listed(WEEK.filter(d => weekdays.includes(d)).map(dayName))
      : monthDays !== undefined
        ? `Day ${listed(inOrder(monthDays).map(String))} of the month`
        : 'Every day';
  return `${days} at ${listed([...at].sort())}`;
}

/** Whether it runs on a day. */
export function isOn({ weekdays, monthDays }: Schedule, day: Date): boolean {
  if (weekdays !== undefined) return weekdays.includes(WEEK[(day.getDay() + 6) % 7]!);
  if (monthDays === undefined) return true;
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
  return monthDays.some(n => Math.min(n, last) === day.getDate());
}

export interface Day {
  date: Date;
  runs: Array<{ time: string; routine: Routine }>;
}

/** The runs of the coming days, today first, of the routines that are on. */
export function comingUp(routines: readonly Routine[], from: Date, days = 14): Day[] {
  return Array.from({ length: days }, (_, ahead) => {
    // Noon is there on every day, also when the clocks change
    const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + ahead, 12);
    const past = (time: string) => {
      const [hours, minutes] = time.split(':').map(Number);
      return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes) <= from;
    };
    const runs = routines
      .filter(r => r.status === 'on' && isOn(r.schedule, date))
      .flatMap(routine => [...new Set(routine.schedule.at)].filter(time => !past(time)).map(time => ({ time, routine })))
      .sort((a, b) => a.time.localeCompare(b.time) || a.routine.name.localeCompare(b.routine.name));
    return { date, runs };
  });
}

/** Its time has passed: something else is at work in its folder. */
export const isHeldUp = ({ nextAt }: Pick<Routine, 'nextAt'>, now: number): boolean => nextAt !== undefined && Date.parse(nextAt) < now - 60_000;

/** Day and time, such as `Mon 5 Jan, 08:00`. */
export const dayAndTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** What a run may use. */
export function mayUse({ budget, kind }: Pick<Routine, 'budget' | 'kind'>): string {
  const limits = [
    ...(budget?.cost === undefined ? [] : [`$${budget.cost}`]),
    ...(budget?.tokens === undefined ? [] : [`${tokens(budget.tokens)} tokens`]),
  ];
  return limits.length > 0 ? limits.join(' and ') : kind === 'job' ? "The office's limit for small jobs" : 'No limit';
}

/** Why a run has no result, or that it was late: nothing for one that went as planned. */
export function remarkOf({ note, dueAt, startedAt }: RoutineRun): string {
  if (note !== undefined) return note;
  if (dueAt === undefined) return 'Started by you';
  return Date.parse(startedAt) - Date.parse(dueAt) > 5 * 60_000 ? `Missed at ${dayAndTime(dueAt)}, done later` : '';
}

const ROUTINES: Record<Routine['status'], StateLook> = {
  on: { label: 'On', tone: 'ok', icon: Repeat },
  paused: { label: 'Paused', tone: 'paused', icon: Pause },
  stopped: { label: 'Stopped', tone: 'danger', icon: TriangleAlert },
};
export const routineLook = (status: Routine['status']): StateLook => ROUTINES[status];

const RUNS: Record<RoutineRun['outcome'], StateLook> = {
  running: { label: 'Running', tone: 'accent', icon: Loader, pulse: true },
  completed: { label: 'Completed', tone: 'ok', icon: CircleCheck },
  failed: { label: 'Failed', tone: 'danger', icon: CircleX },
  cancelled: { label: 'Cancelled', tone: 'muted', icon: CircleOff },
  skipped: { label: 'Skipped', tone: 'warn', icon: CircleSlash },
};
export const runLook = (outcome: RoutineRun['outcome']): StateLook => RUNS[outcome];

/** A routine as it is typed. */
export interface TypedRoutine {
  kind: Routine['kind'];
  name: string;
  description: string;
  rootDirectory: string;
  every: 'day' | 'workdays' | 'week' | 'month';
  weekdays: Weekday[];
  monthDays: string;
  at: string[];
  position: string;
  backend: string;
  model: string;
  limits: TypedLimits;
  connections: Grant[];
  web: boolean;
  /** Empty for the office's setting. */
  textRule: TextRule | '';
}

export const emptyRoutine = (): TypedRoutine => ({
  kind: 'job', name: '', description: '', rootDirectory: '',
  every: 'week', weekdays: ['monday'], monthDays: '1', at: ['08:00'],
  position: '', backend: '', model: '', limits: { cost: '', tokens: '' },
  connections: [], web: true, textRule: '',
});

export function typedOf(routine: Routine): TypedRoutine {
  const { weekdays, monthDays, at } = routine.schedule;
  return {
    ...emptyRoutine(),
    kind: routine.kind,
    name: routine.name,
    description: routine.description,
    rootDirectory: routine.rootDirectory,
    every: weekdays !== undefined ? (isWorkdays(weekdays) ? 'workdays' : 'week') : monthDays !== undefined ? 'month' : 'day',
    ...(weekdays === undefined ? {} : { weekdays: [...weekdays] }),
    ...(monthDays === undefined ? {} : { monthDays: inOrder(monthDays).join(', ') }),
    at: [...at].sort(),
    position: routine.position ?? '',
    backend: routine.backend ?? '',
    model: routine.model ?? '',
    limits: { cost: String(routine.budget?.cost ?? ''), tokens: String(routine.budget?.tokens ?? '') },
    connections: (routine.connections ?? []).map(copyGrant),
    web: routine.web !== false,
    textRule: routine.textRule ?? '',
  };
}

/** When, as typed, or what is wrong with it. */
export function scheduleOf({ every, weekdays, monthDays, at }: Pick<TypedRoutine, 'every' | 'weekdays' | 'monthDays' | 'at'>): { schedule: Schedule } | { problem: string } {
  const times = [...new Set(at.filter(t => t !== ''))].sort();
  if (times.length === 0) return { problem: 'Give a time.' };
  if (every === 'day') return { schedule: { at: times } };
  if (every === 'workdays') return { schedule: { at: times, weekdays: [...WORKDAYS] } };
  if (every === 'week') {
    return weekdays.length === 0 ? { problem: 'Choose a day of the week.' } : { schedule: { at: times, weekdays: WEEK.filter(d => weekdays.includes(d)) } };
  }
  const days = monthDays.split(/[\s,]+/).filter(d => d !== '').map(Number);
  return days.length === 0 || days.some(d => !Number.isInteger(d) || d < 1 || d > 31)
    ? { problem: 'Give days of the month from 1 to 31, such as 1, 15.' }
    : { schedule: { at: times, monthDays: inOrder([...new Set(days)]) } };
}

/** What the office is asked for; empty fields are left out. */
export interface Plan {
  kind: Routine['kind'];
  name: string;
  description: string;
  rootDirectory: string;
  schedule: Schedule;
  budget?: { cost?: number; tokens?: number };
  position?: string;
  backend?: string;
  model?: string;
  connections?: Grant[];
  web?: false;
  textRule?: TextRule;
}

/** Without a name it is called after what it does. */
const calledAfter = (description: string) => {
  const line = description.split('\n', 1)[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};

export function planOf(typed: TypedRoutine): { plan: Plan } | { problem: string } {
  const description = typed.description.trim();
  const rootDirectory = typed.rootDirectory.trim();
  if (description === '') return { problem: 'Say what should be done.' };
  if (rootDirectory === '') return { problem: 'Choose a folder.' };
  const when = scheduleOf(typed);
  if ('problem' in when) return when;
  const { limits, problem } = limitsOf(typed.limits);
  if (problem !== undefined) return { problem };
  const job = typed.kind === 'job';
  if (!job && limits === undefined) return { problem: 'Give a limit in dollars or tokens: nobody looks when a team starts by itself.' };
  if (unfinished(typed.connections)) return { problem: UNFINISHED };
  // The office takes a backend only with one of its models
  if (job && typed.backend !== '' && typed.model.trim() === '') return { problem: 'Choose a model of that backend.' };
  return {
    plan: {
      kind: typed.kind,
      name: typed.name.trim() || calledAfter(description),
      description,
      rootDirectory,
      schedule: when.schedule,
      ...(limits === undefined ? {} : { budget: limits }),
      ...(job && typed.position !== '' ? { position: typed.position } : {}),
      ...(job && typed.backend !== '' ? { backend: typed.backend, model: typed.model.trim() } : {}),
      ...startOutside(typed),
    },
  };
}

/** What is to be changed of a routine: only what differs, and null for what it has no more. */
export function changesOf(before: Routine, after: Plan): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  for (const field of ['name', 'description', 'rootDirectory'] as const) {
    if (after[field] !== before[field]) changes[field] = after[field];
  }
  if (whenOf(after.schedule) !== whenOf(before.schedule)) changes['schedule'] = after.schedule;
  for (const field of ['position', 'backend', 'model'] as const) {
    if (after[field] !== before[field]) changes[field] = after[field] ?? null;
  }
  const [was, is] = [before.budget ?? {}, after.budget ?? {}];
  if (was.cost !== is.cost || was.tokens !== is.tokens) {
    changes['budget'] = after.budget === undefined ? null : { cost: is.cost ?? null, tokens: is.tokens ?? null };
  }
  if (!sameGrants(before.connections ?? [], after.connections ?? [])) changes['connections'] = after.connections ?? null;
  if ((before.web ?? true) !== (after.web ?? true)) changes['web'] = after.web ?? true;
  if (before.textRule !== after.textRule) changes['textRule'] = after.textRule ?? null;
  return changes;
}
