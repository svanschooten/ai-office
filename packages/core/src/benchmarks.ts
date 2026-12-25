/**
 * Benchmark results: what `npm run benchmark` measures of a model, one JSON
 * file per run. Your own are in `~/.ai-office/benchmarks/`; the published ones
 * ship with the office, in `benchmarks/` of this package. A file is meant to
 * be shared, so it holds only what this schema names: no keys, addresses,
 * computer names or folders.
 */
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { getAIOfficeHome } from './paths';

/**
 * The version of the tests, their settings and their checks. Any change that
 * can change a result raises it: only results of one version are compared.
 */
export const BENCHMARK_VERSION = 1;

export const BENCHMARK_TESTS = ['haiku', 'everything', 'website'] as const;
export type BenchmarkTest = (typeof BENCHMARK_TESTS)[number];

/** How a project ended: `stopped` when it failed, or the office gave up. */
export const BENCHMARK_ENDS = [
  'completed',
  'out_of_time',
  'out_of_budget',
  'stopped',
] as const;

const Count = z.number().int().min(0);
/** Free text people typed, on one line. */
const Line = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\r\n]*$/, 'must be one line');

const BenchmarkRunSchema = z.strictObject({
  test: z.enum(BENCHMARK_TESTS),
  /** The project within the test; the same as the test when it has one. */
  project: z.string().regex(/^[a-z][a-z-]*$/),
  round: z.number().int().min(1),
  ended: z.enum(BENCHMARK_ENDS),
  checks: z.strictObject({
    passed: Count,
    total: Count,
    /** The names of those that didn't pass. */
    failed: z.array(z.string().max(100)),
  }),
  /** From the project's creation to its completion, or to when it was stopped. */
  seconds: Count,
  tokens: z.strictObject({ input: Count, cached: Count, output: Count }),
  /** How long the model took over all its calls together. */
  modelSeconds: z.number().min(0).optional(),
  toolCalls: z.strictObject({ total: Count, failed: Count }),
  /** Times work was handed back to be done again. */
  sentBack: Count.optional(),
  /** Estimated, in US dollars; unset for a model without a price. */
  cost: z.number().min(0).optional(),
  /** What it wrote, where people judge it: the haiku. */
  text: z.string().max(1000).optional(),
});
export type BenchmarkRun = z.infer<typeof BenchmarkRunSchema>;

export const BenchmarkResultSchema = z.strictObject({
  /** The file's name, without `.json`. */
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/),
  /** `BENCHMARK_VERSION` it ran with; 0 for runs from before the benchmark. */
  version: z.number().int().min(0),
  startedAt: z.iso.datetime(),
  office: z.strictObject({
    version: Line,
    /** With `-dirty` when tracked files were changed. */
    commit: z
      .string()
      .regex(/^[0-9a-f]+(-dirty)?$/)
      .optional(),
  }),
  model: Line,
  /** Whether the model ran on someone's own hardware or at a provider. */
  runs: z.enum(['local', 'hosted']),
  /** What served it, such as `LM Studio` or `Anthropic`. */
  server: Line.optional(),
  /** What it ran on, as typed in by who ran it. */
  hardware: Line.optional(),
  /** Who ran it, if they want that shown. */
  by: Line.optional(),
  note: Line.optional(),
  settings: z.strictObject({
    /** The most tokens an answer could take. */
    answerTokens: z.number().int().min(1).optional(),
    /** The model's context window, as typed in by who ran it. */
    contextTokens: z.number().int().min(1).optional(),
  }),
  results: z.array(BenchmarkRunSchema).min(1),
});
export type BenchmarkResult = z.infer<typeof BenchmarkResultSchema>;

/** A result, and whether it ships with the office or is your own. */
export interface BenchmarkEntry {
  result: BenchmarkResult;
  source: 'published' | 'own';
}

/** What one test came to, over its rounds. */
export interface BenchmarkSummary {
  test: BenchmarkTest;
  rounds: number;
  /** Projects completed, of those that ran. */
  completed: number;
  projects: number;
  checksPassed: number;
  checksTotal: number;
  /**
   * What a round takes: of each project the median over its rounds, added up.
   */
  seconds: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  cost?: number | undefined;
  /** Output tokens per second of the model's own time. */
  tokensPerSecond?: number | undefined;
  toolCalls: number;
  toolCallsFailed: number;
  sentBack?: number | undefined;
}

/** Your own results. */
export function getBenchmarksDir(home: string = getAIOfficeHome()): string {
  return path.join(home, 'benchmarks');
}

/** The results that ship with the office. */
export const PUBLISHED_BENCHMARKS_DIR = path.resolve(
  __dirname,
  '..',
  'benchmarks'
);

/** The results in a folder, and the files there that aren't valid ones. */
export function readBenchmarks(dir: string): {
  results: BenchmarkResult[];
  invalid: { file: string; error: string }[];
} {
  const results: BenchmarkResult[] = [];
  const invalid: { file: string; error: string }[] = [];
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  for (const name of names.filter(n => n.endsWith('.json'))) {
    const file = path.join(dir, name);
    try {
      const result = BenchmarkResultSchema.parse(
        JSON.parse(fs.readFileSync(file, 'utf8'))
      );
      if (`${result.id}.json` !== name) {
        throw new Error(`its id is "${result.id}", not the file's name`);
      }
      results.push(result);
    } catch (error) {
      invalid.push({
        file,
        error:
          error instanceof z.ZodError
            ? z.prettifyError(error)
            : (error as Error).message,
      });
    }
  }
  return { results, invalid };
}

/** Published and own results, newest first; one you published is listed once. */
export function listBenchmarks(
  home?: string,
  published: string = PUBLISHED_BENCHMARKS_DIR
): {
  entries: BenchmarkEntry[];
  invalid: { file: string; error: string }[];
} {
  const shipped = readBenchmarks(published);
  const own = readBenchmarks(getBenchmarksDir(home));
  const known = new Set(shipped.results.map(result => result.id));
  const entries = [
    ...shipped.results.map(result => ({
      result,
      source: 'published' as const,
    })),
    ...own.results
      .filter(result => !known.has(result.id))
      .map(result => ({ result, source: 'own' as const })),
  ].sort((a, b) => b.result.startedAt.localeCompare(a.result.startedAt));
  return { entries, invalid: [...shipped.invalid, ...own.invalid] };
}

/** What each test of a result came to, in the order of the tests. */
export function summarizeBenchmark(
  result: Pick<BenchmarkResult, 'results'>
): BenchmarkSummary[] {
  return BENCHMARK_TESTS.flatMap(test => {
    const runs = result.results.filter(run => run.test === test);
    if (runs.length === 0) return [];
    const projects = [...new Set(runs.map(run => run.project))].map(key =>
      runs.filter(run => run.project === key)
    );
    const round = (value: (run: BenchmarkRun) => number) =>
      projects.reduce((sum, rounds) => sum + median(rounds.map(value)), 0);
    const total = (value: (run: BenchmarkRun) => number) =>
      runs.reduce((sum, run) => sum + value(run), 0);
    const timed = runs.filter(run => (run.modelSeconds ?? 0) > 0);
    const modelSeconds = timed.reduce((sum, r) => sum + r.modelSeconds!, 0);
    return {
      test,
      rounds: Math.max(...projects.map(rounds => rounds.length)),
      completed: runs.filter(run => run.ended === 'completed').length,
      projects: runs.length,
      checksPassed: total(run => run.checks.passed),
      checksTotal: total(run => run.checks.total),
      seconds: Math.round(round(run => run.seconds)),
      inputTokens: Math.round(round(run => run.tokens.input)),
      cachedTokens: Math.round(round(run => run.tokens.cached)),
      outputTokens: Math.round(round(run => run.tokens.output)),
      // Of some runs only, it would look cheaper than it is
      ...(runs.every(run => run.cost !== undefined)
        ? { cost: round(run => run.cost!) }
        : {}),
      ...(modelSeconds > 0
        ? {
            tokensPerSecond:
              timed.reduce((sum, run) => sum + run.tokens.output, 0) /
              modelSeconds,
          }
        : {}),
      toolCalls: total(run => run.toolCalls.total),
      toolCallsFailed: total(run => run.toolCalls.failed),
      ...(runs.every(run => run.sentBack !== undefined)
        ? { sentBack: total(run => run.sentBack!) }
        : {}),
    };
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
