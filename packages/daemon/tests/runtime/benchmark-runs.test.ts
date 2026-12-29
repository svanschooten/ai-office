import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  isAtWork,
  listRuns,
  readRun,
  RunLog,
  type RunRecord,
} from '../../src/runtime/benchmark-runs';

describe('the record of a benchmark run', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-runs-'));
    fs.mkdirSync(path.join(home, 'benchmarks/one'), { recursive: true });
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const record = (over: Partial<RunRecord> = {}): RunRecord => ({
    id: 'one',
    startedAt: '2026-12-29T10:00:00.000Z',
    options: { base: true, model: 'm' },
    projects: 4,
    done: 0,
    lines: [],
    ...over,
  });

  it('tells how far a run is, and whether it is at work', async () => {
    const log = (await RunLog.open(home, record()))!;
    expect(await isAtWork(home, 'one')).toBe(true);
    expect(await RunLog.open(home, record())).toBeUndefined();

    log.update({
      done: 1,
      now: { test: 'haiku', round: 2, since: '2026-12-29T10:05:00.000Z' },
    });
    for (let n = 1; n <= 201; n++) log.say(`line ${n}`);
    expect(readRun(home, 'one')).toMatchObject({
      options: { base: true, model: 'm' },
      done: 1,
      now: { test: 'haiku' },
    });
    expect(readRun(home, 'one')!.lines).toHaveLength(200);

    log.close();
    expect(await isAtWork(home, 'one')).toBe(false);
    expect(readRun(home, 'one')).not.toHaveProperty('now');
  });

  it('is for its owner only, as an address can hold a password', async () => {
    (await RunLog.open(home, record()))!.close();
    const { mode } = fs.statSync(path.join(home, 'benchmarks/one/run.json'));
    expect(mode & 0o777).toBe(0o600);
  });

  it('lists runs newest first, and passes over what is none', async () => {
    fs.mkdirSync(path.join(home, 'benchmarks/two'));
    fs.mkdirSync(path.join(home, 'benchmarks/old'));
    fs.writeFileSync(path.join(home, 'benchmarks/old/run.json'), '{');
    (await RunLog.open(home, record()))!.close();
    (await RunLog.open(
      home,
      record({ id: 'two', startedAt: '2026-12-29T11:00:00.000Z' })
    ))!.close();

    expect(listRuns(home).map(({ id }) => id)).toEqual(['two', 'one']);
    expect(readRun(home, '../benchmarks/one')).toBeUndefined();
    expect(await isAtWork(home, 'none')).toBe(false);
  });
});
