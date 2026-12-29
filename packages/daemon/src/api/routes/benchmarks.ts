import * as path from 'path';
import { z } from 'zod';
import {
  type BenchmarkEntry,
  type BenchmarkRun,
  eraOf,
  summarizeBenchmark,
} from '@svanschooten/ai-office-core/benchmarks';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import { BenchmarkResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

/** Each check that didn't pass in these runs, the most frequent first. */
function failedChecks(runs: BenchmarkRun[]) {
  const times = new Map<string, number>();
  for (const name of runs.flatMap(run => run.checks.failed)) {
    times.set(name, (times.get(name) ?? 0) + 1);
  }
  return [...times]
    .map(([name, n]) => ({ name, times: n }))
    .sort((a, b) => b.times - a.times);
}

function resource({ result, source }: BenchmarkEntry) {
  const {
    office,
    settings: _,
    format: _f,
    team: _t,
    results,
    ...rest
  } = result;
  return {
    ...rest,
    source,
    officeVersion: office.version,
    tests: summarizeBenchmark(result).map(summary => {
      const runs = results.filter(run => run.test === summary.test);
      return {
        ...summary,
        era: eraOf(summary),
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
        invalid: z.array(z.object({ file: z.string(), error: z.string() })),
      }),
      handler: ({ query }) => {
        const { entries, invalid } = deps.benchmarks();
        return {
          ...paginate(entries.map(resource), query, b => b.id),
          invalid: invalid.map(({ file, error }) => ({
            file: path.basename(file),
            error,
          })),
        };
      },
    }),
  ];
}
