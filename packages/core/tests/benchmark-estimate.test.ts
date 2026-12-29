import { estimateBenchmark, type Planned } from '../src/benchmark-estimate';
import {
  type BenchmarkEntry,
  type BenchmarkResult,
  TEST_VERSIONS,
} from '../src/benchmarks';

const entry = (
  over: Partial<BenchmarkResult>,
  seconds: number,
  cost?: number
): BenchmarkEntry => ({
  source: 'own',
  result: {
    format: 2,
    id: 'base',
    startedAt: '2026-12-29T10:00:00.000Z',
    office: { version: '0.5.0' },
    model: 'small',
    runs: 'local',
    hardware: 'GTX 1070',
    settings: {},
    results: [
      {
        test: 'haiku',
        version: TEST_VERSIONS.haiku,
        round: 1,
        ended: 'completed',
        checks: { passed: 5, total: 5, failed: [] },
        seconds,
        tokens: { input: 1_000_000, cached: 500_000, output: 100_000 },
        toolCalls: { total: 1, failed: 0 },
        ...(cost === undefined ? {} : { cost }),
      },
    ],
    ...over,
  },
});
const planned: Planned = {
  model: 'small',
  runs: 'local',
  hardware: 'GTX 1070',
};
const haiku = (times: number) => new Map([['haiku', times] as const]);

describe('what a benchmark run will take', () => {
  it('goes by the same model on the same machine, for every round', () => {
    const entries = [
      entry({}, 100),
      entry({}, 140),
      entry({ hardware: 'RTX 5090' }, 10),
      entry({ model: 'large' }, 900),
    ];
    expect(estimateBenchmark(entries, planned, haiku(3))).toEqual({
      from: 'same',
      seconds: { least: 300, most: 420 },
    });
  });

  it('takes the office that someone else shared for another one', () => {
    const own: Planned = { ...planned, model: 'own office', own: true };
    const theirs: BenchmarkEntry = {
      ...entry({ own: true }, 900),
      source: 'published',
    };
    expect(estimateBenchmark([theirs], own, haiku(1))?.from).toBe('others');
    expect(
      estimateBenchmark([theirs, entry({ own: true }, 100)], own, haiku(1))
    ).toEqual({ from: 'same', seconds: { least: 100, most: 100 } });
  });

  it('else goes by other models, at the price of this one', () => {
    const entries = [
      entry({ runs: 'hosted', model: 'a' }, 60, 9),
      entry({ runs: 'hosted', model: 'b' }, 90, 9),
      entry({}, 5000),
    ];
    const price = { model: 'new', input: 1, cached: 0.1, output: 2 };
    const found = estimateBenchmark(
      entries,
      { model: 'new', runs: 'hosted' },
      haiku(1),
      price
    )!;
    expect(found).toMatchObject({
      from: 'others',
      seconds: { least: 60, most: 90 },
    });
    expect(found.cost!.most).toBeCloseTo(0.5 + 0.05 + 0.2);
    // What others cost says nothing of a model without a price
    expect(
      estimateBenchmark(entries, { model: 'new', runs: 'hosted' }, haiku(1))
    ).not.toHaveProperty('cost');
  });

  it('goes by the base run for a swap', () => {
    const entries = [entry({}, 100, 0.2), entry({ id: 'other' }, 500, 1)];
    expect(
      estimateBenchmark(
        entries,
        {
          ...planned,
          swap: { position: 'ceo', model: 'x', against: 'base' },
        },
        haiku(1)
      )
    ).toMatchObject({
      from: 'same',
      seconds: { least: 100, most: 100 },
      cost: { least: 0.2, most: 0.2 },
    });
  });

  it('says nothing when a test was never done', () => {
    expect(
      estimateBenchmark([entry({}, 100)], planned, new Map([['website', 1]]))
    ).toBeUndefined();
  });
});
