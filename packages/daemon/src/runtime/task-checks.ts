/**
 * Runs the checks of a task in the execution sandbox (ADR-022): the
 * project's, from `.ai-office/checks.yaml`, and those its owner's position
 * brings. It only runs and reports; what a failure means for the task is the
 * board's to decide.
 */

import type {
  CheckDefinition,
  CheckResult,
  CheckRun,
} from '@ai-office/core/checks';
import { failedChecks } from '@ai-office/core/checks';
import { CHECKS_FILE, loadProjectChecks } from '@ai-office/core/config/checks';
import type { PositionConfig } from '@ai-office/core/config/positions';
import { Logger } from '@ai-office/core/logger';
import type { Project } from '@ai-office/core/types';
import type { OfficeDatabase } from '../store/office-database';
import type { WorkerRecord } from '../store/repositories/workers';
import type { ExecutionRunner, RunResult } from './execution/types';
import type { ExecutionService } from './execution/service';
import { notifyUserOnce } from './user-notices';

/** How much of a check's output is kept, from its end. */
const FAILED_OUTPUT_CHARS = 4096;
/** A check that passed has little to show: its closing lines. */
const PASSED_OUTPUT_CHARS = 400;

/** Exit codes a container engine uses when the program never started. */
const ENGINE_EXIT_CODES: readonly (number | null)[] = [125, 126, 127];

/** A check, and where it runs. */
interface Applied {
  check: CheckDefinition;
  /** Of the position the owner works from. */
  position: PositionConfig | undefined;
}

export interface TaskChecksDeps {
  database: OfficeDatabase;
  execution: () => Pick<ExecutionService, 'runner' | 'status'>;
}

/** What the checks look at of a task. */
interface Judged {
  checks?: string[] | undefined;
}

export class TaskChecks {
  constructor(private readonly deps: TaskChecksDeps) {}

  /**
   * The checks a project's tasks can be judged by: its own, then those of
   * the given workers' positions, with whose tasks they are for. A file that
   * can't be read counts as none here.
   */
  async offered(
    project: Project,
    workers: readonly WorkerRecord[]
  ): Promise<{ check: CheckDefinition; position?: string }[]> {
    const own = this.ofProject(project).checks;
    const offered: { check: CheckDefinition; position?: string }[] = own.map(
      check => ({ check })
    );
    const seen = new Set<string>();
    for (const worker of workers) {
      const position = await this.positionOf(worker);
      if (position === undefined || seen.has(position.id)) continue;
      seen.add(position.id);
      for (const check of position.checks ?? []) {
        if (own.some(c => c.id === check.id)) continue;
        offered.push({ check, position: position.id });
      }
    }
    return offered;
  }

  /** The checks a task of `owner` is judged by. */
  async applying(
    project: Project,
    owner: WorkerRecord | undefined,
    task: Judged
  ): Promise<CheckDefinition[]> {
    return (await this.select(project, owner, task)).applied.map(a => a.check);
  }

  /**
   * Run a task's checks, one after another. Without a sandbox they are
   * reported as not run, never as passed. Throws when `signal` stops them.
   */
  async run(
    project: Project,
    owner: WorkerRecord | undefined,
    task: Judged,
    signal?: AbortSignal
  ): Promise<CheckResult[]> {
    const { applied, missing, invalid } = await this.select(
      project,
      owner,
      task
    );
    const results: CheckResult[] = missing.map(id => ({
      id,
      command: '',
      required: true,
      outcome: 'not_run',
      reason: 'it is not defined any more',
    }));
    if (invalid !== undefined) {
      results.push({
        id: 'checks-file',
        command: '',
        required: true,
        outcome: 'not_run',
        reason: `${CHECKS_FILE} is not valid`,
      });
      await this.tellUser(project, invalid);
    }
    if (applied.length === 0) return results;

    const runner = await this.deps.execution().runner();
    const reason =
      runner === null ? (await this.deps.execution().status()).reason : '';
    for (const item of applied) {
      signal?.throwIfAborted();
      results.push(
        runner === null
          ? { ...base(item.check), outcome: 'not_run', reason: reason ?? '' }
          : await runOne(runner, project, item, signal)
      );
    }
    return results;
  }

  /**
   * Whether the required checks that failed in a run are defined otherwise
   * now: the user changed or dropped one, so what it found may not hold.
   */
  async outdated(
    project: Project,
    owner: WorkerRecord | undefined,
    task: Judged,
    run: CheckRun
  ): Promise<boolean> {
    const now = await this.applying(project, owner, task);
    return failedChecks(run).some(result => {
      const check = now.find(c => c.id === result.id);
      return (
        check === undefined ||
        !check.required ||
        check.command !== result.command ||
        check.timeout_seconds !== result.timeoutSeconds ||
        check.image !== result.image
      );
    });
  }

  private async select(
    project: Project,
    owner: WorkerRecord | undefined,
    task: Judged
  ): Promise<{
    applied: Applied[];
    /** Named by the task, and defined nowhere. */
    missing: string[];
    invalid: string | undefined;
  }> {
    const position =
      owner === undefined ? undefined : await this.positionOf(owner);
    const { checks, invalid } = this.ofProject(project);
    const all = [
      ...checks,
      ...(position?.checks ?? []).filter(
        c => !checks.some(own => own.id === c.id)
      ),
    ];
    const named = task.checks;
    return {
      applied: all
        .filter(c => named?.includes(c.id) ?? true)
        .map(check => ({ check, position })),
      // With a broken file, which ones are missing can't be told
      missing:
        invalid === undefined
          ? (named ?? []).filter(id => !all.some(c => c.id === id))
          : [],
      invalid: named?.length === 0 ? undefined : invalid,
    };
  }

  private ofProject(project: Project): {
    checks: CheckDefinition[];
    invalid?: string;
  } {
    try {
      return { checks: loadProjectChecks(project.rootDirectory) };
    } catch (error) {
      const invalid = error instanceof Error ? error.message : String(error);
      Logger.warn('Could not read the checks of a project', {
        projectId: project.id,
        error: invalid,
      });
      return { checks: [], invalid };
    }
  }

  /** The template a worker works from: the version it is pinned to. */
  private async positionOf(
    worker: WorkerRecord
  ): Promise<PositionConfig | undefined> {
    const version = worker.config.template_version;
    return version === undefined
      ? undefined
      : this.deps.database.templateVersions.get(version);
  }

  private async tellUser(project: Project, invalid: string): Promise<void> {
    await notifyUserOnce(
      this.deps.database.messages,
      {
        subject: `The checks of ${project.name ?? 'a project'} can't run`,
        markdown: `Tasks are handed in without the project's checks until this is fixed.\n\n${invalid}`,
        projectId: project.id,
        metadata: { projectId: project.id, invalidChecks: invalid },
      },
      ''
    );
  }
}

function base(
  check: CheckDefinition
): Pick<
  CheckResult,
  'id' | 'command' | 'required' | 'timeoutSeconds' | 'image'
> {
  return {
    id: check.id,
    command: check.command,
    required: check.required,
    timeoutSeconds: check.timeout_seconds,
    ...(check.image === undefined ? {} : { image: check.image }),
  };
}

async function runOne(
  runner: ExecutionRunner,
  project: Project,
  { check, position }: Applied,
  signal: AbortSignal | undefined
): Promise<CheckResult> {
  const image = check.image ?? position?.execution?.image;
  const forbidden = position?.workspace?.forbidden_paths;
  const started = Date.now();
  const result = await runner.run({
    cmd: 'sh',
    // One stream, in the order it was printed; what is left on stderr then
    // comes from the sandbox itself
    args: ['-c', `exec 2>&1\n${check.command}`],
    workspace: project.rootDirectory,
    timeoutMs: check.timeout_seconds * 1000,
    network: 'none',
    keep: 'end',
    ...(image === undefined ? {} : { image }),
    ...(forbidden === undefined ? {} : { forbiddenPaths: forbidden }),
    ...(signal === undefined ? {} : { signal }),
  });
  signal?.throwIfAborted();
  if (neverStarted(result)) {
    return {
      ...base(check),
      outcome: 'not_run',
      reason: tail(result.stderr, PASSED_OUTPUT_CHARS) || 'it did not start',
    };
  }
  const passed = result.exitCode === 0;
  const output = tail(
    [result.stdout, result.stderr].filter(s => s.trim() !== '').join('\n'),
    passed ? PASSED_OUTPUT_CHARS : FAILED_OUTPUT_CHARS
  );
  return {
    ...base(check),
    outcome: passed ? 'passed' : 'failed',
    ...(result.exitCode === null ? {} : { exitCode: result.exitCode }),
    ...(result.timedOut ? { timedOut: true } : {}),
    durationMs: Date.now() - started,
    ...(output === '' ? {} : { output }),
  };
}

/** The sandbox failed, not the command: no image, or no such engine. */
function neverStarted(result: RunResult): boolean {
  if (result.timedOut) return false;
  if (result.exitCode === null) return true;
  if (result.exitCode === 0) return false;
  return (
    (ENGINE_EXIT_CODES.includes(result.exitCode) &&
      result.stderr.trim() !== '') ||
    result.stderr.startsWith('bwrap: ')
  );
}

/* eslint-disable no-control-regex -- terminal codes are what it removes */
/** The end of an output, without terminal codes. */
function tail(text: string, max: number): string {
  const plain = text
    .replace(
      /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-_])/g,
      ''
    )
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    .trim();
  return plain.length <= max ? plain : `…${plain.slice(1 - max)}`;
}
/* eslint-enable no-control-regex */
