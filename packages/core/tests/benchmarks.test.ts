import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  type BenchmarkResult,
  BenchmarkResultSchema,
  type BenchmarkRun,
  guidanceHash,
  listBenchmarks,
  ofEra,
  parseBenchmark,
  type PositionRun,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
  summarizeBenchmark,
} from '@svanschooten/ai-office-core/benchmarks';

const run = (over: Partial<BenchmarkRun> = {}): BenchmarkRun => ({
  test: 'haiku',
  version: 1,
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
  format: 2,
  id: 'a',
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

  it('sums up each test, with the median of its rounds', () => {
    const library = { test: 'library' } as const;
    const hours = { test: 'hours' } as const;
    const [first, second, ...rest] = summarizeBenchmark(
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
          run({ ...hours, seconds: 10, cost: 0.01 }),
          run({ ...hours, round: 2, seconds: 20, cost: 0.03 }),
        ],
      })
    );

    expect(rest).toEqual([]);
    expect(first).toMatchObject({
      test: 'library',
      rounds: 3,
      completed: 2,
      checksPassed: 12,
      checksTotal: 15,
      seconds: 200,
      cost: 0.2,
      inputTokens: 1000,
      tokensPerSecond: 20,
      toolCalls: 30,
      toolCallsFailed: 3,
    });
    expect(second).toMatchObject({ test: 'hours', rounds: 2, seconds: 15 });
    expect(second!.cost).toBeCloseTo(0.02);
  });

  it('sums up each position over the rounds it took part in', () => {
    const own = (over: Partial<PositionRun> = {}): PositionRun => ({
      position: 'coder',
      workers: 1,
      turns: { total: 4, failed: 0, cutShort: 1 },
      tokens: { input: 100, cached: 0, output: 10 },
      modelSeconds: 10,
      cost: 0.1,
      toolCalls: { total: 5, failed: 1 },
      tools: {
        read_file: { total: 4, failed: 0 },
        write_file: { total: 1, failed: 1 },
      },
      tasks: { done: 1, sentBack: 0, blocked: 0 },
      ...over,
    });
    const [haiku] = summarizeBenchmark(
      result({
        team: [
          {
            position: 'coder',
            model: 'other-model',
            template: 'changed',
            hash: '0123456789abcdef',
          },
        ],
        results: [
          run({ positions: [own({ position: 'ceo' }), own()] }),
          run({
            round: 2,
            positions: [
              own({
                tokens: { input: 300, cached: 0, output: 10 },
                tools: { read_file: { total: 5, failed: 3 } },
                toolCalls: { total: 5, failed: 3 },
              }),
            ],
          }),
          run({ round: 3 }),
        ],
      })
    );

    const [ceo, coder] = haiku!.positions;
    expect(ceo).toMatchObject({ position: 'ceo', rounds: 1 });
    expect(ceo).not.toHaveProperty('model');
    expect(coder).toMatchObject({
      position: 'coder',
      model: 'other-model',
      template: 'changed',
      rounds: 2,
      inputTokens: 200,
      cost: 0.1,
      turns: 8,
      turnsCutShort: 2,
      toolCallsFailed: 4,
      failedTools: [
        { tool: 'read_file', total: 9, failed: 3 },
        { tool: 'write_file', total: 1, failed: 1 },
      ],
      tasksDone: 2,
    });
  });

  it('reads the first format, with its version at each test', () => {
    const { format: _, ...rest } = result();
    const { version: _version, ...old } = run();
    const first = { ...rest, version: 0, results: [old] };

    expect(parseBenchmark(first)).toEqual(
      result({ results: [run({ version: 0 })] })
    );
    // A file is one or the other
    expect(() => parseBenchmark({ ...first, team: [] })).toThrow(/team/);
    expect(() => parseBenchmark({ ...first, format: 2 })).toThrow(/version/);
    expect(() => parseBenchmark({ ...result(), format: 3 })).toThrow(/format/);
  });

  it('keeps runs apart by what they can be compared with', () => {
    const mixed = result({
      results: [
        run(),
        run({ test: 'library', version: 99 }),
        // Every test is at 1 today, so an older one has to be made up
        run({ test: 'website', version: 0.5 }),
        run({ test: 'hours', version: 0 }),
      ],
    });

    const tests = (era: Parameters<typeof ofEra>[1]) =>
      ofEra([mixed], era).map(r => r.results.map(({ test }) => test));
    expect(tests('current')).toEqual([['haiku']]);
    expect(tests('newer')).toEqual([['library']]);
    expect(tests('older')).toEqual([['website']]);
    expect(tests('before')).toEqual([['hours']]);
    expect(ofEra([result()], 'older')).toEqual([]);
  });

  it('knows a template by all but its backend and model', () => {
    const template = { id: 'coder', default_model: 'a', system_prompt: 'x' };
    const hash = guidanceHash(template);

    expect(
      guidanceHash({ ...template, default_model: 'b', default_backend: 'c' })
    ).toBe(hash);
    expect(guidanceHash({ ...template, system_prompt: 'y' })).not.toBe(hash);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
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
