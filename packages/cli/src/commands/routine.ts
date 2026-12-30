import { Command } from 'commander';
import chalk from 'chalk';
import type { Routine, RoutineRun } from '@svanschooten/ai-office-contract';
import {
  WEEKDAYS,
  describeSchedule,
  isTime,
  type Schedule,
  type Weekday,
} from '@svanschooten/ai-office-core/routines';
import type { Outcome, Runner } from '../action';
import { allPages, type ApiClient } from '../api/client';
import { budgetOf, positive } from '../budget';
import type { CommandContext } from '../context';
import { UsageError } from '../errors';
import { excerpt, printable, table } from '../format';
import { withOfficeFiles } from '../office-files';
import { onDaemon } from './folder';
import {
  describeOutside,
  outsideOf,
  withOutside,
  type OutsideOptions,
} from './outside';

/** Runs shown with a routine; `--json` has them all. */
const SHOWN = 10;

export const EVERY =
  'day, weekday, days such as monday,thursday, or month=1 for a day of the month';

const NAMES = WEEKDAYS as readonly string[];
const WORKDAYS = WEEKDAYS.slice(1, 6);

/** The days the user typed. */
export function daysOf(every: string): Omit<Schedule, 'at'> {
  const said = every.trim().toLowerCase();
  if (said === 'day') return {};
  if (said === 'weekday') return { weekdays: WORKDAYS };
  const month = /^month(?:\s*=\s*([\d\s,]+))?$/.exec(said);
  const parts = (text: string) => text.split(/[\s,]+/).filter(p => p !== '');
  if (month !== null) {
    const days = parts(month[1] ?? '1').map(Number);
    if (days.length === 0 || days.some(d => d < 1 || d > 31)) {
      throw new UsageError('Days of the month go from 1 to 31, as in month=15');
    }
    return { monthDays: [...new Set(days)] };
  }
  const weekdays = parts(said).map(part => {
    // Such as `mon`; two letters are enough to tell them apart
    const day = NAMES.find(name => part.length > 1 && name.startsWith(part));
    if (day === undefined) {
      throw new UsageError(
        `"${part}" is no day. Say when with --every: ${EVERY}`
      );
    }
    return day as Weekday;
  });
  if (weekdays.length === 0) throw new UsageError(`Say when: ${EVERY}`);
  return { weekdays: [...new Set(weekdays)] };
}

/** Such as `8:00,13:30`. */
export function timesOf(at: string): string[] {
  const times = at
    .split(/[\s,]+/)
    .filter(t => t !== '')
    .map(t => t.padStart(5, '0'));
  const wrong = times.find(t => !isTime(t));
  if (times.length === 0 || wrong !== undefined) {
    throw new UsageError('Give a time such as 08:00, or more: 08:00,13:30');
  }
  return [...new Set(times)];
}

const local = (at: string | undefined) =>
  at === undefined
    ? '-'
    : new Date(at).toLocaleString(undefined, {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

/** One that is past waits: the office looks every few seconds. */
const nextOf = ({ nextAt }: Routine) =>
  nextAt !== undefined && Date.parse(nextAt) < Date.now() - 60_000
    ? `${local(nextAt)}, waits until its folder is free`
    : local(nextAt);

const dollars = (cost: number) => (cost === 0 ? '-' : `$${cost.toFixed(4)}`);

const may = ({ budget, kind }: Routine) => {
  const { tokens, cost } = budget ?? {};
  const limits = [
    ...(cost === undefined ? [] : [`$${cost}`]),
    ...(tokens === undefined ? [] : [`${tokens} tokens`]),
  ];
  return limits.length > 0
    ? limits.join(' and ')
    : kind === 'job'
      ? 'budgets.job of the settings'
      : 'no limit';
};

interface Options extends OutsideOptions {
  name?: string;
  every?: string;
  at?: string;
  dir?: string;
  team?: boolean;
  tokens?: number;
  cost?: number;
  position?: string;
  backend?: string;
  model?: string;
}

const folderOf = (context: CommandContext, dir: string | undefined) =>
  dir === undefined ? context.environment.cwd : onDaemon(context, dir);

async function add(
  context: CommandContext,
  given: string,
  { name, every, at, dir, position, backend, model, ...rest }: Options
): Promise<Outcome> {
  const description = await context.text(given);
  const rootDirectory = folderOf(context, dir);
  const body: Parameters<ApiClient['postRoutines']>[0] = {
    name: name ?? excerpt(description, 60),
    kind: rest.team === true ? 'project' : 'job',
    description,
    rootDirectory,
    schedule: { at: timesOf(at ?? ''), ...daysOf(every ?? '') },
    budget: budgetOf({ ...rest }),
    position,
    backend,
    model,
    ...outsideOf(rest),
  };
  const data = await withOfficeFiles(context, rootDirectory, accepted =>
    context.client.postRoutines({ ...body, ...accepted })
  );
  if (data === undefined) {
    return { data: { cancelled: true }, text: 'No routine was added.' };
  }
  return {
    data,
    text: [
      chalk.green(
        `Added ${data.id}: ${describeSchedule(data.schedule)}. First: ${local(data.nextAt)}`
      ),
      `This approved its runs: ${
        data.kind === 'job'
          ? 'one worker starts without asking'
          : 'the office approves the team and plan of each'
      }. A run may use ${may(data)}. Results and questions come in your inbox.`,
      `The office has to be on at that time; what it missed is done once, when it is on again. Try it now with: ai-office routine run ${data.id}`,
    ],
  };
}

async function list(context: CommandContext): Promise<Outcome> {
  const data = await allPages(query => context.client.getRoutines(query));
  return {
    data,
    text:
      data.length === 0
        ? 'No routines. Add one with: ai-office routine add "<what to do>" --every monday --at 08:00'
        : table(
            data.map(r => ({
              ID: r.id,
              Name: printable(r.name),
              When: describeSchedule(r.schedule),
              Status: r.status,
              Next: nextOf(r),
              'Last run':
                r.lastRun === undefined
                  ? '-'
                  : `${r.lastRun.outcome} (${local(r.lastRun.startedAt)})`,
            }))
          ),
  };
}

const runRow = (run: RoutineRun) => ({
  Run: run.number,
  Started: local(run.startedAt),
  Outcome: run.outcome,
  Tokens: run.tokens === 0 ? '-' : run.tokens,
  Cost: dollars(run.cost),
  Project: run.projectId ?? '-',
  Note: run.note === undefined ? late(run) : excerpt(printable(run.note), 100),
});

const late = ({ dueAt, startedAt }: RoutineRun) =>
  dueAt === undefined
    ? 'started by you'
    : Date.parse(startedAt) - Date.parse(dueAt) > 5 * 60_000
      ? `missed ${local(dueAt)}`
      : '';

async function show(context: CommandContext, id: string): Promise<Outcome> {
  const routine = await context.client.getRoutinesById(id);
  const runs = await allPages(query =>
    context.client.getRoutinesByIdRuns(id, query)
  );
  const { position, backend, model } = routine;
  return {
    data: { ...routine, runs },
    text: [
      chalk.bold(`${routine.id}: ${printable(routine.name)}`),
      `What: ${printable(routine.description)}`,
      `When: ${describeSchedule(routine.schedule)}`,
      `Status: ${routine.status}${routine.nextAt === undefined ? '' : `, next ${nextOf(routine)}`}`,
      `Folder: ${printable(routine.rootDirectory)}`,
      `As: ${routine.kind === 'job' ? `a small job by ${position ?? 'the assistant'}` : 'a project with a team'}${backend === undefined && model === undefined ? '' : ` (${[backend, model].filter(Boolean).join('/')})`}`,
      `Each run may use: ${may(routine)}`,
      ...describeOutside(routine),
      '',
      ...(runs.length === 0
        ? ['It has not run yet.']
        : table(runs.slice(0, SHOWN).map(runRow))),
      ...(runs.length > SHOWN
        ? [`… and ${runs.length - SHOWN} before that: --json has them all`]
        : []),
    ],
  };
}

async function edit(
  context: CommandContext,
  id: string,
  options: Options & { what?: string; ownBudget?: boolean }
): Promise<Outcome> {
  const { name, what, every, at, dir, position, backend, model } = options;
  const before =
    (every === undefined) === (at === undefined)
      ? undefined
      : (await context.client.getRoutinesById(id)).schedule;
  const { at: times = [], ...days } = before ?? {};
  const changes = {
    name,
    description: what === undefined ? undefined : await context.text(what),
    rootDirectory: dir === undefined ? undefined : onDaemon(context, dir),
    schedule:
      every === undefined && at === undefined
        ? undefined
        : {
            at: at === undefined ? times : timesOf(at),
            ...(every === undefined ? days : daysOf(every)),
          },
    budget: options.ownBudget === false ? null : budgetOf({ ...options }),
    position,
    backend,
    model,
    ...outsideOf(options),
  };
  if (Object.values(changes).every(value => value === undefined)) {
    throw new UsageError('Say what to change: see --help');
  }
  const data = await withOfficeFiles(
    context,
    changes.rootDirectory ?? '',
    accepted =>
      context.client.patchRoutinesById(id, { ...changes, ...accepted })
  );
  if (data === undefined) {
    return { data: { cancelled: true }, text: 'Nothing was changed.' };
  }
  return {
    data,
    text: chalk.green(
      `Changed ${data.id}: ${describeSchedule(data.schedule)}${data.nextAt === undefined ? '' : `, next ${local(data.nextAt)}`}. Each run may use ${may(data)}.`
    ),
  };
}

async function resume(context: CommandContext, id: string): Promise<Outcome> {
  const { rootDirectory } = await context.client.getRoutinesById(id);
  const data = await withOfficeFiles(context, rootDirectory, accepted =>
    context.client.postRoutinesByIdResume(id, accepted)
  );
  return data === undefined
    ? { data: { cancelled: true }, text: 'It was not resumed.' }
    : {
        data,
        text: chalk.green(`${data.id} goes on: next ${local(data.nextAt)}.`),
      };
}

async function runNow(context: CommandContext, id: string): Promise<Outcome> {
  const { rootDirectory } = await context.client.getRoutinesById(id);
  const data = await withOfficeFiles(context, rootDirectory, accepted =>
    context.client.postRoutinesByIdRun(id, accepted)
  );
  return data === undefined
    ? { data: { cancelled: true }, text: 'It was not started.' }
    : {
        data,
        text: [
          chalk.green(`Run ${data.number} of ${data.routineId} started.`),
          `The result, or a question, comes in your inbox. Follow it with: ai-office project show ${data.projectId ?? '<id>'}`,
        ],
      };
}

async function remove(
  context: CommandContext,
  id: string
): Promise<Outcome | void> {
  const { id: found, name } = await context.client.getRoutinesById(id);
  return context.ifConfirmed(
    `remove routine ${found} (${printable(name)}) and its history`,
    async () => ({
      data: await context.client.deleteRoutinesById(found),
      text: chalk.green(`Removed ${found}. What its runs made is still there.`),
    })
  );
}

const ID = 'The routine, such as R1: see ai-office routine list';

export function registerRoutineCommands(program: Command, run: Runner) {
  const routine = program
    .command('routine')
    .description('Have a small job or a project done at set times');

  const limits = (command: Command, otherwise: string) =>
    command
      .option(
        '--tokens <number>',
        `Tokens that each run may use${otherwise}`,
        positive
      )
      .option(
        '--cost <dollars>',
        `What each run may cost${otherwise}`,
        positive
      )
      .option('--position <id>', 'Who does a small job (default: assistant)')
      .option(
        '--backend <id>',
        "Backend, instead of the position's own; with --model"
      )
      .option(
        '--model <model>',
        "Model, instead of the position's own; with --backend"
      );

  limits(
    withOutside(
      routine
        .command('add')
        .description(
          'Add a routine, by default in this folder. This approves each of its runs'
        )
        .argument('<what>', 'What to do, or - to read it from stdin')
        .requiredOption('--every <days>', EVERY)
        .requiredOption(
          '--at <times>',
          "One or more times, by the clock of the office's computer: 08:00,13:30"
        )
        .option('-n, --name <name>', 'Name of the routine')
        .option(
          '-d, --dir <folder>',
          "The folder to work in, on the daemon's machine (default: this one)"
        )
        .option(
          '--team',
          'Make each run a project with a team, and not a small job; needs --tokens or --cost'
        )
    ),
    ' (default for a small job: budgets.job of the settings)'
  ).action(run.action(add));

  routine
    .command('list')
    .description('List the routines, with when each comes next')
    .action(run.action(list));

  routine
    .command('show')
    .description('Show a routine and its runs, with results and costs')
    .argument('<id>', ID)
    .action(run.action(show));

  limits(
    withOutside(
      routine
        .command('edit')
        .description('Change a routine, from its next run on')
        .argument('<id>', ID)
        .option('--what <text>', 'What to do, or - to read it from stdin')
        .option('--every <days>', EVERY)
        .option('--at <times>', 'One or more times, such as 08:00,13:30')
        .option('-n, --name <name>', 'Name of the routine')
        .option('-d, --dir <folder>', 'The folder to work in')
    ),
    ''
  )
    .option('--no-own-budget', 'Back to budgets.job of the settings')
    .action(run.action(edit));

  routine
    .command('pause')
    .description('Pause a routine; a run that is at work goes on')
    .argument('<id>', ID)
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const data = await context.client.postRoutinesByIdPause(id);
        return {
          data,
          text: chalk.green(
            `${data.id} is paused. Go on with: ai-office routine resume ${data.id}`
          ),
        };
      })
    );

  routine
    .command('resume')
    .description('Have a routine go on from its next time')
    .argument('<id>', ID)
    .action(run.action(resume));

  routine
    .command('run')
    .description('Start a run now, also of a routine that is paused')
    .argument('<id>', ID)
    .action(run.action(runNow));

  routine
    .command('remove')
    .description('Remove a routine and its history; what its runs made stays')
    .argument('<id>', ID)
    .action(run.action(remove));
}
