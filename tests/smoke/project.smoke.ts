/**
 * Small projects with a real model, from submission to completion, within a
 * budget and a time limit. Run by hand; see `docs/testing.md`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { matching, RealModel, TestOffice } from '../e2e/harness';

const env = process.env;

/** The shipped positions, by id. */
const POSITIONS = fs
  .readdirSync(path.resolve(__dirname, '../../packages/core/positions'))
  .map(file => path.parse(file).name);

/** A comma-separated list, or undefined when it is unset or empty. */
function list(value: string | undefined): string[] | undefined {
  const items = (value ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(item => item !== '');
  return items.length === 0 ? undefined : items;
}

/** `ceo=a,project-manager=b` as a map; a typo fails rather than goes unused. */
function perPosition(spec: string | undefined): Record<string, string> {
  const models: Record<string, string> = {};
  for (const pair of list(spec) ?? []) {
    const [position, model] = pair.split('=').map(part => part.trim());
    if (!position || !model) {
      throw new Error(
        `AI_OFFICE_SMOKE_MODELS: "${pair}" is not position=model`
      );
    }
    if (!POSITIONS.includes(position)) {
      throw new Error(
        `AI_OFFICE_SMOKE_MODELS: no position "${position}" (${POSITIONS.join(', ')})`
      );
    }
    models[position] = model;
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

/** How many words a line has. */
const words = (line: string) => line.split(/\s+/).length;

const TYPOS = ['Teh', 'Pleese', 'tiem', 'befor'];
/** The words the typos stand for. */
const FIXES = ['The', 'Please', 'time', 'before'];

const PROJECTS: SmokeProject[] = [
  {
    // A writer
    key: 'haiku',
    name: 'Haiku',
    description:
      'Write three haiku about offices into haiku.md. One writer is enough; ask no questions.',
    minutes: 15,
    check: root => {
      // Three haiku: nine short lines of verse, whatever headings or titles
      // come with them, and no paragraph of prose
      const text = lines(path.join(root, 'haiku.md'));
      expect(
        text.filter(line => words(line) <= 10).length
      ).toBeGreaterThanOrEqual(9);
      expect(text.filter(line => words(line) > 15)).toEqual([]);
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
        expect(memo).not.toMatch(new RegExp(`\\b${typo}\\b`, 'i'));
      }
      // Corrected, not left out
      for (const word of FIXES) {
        expect(memo).toMatch(new RegExp(`\\b${word}\\b`, 'i'));
      }
      expect(memo).toMatch(/badge/);
      expect(memo).toMatch(/kitchen/);
    },
  },
];

/** Which projects run: `AI_OFFICE_SMOKE_PROJECTS=haiku,page`, or all. */
const only = list(env.AI_OFFICE_SMOKE_PROJECTS);
const unknown = (only ?? []).filter(
  key => !PROJECTS.some(project => project.key === key)
);
if (unknown.length > 0) {
  throw new Error(
    `AI_OFFICE_SMOKE_PROJECTS: no project ${unknown.join(', ')} (${PROJECTS.map(p => p.key).join(', ')})`
  );
}
/** A positive number from the environment, or `fallback` when unset. */
function positive(name: string, fallback: number): number {
  const value = env[name];
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  if (!(n > 0)) throw new Error(`${name}: "${value}" is not a positive number`);
  return n;
}
const TOKENS = String(positive('AI_OFFICE_SMOKE_TOKENS', 600_000));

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
      const minutes = positive('AI_OFFICE_SMOKE_MINUTES', project.minutes);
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
          project.description,
          project.seed
        );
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
