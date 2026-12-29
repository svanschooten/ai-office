/**
 * What sharing a benchmark result makes public, and where it goes. Whoever
 * made it reads it and sends it with their own GitHub account.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { BenchmarkResult } from './benchmarks';

export const BENCHMARKS_REPOSITORY = 'svanschooten/ai-office';
/** Where results of others are, in the repository. */
export const CONTRIBUTED_BENCHMARKS = 'benchmarks';
const GITHUB = `https://github.com/${BENCHMARKS_REPOSITORY}`;
/** For who would rather not make a pull request. */
export const BENCHMARK_FORM = `${GITHUB}/issues/new?template=benchmark.yml`;

export interface BenchmarkShare {
  id: string;
  /** The name it has to have in the repository. */
  fileName: string;
  /** All that gets public. */
  content: string;
  /** Positions the user made, which are shared by name. */
  positions: string[];
  /** What a model wrote: with an own office it can repeat something of it. */
  texts: string[];
  /** Of a swap: the run it is compared with, when nobody can see that yet. */
  missingBase?: string;
  /** GitHub's page to add it, which makes the pull request. */
  newFileUrl: string;
  formUrl: string;
}

const shippedPositions = (): Set<string> =>
  new Set(
    fs
      .readdirSync(path.resolve(__dirname, '..', 'positions'))
      .map(name => path.parse(name).name)
  );

export function shareOf(
  result: BenchmarkResult,
  /** The ids of the results that are public. */
  known: ReadonlySet<string>
): BenchmarkShare {
  const shipped = shippedPositions();
  const base = result.swap?.against;
  const fileName = `${result.id}.json`;
  return {
    id: result.id,
    fileName,
    content: `${JSON.stringify(result, null, 2)}\n`,
    positions: (result.team ?? [])
      .map(({ position }) => position)
      .filter(position => !shipped.has(position)),
    texts: result.results.flatMap(run => run.text ?? []),
    ...(base === undefined || known.has(base) ? {} : { missingBase: base }),
    newFileUrl: `${GITHUB}/new/master/${CONTRIBUTED_BENCHMARKS}?filename=${encodeURIComponent(fileName)}`,
    formUrl: BENCHMARK_FORM,
  };
}
