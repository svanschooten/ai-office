/**
 * Small projects with a real model, from submission to completion, within a
 * budget and a time limit. Run by hand; see `docs/testing.md`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { matching, RealModel, TestOffice } from '../e2e/harness';

const env = process.env;

/** `ceo=a,project-manager=b` as a map. */
function perPosition(spec: string | undefined): Record<string, string> {
  const models: Record<string, string> = {};
  for (const pair of (spec ?? '').split(',')) {
    const [position, model] = pair.split('=').map(part => part.trim());
    if (position && model) models[position] = model;
  }
  return models;
}

function realModel(): RealModel {
  const type = env.AI_OFFICE_SMOKE_TYPE ?? 'openai-compatible';
  // The shipped model
  const model = env.AI_OFFICE_SMOKE_MODEL ?? 'qwen3.5-4b';
  // LM Studio on this machine, as in the shipped backends.yaml
  const url =
    env.AI_OFFICE_SMOKE_URL ??
    (type === 'openai-compatible' ? 'http://localhost:1234/v1' : undefined);
  const key = env.AI_OFFICE_SMOKE_API_KEY_ENV;
  return {
    model,
    models: perPosition(env.AI_OFFICE_SMOKE_MODELS),
    backend: {
      type,
      ...(url === undefined ? {} : { url }),
      ...(key === undefined ? {} : { api_key_env: key }),
      // As the shipped lmstudio backend
      limits: { max_tokens_per_call: 4096 },
    },
  };
}

/** One small project, and how to tell it was done. */
interface SmokeProject {
  key: string;
  name: string;
  description: string;
  /** How long each step may take, by default. */
  minutes: number;
  /** Files in the project folder before the team starts. */
  seed?: Record<string, string>;
  check(root: string): void;
}

/** The lines of a file that aren't blank or a heading. */
function lines(file: string): string[] {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#'));
}

const TYPOS = ['Teh', 'Pleese', 'tiem', 'befor'];

const PROJECTS: SmokeProject[] = [
  {
    // A writer
    key: 'haiku',
    name: 'Haiku',
    description:
      'Write three haiku about offices into haiku.md. One writer is enough; ask no questions.',
    minutes: 15,
    check: root => {
      // Three haiku: nine lines of verse, whatever headings come with them
      expect(lines(path.join(root, 'haiku.md')).length).toBeGreaterThanOrEqual(
        9
      );
    },
  },
  {
    // A coder
    key: 'page',
    name: 'Office hours',
    description:
      'Make index.html: a web page titled "Office hours" with a table of the opening hours, Monday to Friday, 9:00 to 17:00. One coder is enough; ask no questions.',
    minutes: 15,
    check: root => {
      const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
      expect(page).toMatch(/<table/i);
      expect(page).toMatch(/Monday/);
      expect(page).toMatch(/Friday/);
    },
  },
  {
    // A proofreader, working from a file that is there
    key: 'proofread',
    name: 'Memo',
    description:
      'Correct the spelling mistakes in memo.txt and save the corrected memo as memo-fixed.md. One proofreader is enough; ask no questions.',
    minutes: 15,
    seed: {
      'memo.txt':
        'Teh office opens at nine. Pleese bring your badge and keep the kitchen tidy.\nMeetings start on tiem; the agenda is sent the day befor.\n',
    },
    check: root => {
      const memo = fs.readFileSync(path.join(root, 'memo-fixed.md'), 'utf8');
      for (const typo of TYPOS) {
        expect(memo).not.toMatch(new RegExp(`\\b${typo}\\b`));
      }
      expect(memo).toMatch(/badge/);
      expect(memo).toMatch(/kitchen/);
    },
  },
];

/** Which projects run: `AI_OFFICE_SMOKE_PROJECTS=haiku,page`, or all. */
const only = env.AI_OFFICE_SMOKE_PROJECTS?.split(',').map(key => key.trim());
const TOKENS = env.AI_OFFICE_SMOKE_TOKENS ?? '600000';

describe('a small project with a real model', () => {
  let office: TestOffice | undefined;
  afterEach(async () => {
    await office?.destroy();
    office = undefined;
  });

  for (const project of PROJECTS) {
    const run = only === undefined || only.includes(project.key) ? it : it.skip;
    run(`${project.key}: runs to completion within its budget`, async () => {
      const model = realModel();
      const minutes = Number(env.AI_OFFICE_SMOKE_MINUTES ?? project.minutes);
      const started = Date.now();
      let ok = false;
      office = await TestOffice.create({
        model,
        timeoutMs: minutes * 60_000,
        // A small project: a short context keeps each call quick, also for
        // a small model on a CPU, and a confused turn ends instead of looping
        config: {
          turns: { mail_batch: 3, mail_tokens: 1500 },
          budgets: { turn: { max_steps: 8, max_tokens: 40_000 } },
          context: { max_entry_chars: 2000, max_summary_chars: 1000 },
          // A call to a small model takes up to about 2 minutes; one that
          // hangs is tried again well before the step's time is up
          model_calls: { timeout_seconds: 240 },
        },
      });
      try {
        const { id, root } = await office.createProject(
          project.name,
          project.description
        );
        for (const [file, text] of Object.entries(project.seed ?? {})) {
          fs.writeFileSync(path.join(root, file), text);
        }
        await office.cli('approve', 'team', id, '--budget-tokens', TOKENS);
        await office.status(id, 'awaiting_plan_approval');
        await office.cli('approve', 'plan', id);
        const completed = await office.status(id, 'completed');
        // The lead completes the project inside a turn, whose usage is only
        // saved when that turn ends
        const lead = matching(await office.events(), 'turn.started', {
          actor: completed.actor,
        }).filter(e => e.seq < completed.seq);
        const { turnId } = lead.at(-1)!.data as { turnId: string };
        await office.event('turn.finished', { turnId });

        project.check(root);
        expect(await office.cli('events', 'verify')).toMatchObject({
          ok: true,
        });
        ok = true;
      } finally {
        // One line per project, to compare runs by
        const usage = await office.cli('backend', 'usage').catch(() => null);
        process.stdout.write(
          `SMOKE-RESULT ${JSON.stringify({
            project: project.key,
            ok,
            seconds: Math.round((Date.now() - started) / 1000),
            model: model.model,
            models: model.models,
            usage,
          })}\n`
        );
      }
    });
  }
});
