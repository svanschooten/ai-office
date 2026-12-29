/** `ai-office benchmark`: results as a person reads them, and as JSON. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { EXIT } from '../src/errors';
import { stubEmbedder } from '../../../tests/helpers/office';
import { runCli } from '../../../tests/helpers/cli';

const tokens = { input: 120_000, cached: 0, output: 2000 };

const coder = {
  position: 'coder',
  workers: 1,
  turns: { total: 4, failed: 0, cutShort: 1 },
  tokens,
  modelSeconds: 90,
  cost: 0.02,
  toolCalls: { total: 9, failed: 2 },
  tools: {
    write_file: { total: 5, failed: 2 },
    read_file: { total: 4, failed: 0 },
  },
  tasks: { done: 2, sentBack: 1, blocked: 0 },
};

const run = {
  test: 'haiku',
  version: 1,
  round: 1,
  ended: 'completed',
  checks: { passed: 4, total: 5, failed: ['three lines'] },
  seconds: 3900,
  tokens,
  modelSeconds: 100,
  toolCalls: { total: 9, failed: 2 },
  sentBack: 1,
  cost: 0.02,
  text: 'A dragon counts\nand counts\u001b[2J again',
  hired: [{ position: 'coder', count: 1 }],
  positions: [coder],
};

const base = {
  id: 'my-base',
  format: 2,
  // Later than any that comes with the office, as the newest is listed first
  startedAt: '2099-12-29T10:00:00.000Z',
  office: { version: '0.5.0', commit: 'abc123' },
  model: 'small-model',
  runs: 'local',
  hardware: 'An old PC',
  settings: {},
  team: [
    {
      position: 'coder',
      model: 'small-model',
      template: 'changed',
      hash: 'ab'.repeat(8),
    },
  ],
  results: [run, { ...run, round: 2 }],
};

const swap = {
  ...base,
  id: 'my-swap',
  startedAt: '2099-12-29T12:00:00.000Z',
  swap: { position: 'coder', model: 'big-model', against: 'my-base' },
  team: [
    {
      position: 'coder',
      model: 'big-model',
      template: 'shipped',
      hash: 'cd'.repeat(8),
    },
  ],
  results: [{ ...run, checks: { passed: 5, total: 5, failed: [] } }],
};

describe('ai-office benchmark', () => {
  let home: string;
  let app: OfficeApp;

  const save = (name: string, content: unknown) =>
    fs.writeFileSync(
      path.join(home, 'benchmarks', name),
      JSON.stringify(content)
    );
  const cli = (...args: string[]) => runCli(['benchmark', ...args], { home });
  const json = async (...args: string[]) => {
    const { code, out, err } = await cli(...args, '--json');
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    return JSON.parse(out);
  };

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-cli-benchmark-'));
    fs.mkdirSync(path.join(home, 'benchmarks'));
    save('my-base.json', base);
    save('my-swap.json', swap);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    // No test goes to the website
    config.global.benchmarks.shared = false;
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
    });
    await app.start();
  });

  afterEach(async () => {
    await app.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('lists results by what they compare with, and names a bad file', async () => {
    save('broken.json', { id: 'broken' });

    const { out } = await cli('list');
    expect(out).toMatch(
      /my-base +small-model +1\/12 +8\/10 +1 h 5 min +\$0\.020 +2099-12-29 +you/
    );
    expect(out).toContain('small-model, with big-model as coder');
    expect(out).toMatch(/claude-haiku-5-5 .* published/);
    expect(out.indexOf('as they are now')).toBeLessThan(
      out.indexOf('From before the benchmark')
    );
    expect(out).toContain('invalid: broken.json');
    expect((await cli('list', '--quiet')).out).not.toContain('One result:');

    const { results, invalid } = await json('list');
    expect(results[0]).toMatchObject({ id: 'my-swap', source: 'own' });
    expect(invalid).toEqual([
      { file: 'broken.json', error: expect.any(String) },
    ]);
  });

  it('switches the shared results on and off', async () => {
    const { out } = await cli('shared');
    expect(out).toContain('ai-office benchmark shared on');
    expect((await cli('list')).out).toContain(out.trim());

    expect(await json('shared', 'off')).toEqual({ enabled: false, newer: 0 });
    expect(
      fs.readFileSync(path.join(home, 'config', 'config.yaml'), 'utf8')
    ).toMatch(/benchmarks:\n +shared: false/);
    expect((await cli('shared', 'maybe')).code).toBe(EXIT.usage);
  });

  it('compares the results in one test', async () => {
    const { out } = await cli('show', 'haiku');
    expect(out).toContain('A haiku about a dragon and math.');
    expect(out).toMatch(/my-base +small-model +2\/2 +8\/10 .* An old PC/);

    const { test, results } = await json('show', 'haiku');
    expect(test).toBe('haiku');
    expect(
      results.every((r: { tests: unknown[] }) => r.tests.length === 1)
    ).toBe(true);
  });

  it('shows one result, and everything of one test in it', async () => {
    const { out } = await cli('show', 'my-base');
    expect(out).toContain('Ran on: An old PC');
    expect(out).toContain('haiku: three lines (2×)');
    expect(out).not.toContain('By position');

    const detail = (await cli('show', 'my-base', 'haiku')).out;
    expect(detail).toMatch(/coder +small-model +8 +2 +2 min +120k +2k/);
    expect(detail).toMatch(/By round\n.*\n1 +yes +4\/5 .*\n2 +yes +4\/5 /);
    expect(detail).toContain('coder: not as shipped: template');
    expect(detail).toContain('coder: calls that failed: write_file 4/10');
    // Written by a model: it can't drive the terminal
    expect(detail).toContain('  A dragon counts\n  and counts?[2J again');

    const swapped = (await cli('show', 'my-swap', 'haiku')).out;
    expect(swapped).toContain('A swap of the coder, to compare with my-base');
    expect(swapped).toContain('completed 2/2, checks 8/10, time 1 h 5 min');
    expect((await json('show', 'my-swap', 'haiku')).tests).toHaveLength(1);
  });

  it('says what there is when it has no such result or test', async () => {
    const unknown = await cli('show', 'nope');
    expect(unknown.code).toBe(EXIT.notFound);
    expect(unknown.err).toContain('ai-office benchmark list');
    const missing = await cli('show', 'my-base', 'website');
    expect(missing.code).toBe(EXIT.notFound);
    expect(missing.err).toContain('It has haiku');
    const reversed = await cli('show', 'haiku', 'my-base');
    expect(reversed.code).toBe(EXIT.usage);
    expect(reversed.err).toContain('Give the result first');
  });
});
