import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BenchmarkResult } from '@svanschooten/ai-office-core/benchmarks';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { RunLog } from '@svanschooten/ai-office-daemon/runtime/benchmark-runs';
import { commit } from '../../src/benchmark/measure';
import type { RunOptions } from '../../src/benchmark/options';
import { setupsOf } from '../../src/benchmark/positions';
import {
  changedSince,
  picturesOf,
  resumedRun,
} from '../../src/benchmark/resume';
import { runBenchmark } from '../../src/benchmark/run';

const { version } = JSON.parse(
  fs.readFileSync(path.join(packageRoot(), 'package.json'), 'utf8')
) as { version: string };
const id = '20261229t1000-some-model';
const startedAt = '2026-12-29T10:00:00.000Z';
const KEY = 'BENCHMARK_TEST_KEY';
const options: RunOptions = {
  base: true,
  provider: 'openai',
  model: 'some-model',
  apiKeyEnv: KEY,
  price: { input_per_mtok: 1, output_per_mtok: 1 },
  maxCost: 2,
  tests: ['haiku'],
  rounds: 2,
};
const had = (over: Partial<BenchmarkResult> = {}): BenchmarkResult => {
  const made = commit();
  return {
    format: 2,
    id,
    startedAt,
    office: { version, ...(made === undefined ? {} : { commit: made }) },
    model: 'some-model',
    runs: 'hosted',
    settings: {},
    results: [
      {
        test: 'haiku',
        version: 1,
        round: 1,
        ended: 'completed',
        checks: { passed: 5, total: 5, failed: [] },
        seconds: 60,
        cost: 0.5,
        tokens: { input: 10, cached: 0, output: 1 },
        toolCalls: { total: 1, failed: 0 },
      },
    ],
    ...over,
  };
};

describe('going on with a run that was stopped', () => {
  let home: string;
  let folder: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-resume-'));
    folder = path.join(home, 'benchmarks', id);
    fs.mkdirSync(folder, { recursive: true });
    process.env[KEY] = 'x';
  });
  afterEach(() => {
    delete process.env[KEY];
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** What a run leaves behind, with the result when it had one. */
  async function stopped(result: BenchmarkResult | null = had()) {
    const log = (await RunLog.open(home, {
      id,
      startedAt,
      options: { ...options },
      projects: 2,
      done: result?.results.length ?? 0,
      lines: ['Haiku, round 1 …'],
    }))!;
    if (result !== null) {
      fs.writeFileSync(`${folder}.json`, JSON.stringify(result));
    }
    return log;
  }
  /** Up to the question, which is answered with no. */
  async function goOn(asked: RunOptions = {}) {
    const said: string[] = [];
    const done = await runBenchmark(
      { ...asked, resume: id },
      {
        home,
        say: line => said.push(line),
        confirm: question => {
          said.push(question);
          return Promise.resolve(false);
        },
      }
    );
    expect(done).toBeUndefined();
    return said.join('\n');
  }

  it('does what is left, with the options it was started with', async () => {
    (await stopped()).close();
    const said = await goOn();
    expect(said).toContain('1 test, 2 times');
    expect(said).toContain('1 of 2 projects are done, for $0.50');
    expect(said).toContain('spend about $1.50 more at most');
  });

  it('takes a higher limit, and no other option', async () => {
    (await stopped()).close();
    expect(await goOn({ maxCost: 4 })).toContain('spend about $3.50 more');
    await expect(goOn({ model: 'other', rounds: 3 })).rejects.toThrow(
      /without --model, --rounds/
    );
  });

  it('starts at the beginning when no project was done', async () => {
    (await stopped(null)).close();
    const resumed = await resumedRun(id, { resume: id }, home);
    expect(resumed).toMatchObject({ id, startedAt, options });
    expect(resumed).not.toHaveProperty('result');
  });

  it('refuses one that is at work, is unknown or has nothing left', async () => {
    const log = await stopped();
    await expect(goOn()).rejects.toThrow('at work already');
    log.close();
    await expect(resumedRun('gone', {}, home)).rejects.toThrow(
      `These have tests left: ${id}`
    );
    const [first] = had().results;
    const all = had({ results: [first!, { ...first!, round: 2 }] });
    (await stopped(all)).close();
    await expect(goOn()).rejects.toThrow('nothing left');
  });

  it('refuses another version, and a limit that was reached', async () => {
    (await stopped(had({ office: { version: '0.1.0' } }))).close();
    await expect(goOn()).rejects.toThrow('started with AI.Office 0.1.0');
    (await stopped()).close();
    await expect(goOn({ maxCost: 0.5 })).rejects.toThrow('--max-cost');
  });

  it('goes on with a base run beside an office with templates of its own', async () => {
    const team = setupsOf(['ceo', 'coder'], home);
    fs.mkdirSync(path.join(home, 'positions'));
    fs.writeFileSync(
      path.join(home, 'positions/coder.yaml'),
      'id: coder\nsystem_prompt: Mine\n'
    );
    expect(setupsOf(['coder'], home)[0]).toMatchObject({ template: 'changed' });
    (await stopped(had({ team }))).close();
    // As the daemon starts it
    const before = process.cwd();
    process.chdir(home);
    try {
      expect(await goOn()).toContain('1 of 2 projects are done');
    } finally {
      process.chdir(before);
    }
  });

  it('names the positions that work differently now', () => {
    const team = setupsOf(['ceo', 'coder'], home);
    expect(changedSince(had({ team }), undefined, undefined)).toEqual([]);
    const then = team.map(own =>
      own.position === 'coder' ? { ...own, hash: '0'.repeat(16) } : own
    );
    expect(changedSince(had({ team: then }), undefined, undefined)).toEqual([
      'coder',
    ]);
    // In someone's own office also the model, but for the one that is swapped
    const own = { home, backends: {}, assignments: [], config: {} };
    const other = team.map(one => ({ ...one, model: 'another' }));
    expect(changedSince(had({ team: other }), own, 'coder')).toEqual(['ceo']);
  });

  it('finds the pictures of the projects it did', () => {
    fs.mkdirSync(path.join(folder, 'website-1'));
    fs.writeFileSync(path.join(folder, 'website-1', 'b.png'), '');
    fs.writeFileSync(path.join(folder, 'website-1', 'a.png'), '');
    fs.writeFileSync(path.join(folder, 'report.md'), '');
    expect(picturesOf(folder)).toEqual({ 'website-1': ['a.png', 'b.png'] });
  });
});
