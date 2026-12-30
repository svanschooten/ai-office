/** One project of the benchmark, in an office of its own, start to end. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  type BenchmarkRun,
  type PositionSetup,
  TEST_VERSIONS,
} from '@svanschooten/ai-office-core/benchmarks';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { type OfficeOptions, TemporaryOffice } from './office';
import { keepWork } from './keep-work';
import { measure } from './measure';
import type { Check } from './small-projects';
import { CEO, type Costs, positionsOf, setupsOf, workerIds } from './positions';
import { removeKeys } from './own';
import { changesTo, type Hired, hiredOf } from './swap';
import { containerEnv, pictures, sandbox, type SandboxRun } from './sandbox';
import { type BenchmarkProject, OFFICE } from './tests';

/** Well above what a project takes: it only ends one that never would. */
const TOKENS = 20_000_000;

/** Also those still starting. */
const running = new Set<Promise<TemporaryOffice>>();

/** Call `use` with an office that `stopOffices` can stop, and end it after. */
export async function withOffice<T>(
  options: OfficeOptions,
  keep: boolean,
  use: (office: TemporaryOffice) => Promise<T>
): Promise<T> {
  const starting = TemporaryOffice.create(options);
  running.add(starting);
  try {
    const office = await starting;
    try {
      return await use(office);
    } finally {
      await end(office, keep);
    }
  } finally {
    running.delete(starting);
  }
}

/** Kept to look into, an office keeps no keys. */
async function end(office: TemporaryOffice, keep: boolean): Promise<void> {
  await office.destroy(keep);
  if (keep) removeKeys(office.home);
}

/**
 * Stop the offices at work: left alone they go on, and go on costing money.
 * With `keep`, leave their files.
 */
export async function stopOffices(keep: boolean): Promise<void> {
  await Promise.allSettled(
    [...running].map(async starting => end(await starting, keep))
  );
}

export interface ProjectOptions {
  round: number;
  /** The model, or someone's own office. */
  office: Pick<OfficeOptions, 'model' | 'prepare'>;
  /** Over the settings of the test: which models someone's own office uses. */
  config?: Record<string, unknown> | undefined;
  run: SandboxRun;
  /** `execution.runner` of the office. */
  runner: string;
  /** Whether the model has a price, so that a cost can be told. */
  priced: boolean;
  /** The most it may cost, in US dollars. */
  maxCost?: number | undefined;
  /** Instead of the project's own time. */
  minutes?: number | undefined;
  /** The team to hire, instead of the one the CEO proposes. */
  team?: Hired | undefined;
  /** Where its pictures go. */
  folder: string;
  /** Leave the office, to look into. */
  keep?: boolean;
  say: (line: string) => void;
}

export interface ProjectOutcome {
  run: BenchmarkRun;
  /** The positions that took part, and what they worked with. */
  team: PositionSetup[];
  /** Why it ended early. May name folders: not for the result. */
  error?: string;
  /** Set when a model couldn't be used any more, with the reason. */
  unusable?: string;
  /** Files in `folder`. */
  pictures: string[];
  /** Where the office was kept. */
  office?: string;
}

class OutOfTime extends Error {}
/** Its model can't be used: that says nothing of the model. */
class Unusable extends Error {}

export function runProject(
  project: BenchmarkProject,
  options: ProjectOptions
): Promise<ProjectOutcome> {
  const minutes = options.minutes ?? project.minutes;
  const execution = {
    ...(project.config.execution as object | undefined),
    runner: options.runner,
  };
  return withOffice(
    {
      ...options.office,
      timeoutMs: minutes * 60_000,
      config: configOf(project, execution, options.config),
      env: containerEnv(options.runner),
    },
    options.keep === true,
    office => runIn(office, project, options, minutes)
  );
}

/** Within `context` and `lessons` too, the test's own settings stay. */
function configOf(
  project: BenchmarkProject,
  execution: Record<string, unknown>,
  own: Record<string, unknown> = {}
): Record<string, unknown> {
  const test: Record<string, unknown> = {
    ...OFFICE,
    ...project.config,
    execution,
  };
  const merged = Object.entries(own).map(([key, value]) => [
    key,
    typeof value === 'object'
      ? { ...value, ...(test[key] as object | undefined) }
      : value,
  ]);
  return { ...test, ...(Object.fromEntries(merged) as object) };
}

/**
 * The project's checks. Where the team left something they can't get through,
 * such as a folder in the place of a file, all of them fail, as where nothing
 * was made.
 */
export async function checksOf(
  project: BenchmarkProject,
  root: string,
  run: SandboxRun
): Promise<{ checks: Check[]; error?: unknown }> {
  try {
    return { checks: await project.check(root, run) };
  } catch (error) {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-eval-'));
    try {
      return { checks: await project.check(empty, await sandbox()), error };
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  }
}

async function runIn(
  office: TemporaryOffice,
  project: BenchmarkProject,
  options: ProjectOptions,
  minutes: number
): Promise<ProjectOutcome> {
  const { round, say } = options;
  let error: unknown;
  let hired: Hired | undefined;
  const startedAt = new Date().toISOString();
  const answering = answerQuestions(office, project.answer, say);
  const watching = watchModels(office);
  try {
    await inTime(minutes, () =>
      Promise.race([
        workOn(office, project, options, team => (hired = team)),
        watching.unusable,
      ])
    );
  } catch (thrown) {
    // Stuck, or out of time or money: what it got to is the result
    error = thrown;
  } finally {
    watching.stop();
  }
  await answering.stop();
  const root = office.projectRoot(project.name);
  const { events, metrics } = await measure(office);
  const { checks, error: unchecked } = await checksOf(
    project,
    root,
    options.run
  );
  const failed = checks.filter(check => !check.ok);
  const text = unchecked === undefined ? project.text?.(root) : undefined;
  const cost = options.priced ? await costOf(office) : undefined;
  const positions = positionsOf(
    events,
    cost === undefined ? undefined : await costsOf(office, cost, events)
  );
  const errors = [error, unchecked].filter(e => e !== undefined);
  try {
    keepWork(
      root,
      project.seed ?? {},
      path.join(options.folder, `${project.test}-${round}`)
    );
  } catch (thrown) {
    // The result counts without it
    say(`  The files the team made were not kept: ${errorMessage(thrown)}`);
  }
  return {
    run: {
      test: project.test,
      version: TEST_VERSIONS[project.test],
      round,
      startedAt,
      ended: metrics.completed ? 'completed' : endOf(error),
      checks: {
        passed: checks.length - failed.length,
        total: checks.length,
        failed: failed.map(check => check.name),
      },
      seconds: metrics.seconds,
      tokens: metrics.tokens,
      modelSeconds: modelSeconds(events),
      toolCalls: metrics.toolCalls,
      sentBack: metrics.tasks.sentBack + metrics.checkRuns.sentBack,
      ...(cost === undefined ? {} : { cost: Math.round(cost * 1e4) / 1e4 }),
      ...(text === undefined ? {} : { text }),
      ...(hired === undefined ? {} : { hired }),
      positions,
    },
    team: setupsOf(
      positions.map(({ position }) => position),
      office.home
    ),
    ...(errors.length === 0
      ? {}
      : { error: errors.map(errorMessage).join('\n') }),
    ...(error instanceof Unusable ? { unusable: error.message } : {}),
    pictures:
      project.browser === true && unchecked === undefined
        ? await pictures(
            root,
            options.run,
            path.join(options.folder, `${project.test}-${round}`)
          )
        : [],
    ...(options.keep === true ? { office: path.dirname(office.home) } : {}),
  };
}

/** Submit the project and approve what is proposed, until it is completed. */
async function workOn(
  office: TemporaryOffice,
  project: BenchmarkProject,
  { maxCost, team }: ProjectOptions,
  onHired: (team: Hired) => void
): Promise<void> {
  const { id } = await office.createProject(
    project.name,
    project.description,
    project.seed
  );
  const api = office.api();
  let proposal = await api.getProjectsByIdTeamProposal(id);
  const operations = team === undefined ? [] : changesTo(proposal.slots, team);
  if (operations.length > 0) {
    proposal = await api.patchProjectsByIdTeamProposal(id, { operations });
  }
  await office.cli(
    'approve',
    'team',
    id,
    '--budget-tokens',
    String(TOKENS),
    ...(maxCost === undefined ? [] : ['--budget-cost', maxCost.toFixed(4)])
  );
  onHired(hiredOf(proposal.slots));
  await office.status(id, 'awaiting_plan_approval');
  await office.cli('approve', 'plan', id);
  await office.status(id, 'completed');
  // The turn that completed it is counted once it has ended; one that
  // doesn't end is not the project's failure
  await office.completed(id).catch(() => undefined);
}

async function inTime(
  minutes: number,
  work: () => Promise<void>
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new OutOfTime(`Not done in ${minutes} minutes`)),
      minutes * 60_000
    );
  });
  const working = work();
  // Once it is late, nobody waits for how it fails
  working.catch(() => undefined);
  try {
    await Promise.race([working, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Rejects once the office has put a model aside, as when the key is refused
 * or the credit is used up: it waits for someone to fix that, and here nobody
 * does.
 */
export function watchModels(
  office: Pick<TemporaryOffice, 'api'>,
  everyMs = 3000
): { unusable: Promise<never>; stop(): void } {
  let timer: NodeJS.Timeout | undefined;
  const unusable = new Promise<never>((_, reject) => {
    timer = setInterval(() => {
      void office
        .api()
        .getOfficeStatus({})
        .then(({ scheduler: { faults, unreachable } }) => {
          const [away] = unreachable;
          if (
            away !== undefined &&
            Date.now() - Date.parse(away.since) > AWAY_MS
          ) {
            reject(new Unusable(`the server can't be reached: ${away.error}`));
          }
          const [fault] = faults;
          if (fault === undefined) return;
          reject(
            new Unusable(
              `${REASONS[fault.failure.reason] ?? fault.failure.reason}: ${fault.failure.message}`
            )
          );
        })
        // Busy or stopping; the next look tells
        .catch(() => undefined);
    }, everyMs);
  });
  unusable.catch(() => undefined);
  return { unusable, stop: () => clearInterval(timer) };
}

/** How long a server may be away: a restart of it is no reason to stop. */
const AWAY_MS = 2 * 60_000;

const REASONS: Record<string, string> = {
  auth: 'the server refused the API key, or got none',
  quota: 'the credit or quota is used up',
  model_not_found: 'the server does not have the model',
  redirect: 'the server sends requests on to another address',
};

/** Items of the inbox that the office makes up itself have such an id. */
const OWN_ITEM = /^(q-|resume-)/;

/**
 * Answer every question to the user the same way, and agree to staff that is
 * asked for, as long as the project runs.
 */
export function answerQuestions(
  office: Pick<TemporaryOffice, 'cli'>,
  answer: string,
  say: (line: string) => void,
  everyMs = 3000
): { stop(): Promise<void> } {
  let stopped = false;
  let wake: () => void = () => {};
  const loop = async () => {
    while (!stopped) {
      const items = await office
        .cli<{ id: string; text: string }[]>('inbox', 'list')
        .catch(() => []);
      for (const { id, text } of items) {
        // A notice, such as "[notification] …", asks for no answer
        if (OWN_ITEM.test(id) || /^\[(?!request\])\w+\]/.test(text)) continue;
        try {
          if (id.startsWith('staff-')) {
            await office.cli('approve', 'staff', id);
            say('  more staff was asked for: approved');
          } else {
            await office.cli('inbox', 'reply', id, answer);
            say('  a question was asked: answered');
          }
        } catch {
          // Decided or withdrawn in the meantime; else it is still there
        }
      }
      if (stopped) return;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, everyMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  };
  const running = loop();
  return {
    stop: () => {
      stopped = true;
      wake();
      return running;
    },
  };
}

function endOf(error: unknown): BenchmarkRun['ended'] {
  if (error instanceof OutOfTime) return 'out_of_time';
  const message = errorMessage(error);
  if (/^Timed out waiting/.test(message)) return 'out_of_time';
  return /: out of budget/.test(message) ? 'out_of_budget' : 'stopped';
}

function modelSeconds(events: OfficeEvent[]): number {
  const ms = events
    .filter(event => event.type === 'llm.call')
    .reduce(
      (sum, event) => sum + (event.data as { durationMs: number }).durationMs,
      0
    );
  return Math.round(ms / 100) / 10;
}

async function costOf(office: TemporaryOffice): Promise<number | undefined> {
  const usage = await office
    .api()
    .getUsage({})
    .catch(() => undefined);
  return usage?.totals.cost;
}

/** What of `total` was spent on each worker; the rest is the CEO's. */
async function costsOf(
  office: TemporaryOffice,
  total: number,
  events: OfficeEvent[]
): Promise<Costs | undefined> {
  try {
    const costs = new Map<string, number>();
    let left = total;
    for (const worker of workerIds(events)) {
      const { totals } = await office.api().getUsage({ worker });
      costs.set(worker, totals.cost);
      left -= totals.cost;
    }
    return costs.set(CEO, Math.max(0, left));
  } catch {
    return undefined;
  }
}
