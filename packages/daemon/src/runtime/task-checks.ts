/**
 * Runs the checks of a task in the execution sandbox (ADR-022): the
 * project's, from `.ai-office/checks.yaml`, and those its owner's position
 * brings. It only runs and reports; what a failure means for the task is the
 * board's to decide.
 */

import {
  CHECKS_FILE_RESULT,
  fenced,
} from '@svanschooten/ai-office-core/checks';
import type {
  CheckDefinition,
  CheckResult,
} from '@svanschooten/ai-office-core/checks';
import {
  CHECKS_FILE,
  loadProjectChecks,
} from '@svanschooten/ai-office-core/config/checks';
import type { PositionConfig } from '@svanschooten/ai-office-core/config/positions';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../store/office-database';
import type { WorkerRecord } from '../store/repositories/workers';
import { CheckScripts } from './check-scripts';
import type { ExecutionRunner, RunResult } from './execution/types';
import type { ExecutionService } from './execution/service';
import { notifyUser, resolveNotices } from './user-notices';
import {
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';

/** How much of a check's output is kept, from its end. */
const FAILED_OUTPUT_CHARS = 4096;
/** A check that passed has little to show: its closing lines. */
const PASSED_OUTPUT_CHARS = 400;

/** Exit codes a container engine uses when the program never started. */
const ENGINE_EXIT_CODES: readonly (number | null)[] = [125, 126, 127];
/** How the engines, and starting one, report an error; a warning is none. */
const ENGINE_ERROR = /^(?:docker: |podman: |Error: |Failed to start )/m;

/** A check, and where it runs. */
interface Applied {
  check: CheckDefinition;
  /** Of the position the owner works from. */
  position: PositionConfig | undefined;
}

/** The checks to run, and what keeps others from it. */
interface Selected {
  applied: Applied[];
  /** Named by the task, and defined nowhere. */
  missing: string[];
  /** What is wrong with the project's file. */
  invalid: string | undefined;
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
  private readonly scripts: CheckScripts;

  constructor(private readonly deps: TaskChecksDeps) {
    this.scripts = new CheckScripts(deps.database);
  }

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
    const every = await this.every(own, workers);
    // Asked before the work starts: what the checks run is still the user's
    for (const { check } of every) await this.scripts.changed(project, check);
    return every.map(({ check, position }) =>
      position === undefined ? { check } : { check, position: position.id }
    );
  }

  /** The project's own checks, then those of the workers' positions. */
  private async every(
    own: readonly CheckDefinition[],
    workers: readonly WorkerRecord[]
  ): Promise<Applied[]> {
    const every: Applied[] = own.map(check => ({ check, position: undefined }));
    const seen = new Set<string>();
    for (const worker of workers) {
      const position = await this.positionOf(worker);
      if (position === undefined || seen.has(position.id)) continue;
      seen.add(position.id);
      for (const check of position.checks ?? []) {
        if (own.some(c => c.id === check.id)) continue;
        every.push({ check, position });
      }
    }
    return every;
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
    const selected = await this.select(project, owner, task);
    // A task that takes no checks says nothing about the file
    if (task.checks?.length !== 0) await this.report(project, selected.invalid);
    return this.runAll(project, selected, signal);
  }

  /**
   * Run every required check once on the result of a project, whatever its
   * tasks named: the project's own, and those of the workers' positions.
   */
  async runRequired(
    project: Project,
    workers: readonly WorkerRecord[],
    signal?: AbortSignal
  ): Promise<{ results: CheckResult[]; ofProject: string[] }> {
    const { checks, invalid } = this.ofProject(project);
    const applied = await this.every(checks, workers);
    await this.report(project, invalid);
    return {
      results: await this.runAll(
        project,
        {
          applied: applied.filter(a => a.check.required),
          missing: [],
          invalid,
        },
        signal
      ),
      ofProject: checks.filter(c => c.required).map(c => c.id),
    };
  }

  private async runAll(
    project: Project,
    { applied, missing, invalid }: Selected,
    signal: AbortSignal | undefined
  ): Promise<CheckResult[]> {
    const results: CheckResult[] = missing.map(id => ({
      id,
      command: '',
      required: true,
      outcome: 'not_run',
      reason: 'it is not defined any more',
    }));
    if (invalid !== undefined) {
      results.push({
        id: CHECKS_FILE_RESULT,
        command: '',
        required: true,
        outcome: 'not_run',
        reason: `${CHECKS_FILE} is not valid`,
      });
    }
    if (applied.length === 0) return results;

    const runner = await this.deps.execution().runner();
    const reason =
      runner === null ? (await this.deps.execution().status()).reason : '';
    for (const item of applied) {
      signal?.throwIfAborted();
      // Before it runs, as it may write files itself
      const changed = await this.scripts.changed(project, item.check);
      const result: CheckResult =
        runner === null
          ? { ...base(item.check), outcome: 'not_run', reason: reason ?? '' }
          : await runOne(runner, project, item, signal);
      if (changed.length === 0) {
        results.push(result);
        continue;
      }
      results.push({ ...result, changed });
      await this.reportChanged(project, item.check, changed);
    }
    return results;
  }

  private async select(
    project: Project,
    owner: WorkerRecord | undefined,
    task: Judged
  ): Promise<Selected> {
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
      const invalid = errorMessage(error);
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

  /** Tell the user that what a check runs was changed, once for each check. */
  private async reportChanged(
    project: Project,
    check: CheckDefinition,
    changed: readonly string[]
  ): Promise<void> {
    const { state, messages } = this.deps.database;
    const key = toldKey(project, check.id);
    if (((await state.get(key)) ?? '') !== '') return;
    await notifyUser(messages, {
      subject: `A file that the check ${check.id} runs was changed`,
      markdown: `The check \`${check.id}\` of ${project.name ?? 'a project'} runs ${changed.map(file => `\`${file}\``).join(', ')}, and that was changed since the work started. Until it is as you want it, the check may pass work that isn't good, or fail work that is.\n\nIf it is right as it is now, because you changed it or the project asks for it, accept it: with the button at the check in the web UI, or with \`ai-office task accept-script ${check.id} --project ${project.id}\`. If not, put the file back, for example with git, and tell the project manager with \`ai-office message send pm:${project.id} "<text>"\`. Until then you hear of this check once; \`ai-office task show <id>\` keeps showing it.`,
      projectId: project.id,
      metadata: { projectId: project.id, changedCheck: key },
    });
    await state.set(key, 'told');
  }

  /**
   * The user finds what a check runs right as it is: it no longer counts as
   * changed, and a later change is news. Gives the scripts that were changed.
   */
  async acceptScripts(
    project: Project,
    workers: readonly WorkerRecord[],
    checkId: string
  ): Promise<string[]> {
    const checks = (
      await this.every(this.ofProject(project).checks, workers)
    ).filter(({ check }) => check.id === checkId);
    if (checks.length === 0) throw new NotFoundError('Check', checkId);
    const files = new Set<string>();
    for (const { check } of checks) {
      const changed = await this.scripts.changed(project, check);
      for (const file of changed) files.add(file);
      await this.scripts.accept(project, check);
    }
    const { state, messages } = this.deps.database;
    const key = toldKey(project, checkId);
    await state.set(key, '');
    await resolveNotices(messages, 'changedCheck', key);
    return [...files];
  }

  /**
   * Tell the user of a file that can't be used, once for each thing wrong
   * with it; the same mistake again, after the file was good, is news.
   */
  private async report(
    project: Project,
    invalid: string | undefined
  ): Promise<void> {
    const { state, messages } = this.deps.database;
    const key = `invalid-checks:${project.id}`;
    const told = (await state.get(key)) ?? '';
    if (told === (invalid ?? '')) return;
    if (invalid === undefined) {
      await state.set(key, '');
      return;
    }
    await notifyUser(messages, {
      subject: `The checks of ${project.name ?? 'a project'} can't run`,
      markdown: `Tasks are handed in without the project's checks until this is fixed.\n\n${fenced(invalid)}`,
      projectId: project.id,
      metadata: { projectId: project.id },
    });
    await state.set(key, invalid);
  }
}

/** Where the office keeps that it told of a changed script of a check. */
function toldKey(project: Project, checkId: string): string {
  return `changed-check:${project.id}:${checkId}`;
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
  if (result.unprotectable === true) {
    // Code in the sandbox can cause this: no way around the checks
    return {
      ...base(check),
      outcome: 'failed',
      output: `The sandbox can't run in this project. ${result.stderr}`,
    };
  }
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
    // How long the check took, not what it waited for other sandboxes
    durationMs: Date.now() - started - (result.waitedMs ?? 0),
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
      ENGINE_ERROR.test(result.stderr)) ||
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
