import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  argumentsOf,
  BenchmarkRunner,
} from '../../src/runtime/benchmark-runner';
import { RunLog, type RunRecord } from '../../src/runtime/benchmark-runs';

describe('the command of a benchmark run', () => {
  it('names a swap by backend only in an own office', () => {
    const swap = {
      position: 'coder',
      model: 'large',
      against: 'before',
      backend: 'cloud',
    };
    expect(argumentsOf({ swap: { ...swap, own: true } })).toEqual([
      '--against=before',
      '--swap=coder=cloud/large',
    ]);
    expect(argumentsOf({ swap: { ...swap, own: false } })).toEqual([
      '--against=before',
      '--swap=coder=large',
      '--backend=cloud',
    ]);
  });

  it('keeps what someone typed from being an option', () => {
    expect(
      argumentsOf({
        base: { backend: 'cloud', model: '--keep' },
        tests: ['haiku', 'review'],
        rounds: 3,
        note: '--yes',
        by: '',
      })
    ).toEqual([
      '--base',
      '--backend=cloud',
      '--model=--keep',
      '--tests=haiku,review',
      '--rounds=3',
      '--note=--yes',
    ]);
  });
});

describe('the runs of the benchmark', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-runner-'));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  async function record(id: string, over: Partial<RunRecord> = {}) {
    fs.mkdirSync(path.join(home, 'benchmarks', id), { recursive: true });
    return (await RunLog.open(home, {
      id,
      startedAt: `2026-12-29T10:00:0${id.length}.000Z`,
      options: { model: 'm', url: 'http://user:secret@server' },
      projects: 2,
      done: 1,
      lines: ['said'],
      ...over,
    }))!;
  }

  it('tells the states apart, and nothing of the options but the model', async () => {
    const working = await record('a');
    (await record('bb', { done: 2 })).close();
    (await record('ccc')).close();
    (await record('dddd', { problem: 'no credit' })).close();
    const runner = new BenchmarkRunner({ home });

    const { runs, starting } = await runner.list();
    expect(starting).toBe(false);
    expect(runs.map(({ id, state }) => [id, state])).toEqual([
      ['dddd', 'ended'],
      ['ccc', 'stopped'],
      ['bb', 'done'],
      ['a', 'running'],
    ]);
    expect(runs[0]).toMatchObject({ model: 'm', problem: 'no credit' });
    expect(JSON.stringify(runs)).not.toMatch(/secret|pid/);

    await expect(runner.stop('ccc')).rejects.toThrow('ccc is not running');
    await expect(runner.stop('none')).rejects.toThrow('none');
    await expect(runner.stop(undefined)).rejects.toThrow('is starting');
    working.close();
  });

  it('refuses a second one, and says when the command is not there', async () => {
    const cli = path.join(home, 'cli.js');
    fs.writeFileSync(
      cli,
      `console.error(JSON.stringify({ error: { message: 'no container' } })); process.exit(1)`
    );
    const runner = new BenchmarkRunner({ home, cli });
    await expect(runner.preview({})).rejects.toThrow('no container');

    const working = await record('a');
    await expect(runner.start({})).rejects.toThrow('running already: a');
    working.close();

    await runner.start({});
    await expect(runner.start({})).rejects.toThrow('running already');
    await vi.waitFor(async () =>
      expect(await runner.list()).toMatchObject({
        starting: false,
        failed: 'no container',
      })
    );

    // Stopped before it could say anything, which is no failure to start
    fs.writeFileSync(cli, 'setTimeout(() => {}, 30_000)');
    await runner.start({});
    await runner.stop(undefined);
    await vi.waitFor(async () =>
      expect(await runner.list()).toEqual({
        runs: [expect.anything()],
        starting: false,
      })
    );

    const without = new BenchmarkRunner({ home, cli: undefined });
    await expect(without.start({})).rejects.toThrow('is not installed');
  });
});
