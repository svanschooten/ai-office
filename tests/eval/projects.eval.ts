/**
 * The evals: the fixed projects of `projects.ts`, each in its own office with
 * a real model. A project that isn't completed, or fails a check, is a
 * result, not a failed test; only a harness that can't run fails. Run by
 * hand; see `docs/testing.md`.
 */
import { matching, TestOffice } from '../e2e/harness';
import {
  list,
  positive,
  realModel,
  SMALL_PROJECT_CONFIG,
} from '../e2e/real-model';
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
const TOKENS = String(positive('AI_OFFICE_EVAL_TOKENS', 1_000_000));
/** How long each stage may take; the work itself is one stage. */
const MINUTES = positive('AI_OFFICE_EVAL_MINUTES', 60);
/** The sandbox the team runs code in, as in `execution.runner`. */
const RUNNER = process.env.AI_OFFICE_EVAL_RUNNER ?? 'auto';
/** Leave each office, its event log and its project, to look into. */
const KEEP = process.env.AI_OFFICE_EVAL_KEEP === '1';

describe('the evals', () => {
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

  for (const project of PROJECTS) {
    const run = only === undefined || only.includes(project.key) ? it : it.skip;
    run(project.key, async () => {
      const model = realModel('AI_OFFICE_EVAL');
      const started = Date.now();
      let completed = false;
      let id: string | undefined;
      let error: string | undefined;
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
        },
      });
      try {
        ({ id } = await office.createProject(
          project.name,
          project.description,
          project.seed
        ));
        await office.cli('approve', 'team', id, '--budget-tokens', TOKENS);
        await office.status(id, 'awaiting_plan_approval');
        await office.cli('approve', 'plan', id);
        await office.completed(id);
        completed = true;
      } catch (thrown) {
        // Stuck or out of time: what it got to is the result
        error =
          thrown instanceof Error
            ? thrown.message.split('\n')[0]
            : String(thrown);
      }
      // Work left unfinished still counts for what it gets right, and every
      // run has every check, also one that never got to the work
      const checks: Check[] = await project.check(
        office.projectRoot(project.name),
        node
      );
      const reached = await lastStatus(office, id);
      process.stdout.write(
        `EVAL-RESULT ${JSON.stringify({
          project: project.key,
          completed,
          reached,
          passed: checks.filter(check => check.ok).length,
          checks,
          seconds: Math.round((Date.now() - started) / 1000),
          model: model.model,
          models: model.models,
          ...(error === undefined ? {} : { error }),
          ...(KEEP ? { office: office.home } : {}),
        })}\n`
      );
    });
  }
});

/** The last status the project got to, if the log can still be read. */
async function lastStatus(
  office: TestOffice,
  projectId: string | undefined
): Promise<string | undefined> {
  if (projectId === undefined) return undefined;
  const events = await office.events().catch(() => []);
  const changes = matching(events, 'project.status_changed', { projectId });
  return (changes.at(-1)?.data as { to: string } | undefined)?.to;
}
