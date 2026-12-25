import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  type BenchmarkResult,
  BenchmarkResultSchema,
  type BenchmarkRun,
  listBenchmarks,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
  summarizeBenchmark,
} from '@ai-office/core/benchmarks';

const run = (over: Partial<BenchmarkRun> = {}): BenchmarkRun => ({
  test: 'haiku',
  project: 'haiku',
  round: 1,
  ended: 'completed',
  checks: { passed: 5, total: 5, failed: [] },
  seconds: 60,
  tokens: { input: 1000, cached: 100, output: 200 },
  modelSeconds: 10,
  toolCalls: { total: 10, failed: 1 },
  sentBack: 0,
  ...over,
});

const result = (over: Partial<BenchmarkResult> = {}): BenchmarkResult => ({
  id: 'a',
  version: 1,
  startedAt: '2026-12-25T10:00:00.000Z',
  office: { version: '0.3.0' },
  model: 'some-model',
  runs: 'local',
  settings: {},
  results: [run()],
  ...over,
});

describe('benchmark results', () => {
  let dir: string;
  let home: string;
  let published: string;
  const save = (folder: string, name: string, value: unknown) => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), JSON.stringify(value));
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmarks-'));
    home = path.join(dir, 'home');
    published = path.join(dir, 'published');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('lists published and own ones, newest first', () => {
    save(published, 'a.json', result());
    save(
      path.join(home, 'benchmarks'),
      'b.json',
      result({ id: 'b', startedAt: '2026-12-26T10:00:00.000Z' })
    );

    const { entries, invalid } = listBenchmarks(home, published);

    expect(entries.map(e => [e.result.id, e.source])).toEqual([
      ['b', 'own'],
      ['a', 'published'],
    ]);
    expect(invalid).toEqual([]);
  });

  it('lists one of yours that was published once', () => {
    save(published, 'a.json', result());
    save(path.join(home, 'benchmarks'), 'a.json', result());

    expect(listBenchmarks(home, published).entries).toMatchObject([
      { source: 'published' },
    ]);
  });

  it('has none without the folders, and says which files are not valid', () => {
    expect(listBenchmarks(home, published)).toEqual({
      entries: [],
      invalid: [],
    });
    save(published, 'x.json', result());
    save(published, 'y.json', {
      ...result({ id: 'y' }),
      url: 'http://10.0.0.1',
    });
    fs.writeFileSync(path.join(published, 'z.json'), '{');

    const { entries, invalid } = listBenchmarks(home, published);

    expect(entries).toEqual([]);
    expect(invalid.map(i => path.basename(i.file))).toEqual([
      'x.json',
      'y.json',
      'z.json',
    ]);
    expect(invalid[1]!.error).toMatch(/url/);
  });

  it.each([
    ['an address', { url: 'http://10.0.0.1' }],
    ['a name with a path', { id: '../a' }],
    ['text over more lines', { hardware: 'a\nb' }],
    ['no results', { results: [] }],
  ])('refuses %s', (_, over) => {
    expect(
      BenchmarkResultSchema.safeParse({ ...result(), ...over }).success
    ).toBe(false);
  });

  it('sums up a test: a round is the median of each project, added up', () => {
    const library = { test: 'everything', project: 'library' } as const;
    const mixed = { test: 'everything', project: 'mixed' } as const;
    const [everything, ...rest] = summarizeBenchmark(
      result({
        results: [
          run({ ...library, seconds: 100, cost: 0.1 }),
          run({ ...library, round: 2, seconds: 500, cost: 0.5 }),
          run({
            ...library,
            round: 3,
            seconds: 200,
            cost: 0.2,
            ended: 'out_of_time',
            checks: { passed: 2, total: 5, failed: ['a', 'b', 'c'] },
          }),
          run({ ...mixed, seconds: 10, cost: 0.01 }),
          run({ ...mixed, round: 2, seconds: 20, cost: 0.03 }),
        ],
      })
    );

    expect(rest).toEqual([]);
    expect(everything).toMatchObject({
      test: 'everything',
      rounds: 3,
      completed: 4,
      projects: 5,
      checksPassed: 22,
      checksTotal: 25,
      seconds: 215,
      inputTokens: 2000,
      tokensPerSecond: 20,
      toolCalls: 50,
      toolCallsFailed: 5,
    });
    expect(everything!.cost).toBeCloseTo(0.22);
  });

  it('gives no cost or speed that only some runs have', () => {
    const [haiku] = summarizeBenchmark(
      result({
        results: [
          run({ cost: 0.1, modelSeconds: undefined }),
          run({ round: 2, modelSeconds: undefined }),
        ],
      })
    );

    expect(haiku).not.toHaveProperty('cost');
    expect(haiku).not.toHaveProperty('tokensPerSecond');
  });

  it('ships valid results', () => {
    const { results, invalid } = readBenchmarks(PUBLISHED_BENCHMARKS_DIR);
    expect(invalid).toEqual([]);
    expect(results.length).toBeGreaterThan(0);
  });
});
