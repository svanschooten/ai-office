import { z } from 'zod';
import { BENCHMARK_TESTS } from '@svanschooten/ai-office-core/benchmarks';
import { VERDICTS } from '@svanschooten/ai-office-core/benchmark-comparisons';
import { Route, route } from '../route';
import {
  BenchmarkComparisonResource,
  BenchmarkPairResource,
  BenchmarkVerdictsResource,
  BenchmarkWorkFileResource,
} from '../schemas/resources';
import { IdParams } from './common';
import type { ApiDeps } from './deps';

/** Results side by side: no answer names the models before the verdict. */
export function benchmarkComparisonRoutes(deps: ApiDeps): Route[] {
  const tag = 'benchmarks';
  return [
    route({
      method: 'get',
      path: '/benchmark-comparisons',
      summary:
        'What you said of benchmark results side by side, by model and by test, and how many pairs are left',
      tag,
      access: 'read',
      response: BenchmarkVerdictsResource,
      handler: () => deps.benchmarkComparisons.list(),
    }),
    route({
      method: 'post',
      path: '/benchmark-comparisons',
      summary:
        'What two models made of the same test, without their names: the pair that waits for a verdict, or a new one',
      tag,
      access: 'interact',
      body: z.strictObject({ test: z.enum(BENCHMARK_TESTS).optional() }),
      response: z.object({
        /** Unset when there is nothing left to compare. */
        pair: BenchmarkPairResource.optional(),
      }),
      handler: async ({ body }) => {
        const pair = await deps.benchmarkComparisons.next(body.test);
        return pair === undefined ? {} : { pair };
      },
    }),
    route({
      method: 'get',
      path: '/benchmark-comparisons/:id/file',
      summary: 'A file of one side: text, or a picture in base64',
      tag,
      access: 'read',
      params: IdParams,
      query: z.strictObject({
        side: z.enum(['a', 'b']),
        path: z.string().min(1).max(1000),
      }),
      response: BenchmarkWorkFileResource,
      handler: ({ params, query }) =>
        deps.benchmarkComparisons.file(params.id, query.side, query.path),
    }),
    route({
      method: 'post',
      path: '/benchmark-comparisons/:id/verdict',
      summary:
        'Say which is better, and learn which models made them; giving it again changes it',
      tag,
      access: 'interact',
      params: IdParams,
      body: z.strictObject({ verdict: z.enum(VERDICTS) }),
      response: BenchmarkComparisonResource,
      handler: ({ params, body }) =>
        deps.benchmarkComparisons.judge(params.id, body.verdict),
    }),
  ];
}
