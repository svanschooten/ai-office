/**
 * How long a run of the benchmark will take and what it will cost, going by
 * the results there are: of the same model where it ran, or else of others.
 */
import {
  type BenchmarkEntry,
  type BenchmarkPrice,
  type BenchmarkResult,
  type BenchmarkSummary,
  type BenchmarkTest,
  eraOf,
  sameMachine,
  summarizeBenchmark,
} from './benchmarks';

export interface Range {
  least: number;
  most: number;
}

export interface BenchmarkEstimate {
  /** Whether it goes by the same model or office, or by other models. */
  from: 'same' | 'others';
  seconds: Range;
  /** In US dollars; unset without a price to go by. */
  cost?: Range;
}

/** What a run will be, as its result has it. */
export type Planned = Pick<
  BenchmarkResult,
  'model' | 'own' | 'swap' | 'runs' | 'hardware'
>;

const rangeOf = (values: readonly number[]): Range => ({
  least: Math.min(...values),
  most: Math.max(...values),
});

const total = (ranges: readonly Range[]): Range => ({
  least: ranges.reduce((sum, { least }) => sum + least, 0),
  most: ranges.reduce((sum, { most }) => sum + most, 0),
});

/** Of its tokens at this price, as prices change. */
const priceOf = (
  { inputTokens, cachedTokens, outputTokens }: BenchmarkSummary,
  { input, cached = input, output }: BenchmarkPrice
) =>
  ((inputTokens - cachedTokens) * input +
    cachedTokens * cached +
    outputTokens * output) /
  1e6;

/**
 * Undefined when a test has no result to go by. `price` is that of the model
 * of every position; leave it out where they have different ones.
 */
export function estimateBenchmark(
  entries: readonly BenchmarkEntry[],
  planned: Planned,
  /** How often each test is done. */
  tests: ReadonlyMap<BenchmarkTest, number>,
  price?: BenchmarkPrice
): BenchmarkEstimate | undefined {
  /** A swap changes one position: the run it goes against is the closest. */
  const isSame = ({ result, source }: BenchmarkEntry) =>
    sameMachine(result, planned) &&
    (planned.swap === undefined
      ? result.swap === undefined &&
        result.own === planned.own &&
        // Which models an own office uses is only known afterwards; one that
        // someone else shared is another office
        (planned.own === true
          ? source === 'own'
          : result.model === planned.model)
      : result.id === planned.swap.against);
  const isOther = ({ result }: BenchmarkEntry) =>
    result.swap === undefined && result.runs === planned.runs;

  const by = (from: BenchmarkEstimate['from']) => {
    const chosen = entries
      .filter(from === 'same' ? isSame : isOther)
      .map(({ result }) => result);
    const seconds: Range[] = [];
    const costs: (Range | undefined)[] = [];
    for (const [test, times] of tests) {
      const found = chosen
        .flatMap(summarizeBenchmark)
        .filter(own => own.test === test && eraOf(own) === 'current');
      if (found.length === 0) return undefined;
      const often = ({ least, most }: Range): Range => ({
        least: least * times,
        most: most * times,
      });
      seconds.push(often(rangeOf(found.map(own => own.seconds))));
      const paid = found.flatMap(own =>
        price !== undefined
          ? [priceOf(own, price)]
          : from === 'same' && own.cost !== undefined
            ? [own.cost]
            : []
      );
      costs.push(paid.length === 0 ? undefined : often(rangeOf(paid)));
    }
    const known = costs.filter(cost => cost !== undefined);
    return {
      from,
      seconds: total(seconds),
      ...(known.length === costs.length ? { cost: total(known) } : {}),
    };
  };
  return tests.size === 0 ? undefined : (by('same') ?? by('others'));
}
