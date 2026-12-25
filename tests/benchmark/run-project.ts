/** One project of the benchmark, in an office of its own, start to end. */
import * as path from 'path';
import type { BenchmarkRun } from '@ai-office/core/benchmarks';
import type { OfficeEvent } from '@ai-office/core/events';
import { type OfficeOptions, TestOffice } from '../e2e/harness';
import { measure } from '../eval/measure';
import { pictures, type SandboxRun } from './sandbox';
import { type BenchmarkProject, OFFICE } from './tests';

/** Well above what a project takes: it only ends one that never would. */
const TOKENS = 20_000_000;

const running = new Set<TestOffice>();

/** Stop the offices at work: left alone they go on, and go on costing money. */
export async function stopOffices(): Promise<void> {
  await Promise.all([...running].map(office => office.destroy()));
}

export interface ProjectOptions {
  round: number;
  /** The model, or a scenario in a test of the benchmark itself. */
  office: Pick<OfficeOptions, 'model' | 'scenario' | 'values'>;
  run: SandboxRun;
  /** `execution.runner` of the office. */
  runner: string;
  /** Whether the model has a price, so that a cost can be told. */
  priced: boolean;
  /** The most it may cost, in US dollars. */
  maxCost?: number | undefined;
  /** Instead of the project's own time. */
  minutes?: number | undefined;
  /** Where its pictures go. */
  folder: string;
  /** Leave the office, to look into. */
  keep?: boolean;
  say: (line: string) => void;
}

export interface ProjectOutcome {
  run: BenchmarkRun;
  /** Why it ended early. May name folders: not for the result. */
  error?: string;
  /** Files in `folder`. */
  pictures: string[];
  /** Where the office was kept. */
  office?: string;
}

class OutOfTime extends Error {}

export async function runProject(
  project: BenchmarkProject,
  options: ProjectOptions
): Promise<ProjectOutcome> {
  const { round, say } = options;
  const minutes = options.minutes ?? project.minutes;
  const execution = {
    ...(project.config.execution as object | undefined),
    runner: options.runner,
  };
  const office = await TestOffice.create({
    ...options.office,
    timeoutMs: minutes * 60_000,
    config: { ...OFFICE, ...project.config, execution },
  });
  running.add(office);
  let error: unknown;
  const answering = answerQuestions(office, project.answer, say);
  try {
    await inTime(minutes, () => workOn(office, project, options));
  } catch (thrown) {
    // Stuck, or out of time or money: what it got to is the result
    error = thrown;
  }
  try {
    await answering.stop();
    const root = office.projectRoot(project.name);
    const { events, metrics } = await measure(office);
    const checks = await project.check(root, options.run);
    const failed = checks.filter(check => !check.ok);
    const text = project.text?.(root);
    const cost = options.priced ? await costOf(office) : undefined;
    return {
      run: {
        test: project.test,
        round,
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
        ...(cost === undefined ? {} : { cost }),
        ...(text === undefined ? {} : { text }),
      },
      ...(error === undefined ? {} : { error: messageOf(error) }),
      pictures: project.browser
        ? await pictures(
            root,
            options.run,
            path.join(options.folder, `${project.test}-${round}`)
          )
        : [],
      ...(options.keep ? { office: path.dirname(office.home) } : {}),
    };
  } finally {
    await office.destroy(options.keep);
    running.delete(office);
  }
}

/** Submit the project and approve what is proposed, until it is completed. */
async function workOn(
  office: TestOffice,
  project: BenchmarkProject,
  { maxCost }: ProjectOptions
): Promise<void> {
  const { id } = await office.createProject(
    project.name,
    project.description,
    project.seed
  );
  await office.cli(
    'approve',
    'team',
    id,
    '--budget-tokens',
    String(TOKENS),
    ...(maxCost === undefined ? [] : ['--budget-cost', maxCost.toFixed(4)])
  );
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

/** Items of the inbox that the office makes up itself have such an id. */
const OWN_ITEM = /^(q-|resume-)/;

/**
 * Answer every question to the user the same way, and agree to staff that is
 * asked for, as long as the project runs.
 */
export function answerQuestions(
  office: Pick<TestOffice, 'cli'>,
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function endOf(error: unknown): BenchmarkRun['ended'] {
  if (error instanceof OutOfTime) return 'out_of_time';
  const message = messageOf(error);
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

async function costOf(office: TestOffice): Promise<number | undefined> {
  const usage = await office
    .cli<{ totals: { cost: number } }>('backend', 'usage')
    .catch(() => undefined);
  return usage === undefined
    ? undefined
    : Math.round(usage.totals.cost * 10_000) / 10_000;
}
