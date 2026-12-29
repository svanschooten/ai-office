import * as path from 'path';
import { z } from 'zod';
import {
  baseRunsOf,
  type BenchmarkEntry,
  type BenchmarkResult,
  type BenchmarkRun,
  eraOf,
  sameMachine,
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

const eachRound = (run: BenchmarkRun) => ({
  completed: run.ended === 'completed',
  checksPassed: run.checks.passed,
  checksTotal: run.checks.total,
  seconds: run.seconds,
  ...(run.cost === undefined ? {} : { cost: run.cost }),
  toolCalls: run.toolCalls.total,
  toolCallsFailed: run.toolCalls.failed,
});

/** What the base run of a swap came to in each test, with the same teams. */
function baseOf(result: BenchmarkResult, entries: BenchmarkEntry[]) {
  const base = entries.find(e => e.result.id === result.swap?.against)?.result;
  if (base === undefined) return [];
  const { results: _, ...rest } = base;
  return summarizeBenchmark({
    ...rest,
    results: baseRunsOf(base, result),
  }).map(({ seconds, ...summary }) => ({
    ...summary,
    ...(sameMachine(base, result) ? { seconds } : {}),
  }));
}

function resource(
  { result, source }: BenchmarkEntry,
  entries: BenchmarkEntry[]
) {
  const bases = baseOf(result, entries);
  const {
    office,
    settings: _,
    format: _f,
    team: _t,
    prices: _p,
    results,
    ...rest
  } = result;
  return {
    ...rest,
    source,
    officeVersion: office.version,
    tests: summarizeBenchmark(result).map(summary => {
      const runs = results.filter(run => run.test === summary.test);
      const base = bases.find(({ test }) => test === summary.test);
      return {
        ...summary,
        ...(base === undefined ? {} : { base }),
        era: eraOf(summary),
        failedChecks: failedChecks(runs),
        perRound: [...runs].sort((a, b) => a.round - b.round).map(eachRound),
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
          ...paginate(
            entries.map(entry => resource(entry, entries)),
            query,
            b => b.id
          ),
          invalid: invalid.map(({ file, error }) => ({
            file: path.basename(file),
            error,
          })),
        };
      },
    }),
  ];
}
