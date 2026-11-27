/**
 * A small project with a real model, from submission to completion, within a
 * budget. Run by hand; see `docs/testing.md`.
 */
import * as fs from 'fs';
import { RealModel, TestOffice } from '../e2e/harness';

const env = process.env;

function realModel(): RealModel {
  const type = env.AI_OFFICE_SMOKE_TYPE ?? 'ollama';
  const model = env.AI_OFFICE_SMOKE_MODEL;
  if (model === undefined || model === '') {
    throw new Error(
      'Set AI_OFFICE_SMOKE_MODEL, e.g. AI_OFFICE_SMOKE_MODEL=qwen2.5:14b'
    );
  }
  const url = env.AI_OFFICE_SMOKE_URL;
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
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
    process.stdout.write(
      `${JSON.stringify(await office.cli('backend', 'usage'), null, 2)}\n`
    );
  });
});
