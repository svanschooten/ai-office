import * as path from 'path';
import { z } from 'zod';
import {
  BENCHMARK_VERSION,
  type BenchmarkEntry,
  type BenchmarkRun,
  summarizeBenchmark,
} from '@ai-office/core/benchmarks';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import { BenchmarkResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

/** Each check that didn't pass in these runs, the most frequent first. */
function failedChecks(runs: BenchmarkRun[]) {
  const found = new Map<
    string,
    { project: string; name: string; times: number }
  >();
  for (const { project, checks } of runs) {
    for (const name of checks.failed) {
      const key = JSON.stringify([project, name]);
      const known = found.get(key) ?? { project, name, times: 0 };
      known.times++;
      found.set(key, known);
    }
  }
  return [...found.values()].sort((a, b) => b.times - a.times);
}

function resource({ result, source }: BenchmarkEntry) {
  const { office, settings: _, results, ...rest } = result;
  return {
    ...rest,
    source,
    officeVersion: office.version,
    tests: summarizeBenchmark(result).map(summary => {
      const runs = results.filter(run => run.test === summary.test);
      return {
        ...summary,
        failedChecks: failedChecks(runs),
        texts: runs.flatMap(run => run.text ?? []),
      };
    }),
  };
}

export function benchmarkRoutes(deps: ApiDeps): Route[] {
  return [
    route({
      method: 'get',
      path: '/benchmarks',
      summary:
        "Benchmark results: the published ones and the office's own, and the files that are invalid",
      tag: 'benchmarks',
      access: 'read',
      query: PageQuery,
      response: pageOf(BenchmarkResource).extend({
        /** The version of the tests that new results are made with. */
        currentVersion: z.number(),
        invalid: z.array(z.object({ file: z.string(), error: z.string() })),
      }),
      handler: ({ query }) => {
        const { entries, invalid } = deps.benchmarks();
        return {
          ...paginate(entries.map(resource), query, b => b.id),
          currentVersion: BENCHMARK_VERSION,
          invalid: invalid.map(({ file, error }) => ({
            file: path.basename(file),
            error,
          })),
        };
      },
    }),
  ];
}
