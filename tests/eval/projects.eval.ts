/**
 * The evals: the fixed projects of `projects.ts`, each in its own office with
 * a real model. A project that isn't completed, or fails a check, is a
 * result, not a failed test; only a harness that can't run fails. Each run
 * is written to `test-data/evals/`. Run by hand; see `docs/testing.md`.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { OfficeEvent } from '@ai-office/core/events';
import type { LessonProposal } from '@ai-office/contract';
import { matching, TestOffice } from '../e2e/harness';
import {
  lessons,
  list,
  positive,
  realModel,
  SMALL_PROJECT_CONFIG,
} from '../e2e/real-model';
import { type Answer, metrics, type Notice, type RunMetrics } from './metrics';
import { type Check, PROJECTS } from './projects';
import { nodeRunner, type NodeRun } from './sandbox';

/** Which projects run: `AI_OFFICE_EVAL_PROJECTS=library,mixed`, or all. */
const only = list(process.env.AI_OFFICE_EVAL_PROJECTS);
const unknown = (only ?? []).filter(
  key => !PROJECTS.some(project => project.key === key)
);
if (unknown.length > 0) {
  throw new Error(
    `AI_OFFICE_EVAL_PROJECTS: no project ${unknown.join(', ')} (${PROJECTS.map(p => p.key).join(', ')})`
  );
}
// Well above what a project takes, so that the budget doesn't cut a run
// short; what it took is measured
const TOKENS = positive('AI_OFFICE_EVAL_TOKENS', 3_000_000);
/** How long each stage may take; the work itself is one stage. */
const MINUTES = positive('AI_OFFICE_EVAL_MINUTES', 60);
/** The sandbox the team runs code in, as in `execution.runner`. */
const RUNNER = process.env.AI_OFFICE_EVAL_RUNNER ?? 'auto';
/** What the office's positions have learned: `coder=Work on copies.` */
const LESSONS = lessons('AI_OFFICE_EVAL_LESSONS');
/** Let each office draft lessons from its completed project. */
const DRAFT = process.env.AI_OFFICE_EVAL_DRAFT === '1';
/** Leave each office, its event log and its project, to look into. */
const KEEP = process.env.AI_OFFICE_EVAL_KEEP === '1';
const ROOT = path.resolve(__dirname, '../..');

type Drafted = Pick<LessonProposal, 'position' | 'text' | 'review'>;

/** One project of a run. */
interface ProjectResult {
  project: string;
  /** The status the project got to last; `null` before it was created. */
  reached: string | null;
  checks: { passed: number; total: number; each: Check[] };
  metrics: RunMetrics;
  /** The lessons drafted from it, with `AI_OFFICE_EVAL_DRAFT=1`. */
  drafted?: Drafted[];
  /** Why the drafts weren't read, when drafting was on: then `drafted` is left out. */
  draftError?: string;
  /** Why the harness stopped waiting, when it did. */
  error?: string;
  /** Where the office was kept, with `AI_OFFICE_EVAL_KEEP=1`. */
  office?: string;
}

describe('the evals', () => {
  const model = realModel('AI_OFFICE_EVAL');
  const startedAt = new Date().toISOString();
  const file = path.join(
    ROOT,
    'test-data/evals',
    `${startedAt.replace(/[:.]/g, '-')}-${model.model.replace(/[^\w.-]+/g, '_')}.json`
  );
  const results: ProjectResult[] = [];

  /** The run so far: written after each project, so a crash loses little. */
  function save(): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const run = {
      startedAt,
      commit: commit(),
      model: model.model,
      models: model.models,
      backend: model.backend.type,
      settings: {
        minutes: MINUTES,
        tokens: TOKENS,
        runner: RUNNER,
        ...(LESSONS.length === 0 ? {} : { lessons: LESSONS }),
        ...(DRAFT ? { draft: true } : {}),
      },
      projects: results,
    };
    fs.writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  }

  /** How the checks run the team's code: in the same sandbox as the team. */
  let node: NodeRun;
  beforeAll(async () => {
    node = await nodeRunner(RUNNER);
  });
  let office: TestOffice | undefined;
  afterEach(async () => {
    await office?.destroy(KEEP);
    office = undefined;
  });
  afterAll(() => {
    if (results.length > 0) process.stdout.write(`EVAL-RUN ${file}\n`);
  });

  for (const project of PROJECTS) {
    const run = only === undefined || only.includes(project.key) ? it : it.skip;
    run(project.key, async () => {
      let error: string | undefined;
      let projectId: string | undefined;
      office = await TestOffice.create({
        model,
        timeoutMs: MINUTES * 60_000,
        config: {
          ...SMALL_PROJECT_CONFIG,
          execution: { runner: RUNNER },
          // How a team recovers is part of how well it works: a project
          // where nothing moves for 10 minutes gets its manager asked, as in
          // a real office (where it's 30)
          stall: { minutes: 10 },
          lessons: { enabled: DRAFT },
        },
      });
      // Not a result when these fail: the run would measure something else
      for (const { position, text } of LESSONS) {
        await office.cli('lesson', 'add', position, text);
      }
      try {
        const { id } = await office.createProject(
          project.name,
          project.description,
          project.seed
        );
        projectId = id;
        await office.cli(
          'approve',
          'team',
          id,
          '--budget-tokens',
          String(TOKENS)
        );
        await office.status(id, 'awaiting_plan_approval');
        await office.cli('approve', 'plan', id);
        await office.status(id, 'completed');
      } catch (thrown) {
        // Stuck or out of time: what it got to is the result. A command's
        // own message comes after its first line; the end of a long log
        // matters less
        const message =
          thrown instanceof Error ? thrown.message : String(thrown);
        error = message.length > 2000 ? `${message.slice(0, 2000)}…` : message;
      }
      if (projectId !== undefined && error === undefined) {
        // The lead's turn that completed the project ends after it, and is
        // counted once it has; a turn that doesn't end isn't the project's
        // failure, so it sets no error
        await office.completed(projectId).catch(() => undefined);
      }
      // A draft that can't be read, or isn't done in time, is no reason to
      // lose the rest of the result, and is not the same as none drafted
      let drafted: Drafted[] | undefined;
      let draftError: string | undefined;
      if (DRAFT && error === undefined) {
        try {
          drafted = await drafts(office);
        } catch (thrown) {
          draftError =
            thrown instanceof Error ? thrown.message : String(thrown);
          console.warn('Could not read the drafts', thrown);
        }
      }
      // Work left unfinished still counts for what it gets right, and every
      // run has every check, also one that never got to the work
      const checks: Check[] = await project.check(
        office.projectRoot(project.name),
        node
      );
      const events = await office.events().catch((): OfficeEvent[] => []);
      const inbox = await office
        .cli<Notice[]>('inbox', 'list')
        .catch((): Notice[] => []);
      const result: ProjectResult = {
        project: project.key,
        reached: lastStatus(events),
        checks: {
          passed: checks.filter(check => check.ok).length,
          total: checks.length,
          each: checks,
        },
        metrics: metrics(
          events,
          inbox,
          // Unread answers measure nothing, not zero
          await answers(office, events).catch((error: unknown) => {
            console.warn('Could not read the answers', error);
            return null;
          })
        ),
        ...(drafted === undefined ? {} : { drafted }),
        ...(draftError === undefined ? {} : { draftError }),
        ...(error === undefined ? {} : { error }),
        ...(KEEP ? { office: office.home } : {}),
      };
      results.push(result);
      save();
      process.stdout.write(`EVAL-RESULT ${JSON.stringify(result)}\n`);
    });
  }
});

/**
 * How long the CEO may take to draft: a call that times out each of its four
 * tries, at the 240 seconds of `real-model.ts`, still fits.
 */
const DRAFT_MINUTES = 20;

/**
 * What the CEO drafted from the completed project: it was asked to before the
 * lead's last turn ended, so it is done once nothing waits for it. Throws when
 * it is still busy at the deadline, as the drafts may not be in yet.
 */
async function drafts(office: TestOffice): Promise<Drafted[]> {
  const deadline = Date.now() + DRAFT_MINUTES * 60_000;
  const busy = async () => {
    const { ceo } = await office.api().getOfficeStatus();
    return ceo.queueDepth > 0 || ceo.status !== 'idle';
  };
  while (await busy()) {
    if (Date.now() >= deadline) {
      throw new Error(
        `The CEO was still busy after ${DRAFT_MINUTES} minutes, so its drafts may not be in`
      );
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  const proposals = await office.cli<LessonProposal[]>('lesson', 'proposals');
  return proposals.map(({ position, text, review }) => ({
    position,
    text,
    review,
  }));
}

/** Every answer the project's workers stored, terminated workers' too. */
async function answers(
  office: TestOffice,
  events: OfficeEvent[]
): Promise<Answer[]> {
  const api = office.api();
  const all: Answer[] = [];
  for (const hired of matching(events, 'worker.hired')) {
    const workerId = hired.workerId;
    if (workerId === undefined) continue;
    let cursor: string | undefined;
    do {
      const page = await api.getWorkersByIdHistory(workerId, {
        cursor,
        limit: 200,
      });
      for (const entry of page.items) {
        if (entry.role === 'assistant') {
          all.push({
            workerId,
            content: entry.content,
            createdAt: entry.createdAt,
          });
        }
      }
      cursor = page.nextCursor;
    } while (cursor !== undefined);
  }
  return all;
}

/**
 * The commit the run was made from, to compare runs by, with `-dirty` when
 * tracked files were changed since.
 */
function commit(): string | undefined {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  try {
    const head = git('rev-parse', '--short', 'HEAD');
    const changed = git('status', '--porcelain', '--untracked-files=no');
    return changed === '' ? head : `${head}-dirty`;
  } catch {
    return undefined;
  }
}

/** The status the office's one project got to last. */
function lastStatus(events: OfficeEvent[]): string | null {
  const changes = matching(events, 'project.status_changed');
  const last = changes.at(-1)?.data as { to: string } | undefined;
  if (last !== undefined) return last.to;
  return matching(events, 'project.created').length > 0 ? 'created' : null;
}
