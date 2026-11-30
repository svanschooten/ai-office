/**
 * A small project with a real model, from submission to completion, within a
 * budget. Run by hand; see `docs/testing.md`.
 */
import * as fs from 'fs';
import { RealModel, TestOffice } from '../e2e/harness';

const env = process.env;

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
    backend: {
      type,
      ...(url === undefined ? {} : { url }),
      ...(key === undefined ? {} : { api_key_env: key }),
    },
  };
}

const MINUTES = Number(env.AI_OFFICE_SMOKE_MINUTES ?? 30);
const TOKENS = env.AI_OFFICE_SMOKE_TOKENS ?? '1000000';

describe('a small project with a real model', () => {
  let office: TestOffice;
  afterAll(() => office?.destroy());

  it('runs to completion within its budget', async () => {
    office = await TestOffice.create({
      model: realModel(),
      timeoutMs: MINUTES * 60_000,
      // A small project: a short context keeps each call quick, also for a
      // small model on a CPU, and a confused turn ends instead of looping
      config: {
        turns: { mail_batch: 3, mail_tokens: 1500 },
        budgets: { turn: { max_steps: 8, max_tokens: 40_000 } },
        context: { max_entry_chars: 2000, max_summary_chars: 1000 },
      },
    });
    const { id, root } = await office.createProject(
      'Haiku',
      'Write three haiku about offices into haiku.md. One writer is enough; ask no questions.'
    );
    await office.cli('approve', 'team', id, '--budget-tokens', TOKENS);
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);
    await office.status(id, 'completed');

    expect(fs.readdirSync(root)).toContain('haiku.md');
    // Three haiku: nine lines of verse, whatever headings come with them
    const verse = fs
      .readFileSync(`${root}/haiku.md`, 'utf8')
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '' && !line.startsWith('#'));
    expect(verse.length).toBeGreaterThanOrEqual(9);
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
    process.stdout.write(
      `${JSON.stringify(await office.cli('backend', 'usage'), null, 2)}\n`
    );
  });
});
