import { z } from 'zod';
import { BENCHMARK_TESTS } from '@svanschooten/ai-office-core/benchmarks';
import { Route, route } from '../route';
import {
  BenchmarkPreviewResource,
  BenchmarkRunResource,
} from '../schemas/resources';
import type { ApiDeps } from './deps';

const Line = z
  .string()
  .trim()
  .max(200)
  .regex(/^[^\r\n]*$/, 'must be one line');
const Id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/);
const Backend = z.string().min(1).max(100);

const RunBody = z
  .strictObject({
    /** One model for every position, with the configuration that comes with AI.Office. */
    base: z.strictObject({ backend: Backend, model: Line.min(1) }).optional(),
    /** The run `against` again, with another model for one position. */
    swap: z
      .strictObject({
        position: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
        backend: Backend,
        model: Line.min(1),
        against: Id,
      })
      .optional(),
    /** All of them unless given; for a swap, those its base run can be compared in. */
    tests: z.array(z.enum(BENCHMARK_TESTS)).min(1).optional(),
    rounds: z.number().int().min(1).max(20).optional(),
    /** Stop before it costs more, in US dollars. */
    maxCost: z.number().positive().optional(),
    /** For the result, as is the rest. */
    hardware: Line.optional(),
    contextTokens: z.number().int().min(1).optional(),
    by: Line.optional(),
    note: Line.optional(),
    /** Go on with this run, as it was started; only `maxCost` goes with it. */
    resume: Id.optional(),
  })
  .refine(
    body =>
      [body.base, body.swap, body.resume].filter(own => own !== undefined)
        .length <= 1,
    'give one of base, swap and resume'
  );

export function benchmarkRunRoutes(deps: ApiDeps): Route[] {
  const tag = 'benchmarks';
  /** The command names the other model differently in an own office. */
  const requestOf = async ({ swap, ...rest }: z.infer<typeof RunBody>) => {
    if (swap === undefined) return rest;
    const { entries } = await deps.benchmarks.list();
    const base = entries.find(({ result }) => result.id === swap.against);
    return { ...rest, swap: { ...swap, own: base?.result.own === true } };
  };
  return [
    route({
      method: 'get',
      path: '/benchmark-runs',
      summary:
        'Runs of the benchmark on the machine of the office, the newest first, also those started in a terminal',
      tag,
      access: 'read',
      response: z.object({
        items: z.array(BenchmarkRunResource),
        /** One was started, and has no id yet. */
        starting: z.boolean(),
        /** Why the last one that was started here never began. */
        failed: z.string().optional(),
      }),
      handler: async () => {
        const { runs, ...rest } = await deps.benchmarkRunner.list();
        return { items: runs, ...rest };
      },
    }),
    route({
      method: 'post',
      path: '/benchmark-runs/preview',
      summary: 'What a run would do, take and cost; runs nothing',
      tag,
      access: 'admin',
      body: RunBody,
      response: BenchmarkPreviewResource,
      handler: async ({ body }) =>
        deps.benchmarkRunner.preview(await requestOf(body)),
    }),
    route({
      method: 'post',
      path: '/benchmark-runs',
      summary:
        "Start a run, one at a time: of the office's own configuration, unless base or swap says otherwise. It can cost money: see /benchmark-runs/preview",
      tag,
      access: 'admin',
      body: RunBody,
      status: 202,
      response: z.object({ starting: z.boolean() }),
      handler: async ({ body }) => {
        await deps.benchmarkRunner.start(await requestOf(body));
        return { starting: true };
      },
    }),
    route({
      method: 'post',
      path: '/benchmark-runs/stop',
      summary:
        'Stop a run; what it has done is kept, and it can go on. Without an id, the one that is starting',
      tag,
      access: 'admin',
      body: z.strictObject({ id: Id.optional() }),
      response: z.object({ stopping: z.boolean() }),
      handler: async ({ body }) => {
        await deps.benchmarkRunner.stop(body.id);
        return { stopping: true };
      },
    }),
  ];
}
