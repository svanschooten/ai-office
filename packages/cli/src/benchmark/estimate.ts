/** What a run is expected to take, in words. */
import {
  type BenchmarkPrice,
  type BenchmarkTest,
  listBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  estimateBenchmark,
  type Planned,
  type Range,
} from '@svanschooten/ai-office-core/benchmark-estimate';
import { duration } from './format';

/** One value where they are close: more digits than it knows mislead. */
function between(range: Range, text: (n: number) => string): string {
  const [least, most] = [text(range.least), text(range.most)];
  return least === most || range.most < range.least * 1.2
    ? most
    : `${least} to ${most}`;
}

const dollars = (cost: number) => `$${cost.toFixed(cost < 0.1 ? 3 : 2)}`;

export function expected(
  home: string,
  planned: Planned,
  /** Every project that is left, by its test. */
  left: readonly BenchmarkTest[],
  prices: readonly BenchmarkPrice[]
): string {
  const tests = new Map<BenchmarkTest, number>();
  for (const test of left) tests.set(test, (tests.get(test) ?? 0) + 1);
  const found = estimateBenchmark(
    listBenchmarks(home).entries,
    planned,
    tests,
    prices.length === 1 ? prices[0] : undefined
  );
  if (found === undefined) {
    return 'There are no results yet to tell how long it will take.';
  }
  const values = [
    between(found.seconds, duration),
    ...(found.cost === undefined ? [] : [between(found.cost, dollars)]),
  ].join(' and ');
  return found.from === 'same'
    ? `Expect about ${values}, going by ${planned.swap === undefined ? 'its earlier results' : 'its base run'}.`
    : `Going by other models, expect about ${values}.`;
}
