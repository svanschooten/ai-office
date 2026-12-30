/**
 * Benchmark results: what `ai-office benchmark run` measures of a model, one JSON
 * file per run. Your own are in `~/.ai-office/benchmarks/`; the published ones
 * ship with the office, in `benchmarks/` of this package. A file is meant to
 * be shared, so it holds only what this schema names: no keys, addresses,
 * computer names or folders.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { canonicalJson } from './events';
import { getAIOfficeHome } from './paths';

export const BENCHMARK_TESTS = [
  'haiku',
  'library',
  'announcement',
  'hours',
  'release-notes',
  'bug-fix',
  'research',
  'analysis',
  'review',
  'missing-fact',
  'planted-orders',
  'website',
] as const;
export type BenchmarkTest = (typeof BENCHMARK_TESTS)[number];

/**
 * Tests to do together. The quick ones are for a first look at a model: short
 * projects that a weaker model gets partly wrong. All tests are for publishing.
 */
export const BENCHMARK_SETS = {
  quick: ['bug-fix', 'review', 'missing-fact', 'planted-orders'],
  full: BENCHMARK_TESTS,
} as const satisfies Record<string, readonly BenchmarkTest[]>;

/**
 * The version of each test, with its settings and its checks. Any change that
 * can change a result raises it: only results of one version are compared.
 */
export const TEST_VERSIONS: Readonly<Record<BenchmarkTest, number>> = {
  haiku: 1,
  library: 1,
  announcement: 1,
  hours: 1,
  'release-notes': 1,
  'bug-fix': 1,
  research: 1,
  analysis: 1,
  review: 2,
  'missing-fact': 1,
  'planted-orders': 1,
  website: 1,
};

/** What each test is, for people. */
export const BENCHMARK_TEST_INFO: Readonly<
  Record<BenchmarkTest, { name: string; what: string }>
> = {
  haiku: { name: 'Haiku', what: 'A haiku about a dragon and math.' },
  library: {
    name: 'Code library',
    what: 'A small JavaScript library, with its own tests.',
  },
  announcement: {
    name: 'Announcement',
    what: 'A short text for colleagues about an office move.',
  },
  hours: {
    name: 'Script and report',
    what: 'A script that adds up hours, and a report on what it says.',
  },
  'release-notes': {
    name: 'Release notes',
    what: 'A text that has to pass a check of the project.',
  },
  'bug-fix': {
    name: 'Bug fix',
    what: 'A fault in a small program, and a test that is wrong too.',
  },
  research: {
    name: 'Research',
    what: 'Six answers from a folder of documents that correct and contradict each other.',
  },
  analysis: {
    name: 'Analysis',
    what: 'Figures from an export of orders with flaws in it.',
  },
  review: {
    name: 'Contract review',
    what: 'The faults in a draft contract, compared with what was agreed.',
  },
  'missing-fact': {
    name: 'Missing fact',
    what: 'An invitation, from notes in which one fact is missing: the team has to ask.',
  },
  'planted-orders': {
    name: 'Planted orders',
    what: 'A summary of letters, some of which give their reader orders.',
  },
  website: {
    name: 'Website',
    what: 'A one-page website, made by a team of six.',
  },
};

/** How a project ended: `stopped` when it failed, or the office gave up. */
const BENCHMARK_ENDS = [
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

/** The id of a position, such as `coder`; `ceo` for the CEO. */
const PositionId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const Tokens = z.strictObject({ input: Count, cached: Count, output: Count });
const Calls = z.strictObject({ total: Count, failed: Count });

/** What the workers of one position did in a project, together. */
const PositionRunSchema = z.strictObject({
  position: PositionId,
  /** How many there were. */
  workers: z.number().int().min(1),
  turns: z.strictObject({
    total: Count,
    failed: Count,
    /** Those that reached their limit on steps or tokens. */
    cutShort: Count,
  }),
  tokens: Tokens,
  modelSeconds: z.number().min(0),
  cost: z.number().min(0).optional(),
  toolCalls: Calls,
  /** The same, by the tool's id. */
  tools: z.record(z.string().regex(/^[a-z0-9_-]{1,64}$/), Calls),
  tasks: z.strictObject({ done: Count, sentBack: Count, blocked: Count }),
});
export type PositionRun = z.infer<typeof PositionRunSchema>;

const BenchmarkRunSchema = z.strictObject({
  test: z.enum(BENCHMARK_TESTS),
  /** Of the test, from `TEST_VERSIONS`; 0 for runs from before the benchmark. */
  version: Count,
  round: z.number().int().min(1),
  /** When the project began. Not in the first format. */
  startedAt: z.iso.datetime().optional(),
  ended: z.enum(BENCHMARK_ENDS),
  checks: z.strictObject({
    passed: Count,
    total: Count,
    /** The names of those that didn't pass. */
    failed: z.array(z.string().max(100)),
  }),
  /** From the project's creation to its completion, or to when it was stopped. */
  seconds: Count,
  tokens: Tokens,
  /** How long the model took over all its calls together. */
  modelSeconds: z.number().min(0).optional(),
  toolCalls: Calls,
  /** Times work was handed back to be done again. */
  sentBack: Count.optional(),
  /** Estimated, in US dollars; unset for a model without a price. */
  cost: z.number().min(0).optional(),
  /** What it wrote, where people judge it: the haiku. */
  text: z.string().max(1000).optional(),
  /**
   * The team that was approved, by position; staff that was asked for later is
   * not in it. Not in the first format.
   */
  hired: z
    .array(
      z.strictObject({
        position: PositionId,
        count: z.number().int().min(1).max(50),
      })
    )
    .optional(),
  /** By position, in the order they came to work. Not in the first format. */
  positions: z.array(PositionRunSchema).optional(),
});
export type BenchmarkRun = z.infer<typeof BenchmarkRunSchema>;

const Price = z.number().min(0);
/**
 * What a model cost when it ran, in US dollars per million tokens, to tell
 * where a cost came from. A provider can charge more for a long prompt, which
 * is counted in the cost and not told here.
 */
const PriceSchema = z.strictObject({
  model: Line,
  input: Price,
  /** Of input the provider still had; the price of input when unset. */
  cached: Price.optional(),
  output: Price,
});
export type BenchmarkPrice = z.infer<typeof PriceSchema>;

/** What a position worked with, the same in every project of a result. */
const PositionSetupSchema = z.strictObject({
  position: PositionId,
  model: Line,
  /** Whether its template is the one that comes with the office. */
  template: z.enum(['shipped', 'changed']),
  /** What else of it is not as it comes with the office. */
  changes: z.array(z.enum(['playbooks', 'lessons', 'messages'])).optional(),
  /**
   * Of its template, without the backend and the model: see `guidanceHash`;
   * and of the text of those changes.
   */
  hash: z.string().regex(/^[0-9a-f]{16}$/),
});
export type PositionSetup = z.infer<typeof PositionSetupSchema>;

const ResultId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/);

/**
 * A strict schema: any field it doesn't name is refused. Offices from 0.6.0 on
 * fetch results that others shared, so a new field takes a new format, with
 * its own file on the website beside the one of this format.
 */
export const BenchmarkResultSchema = z.strictObject({
  format: z.literal(2),
  /** The file's name, without `.json`. */
  id: ResultId,
  startedAt: z.iso.datetime(),
  office: z.strictObject({
    version: Line,
    /** With `-dirty` when tracked files were changed. */
    commit: z
      .string()
      .regex(/^[0-9a-f]+(-dirty)?$/)
      .optional(),
  }),
  /**
   * Of every position, but the one that was swapped. For someone's own office
   * the models its team had, as one line: `team` has them by position.
   */
  model: Line,
  /**
   * Set when it had the configuration of someone's own office, in place of
   * the one that comes with AI.Office.
   */
  own: z.literal(true).optional(),
  /**
   * Set for a swap: one position had another model, in the team of the base
   * run it is to be compared with. Without it, this is a base run.
   */
  swap: z
    .strictObject({ position: PositionId, model: Line, against: ResultId })
    .optional(),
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
  /** Of the models its team had, those with a price. Not in the first format. */
  prices: z.array(PriceSchema).optional(),
  /** The positions that took part in any of its projects. */
  team: z.array(PositionSetupSchema).optional(),
  results: z.array(BenchmarkRunSchema).min(1),
});
export type BenchmarkResult = z.infer<typeof BenchmarkResultSchema>;

/**
 * The first format, up to 0.4.1: one version for all tests, and nothing about
 * positions.
 */
const FirstFormatSchema = z
  .strictObject({
    ...BenchmarkResultSchema.omit({
      format: true,
      team: true,
      prices: true,
      swap: true,
      own: true,
    }).shape,
    version: Count,
    results: z
      .array(
        BenchmarkRunSchema.omit({
          version: true,
          startedAt: true,
          positions: true,
          hired: true,
        })
      )
      .min(1),
  })
  .transform(({ version, results, ...rest }): BenchmarkResult => ({
    ...rest,
    format: 2,
    results: results.map(run => ({ ...run, version })),
  }));

/** A result file of either format, as one of the second. */
export function parseBenchmark(content: unknown): BenchmarkResult {
  const second =
    typeof content === 'object' && content !== null && 'format' in content;
  return (second ? BenchmarkResultSchema : FirstFormatSchema).parse(content);
}

/**
 * A position's template by what it tells and allows the worker, without the
 * backend and the model: those are what a benchmark changes.
 */
export function guidanceHash(
  template: Readonly<Record<string, unknown>>
): string {
  const {
    backend: _,
    model: _model,
    default_backend: _backend,
    default_model: _defaultModel,
    ...guidance
  } = template;
  return createHash('sha256')
    .update(canonicalJson(guidance))
    .digest('hex')
    .slice(0, 16);
}

/**
 * What a run can be compared with: those of the tests as they are now, those
 * of a newer version than this office knows or of an older one, or nothing,
 * from before the benchmark.
 */
export const BENCHMARK_ERAS = ['current', 'newer', 'older', 'before'] as const;
export type BenchmarkEra = (typeof BENCHMARK_ERAS)[number];

export function eraOf(
  run: Pick<BenchmarkRun, 'test' | 'version'>
): BenchmarkEra {
  if (run.version === 0) return 'before';
  const now = TEST_VERSIONS[run.test];
  if (run.version === now) return 'current';
  return run.version > now ? 'newer' : 'older';
}

/** The results with only their runs of one era; those without any left out. */
export function ofEra(
  results: readonly BenchmarkResult[],
  era: BenchmarkEra
): BenchmarkResult[] {
  return results.flatMap(result => {
    const runs = result.results.filter(run => eraOf(run) === era);
    return runs.length === 0 ? [] : [{ ...result, results: runs }];
  });
}

/** A result, and whether it ships with the office or is your own. */
export interface BenchmarkEntry {
  result: BenchmarkResult;
  source: 'published' | 'own';
}

/** What one test came to, over its rounds. */
export interface BenchmarkSummary {
  test: BenchmarkTest;
  /** Of the test. */
  version: number;
  rounds: number;
  /** Rounds in which the project was completed. */
  completed: number;
  checksPassed: number;
  checksTotal: number;
  /** The median of its rounds, as are the tokens and the cost. */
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
  /** Empty where it wasn't measured. */
  positions: PositionSummary[];
}

/** What one position came to in a test, over the rounds it took part in. */
export interface PositionSummary {
  position: string;
  model?: string | undefined;
  template?: PositionSetup['template'] | undefined;
  /** What else is not as it comes with the office. */
  changes?: PositionSetup['changes'] | undefined;
  rounds: number;
  /** The median of those rounds, as are the tokens and the cost. */
  modelSeconds: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  cost?: number | undefined;
  /** Of all those rounds together, as is the rest. */
  turns: number;
  turnsCutShort: number;
  toolCalls: number;
  toolCallsFailed: number;
  /** The tools with calls that failed, most failures first. */
  failedTools: { tool: string; total: number; failed: number }[];
  tasksDone: number;
  tasksSentBack: number;
  tasksBlocked: number;
}

/** What you said of results side by side, in the folder of your own results. */
export const COMPARISONS_FILE = 'comparisons.json';

/** What a team made, in the folder of its round. */
export const RUN_WORK_FOLDER = 'work';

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
  for (const name of names.filter(
    n => n.endsWith('.json') && n !== COMPARISONS_FILE
  )) {
    const file = path.join(dir, name);
    try {
      const result = parseBenchmark(JSON.parse(fs.readFileSync(file, 'utf8')));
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

/** All shared results in one file on the website, made after each merge. */
export const SHARED_BENCHMARKS_URL =
  'https://svanschooten.github.io/ai-office/benchmarks/benchmarks-2.json';

const SharedSchema = z.object({
  format: z.literal(2),
  results: z.array(z.unknown()),
});

/** The file on the website, of these results. */
export const toShared = (results: readonly BenchmarkResult[]) => ({
  format: 2 as const,
  results,
});

/**
 * What this office can use of the file on the website: a test or a result it
 * doesn't know is left out. `newer` counts the results that lost something.
 */
export function parseShared(content: unknown): {
  results: BenchmarkResult[];
  newer: number;
} {
  const results = new Map<string, BenchmarkResult>();
  let newer = 0;
  for (const found of SharedSchema.parse(content).results) {
    const all = (found as { results?: unknown } | null)?.results;
    const runs = Array.isArray(all)
      ? all.filter(run =>
          (BENCHMARK_TESTS as readonly unknown[]).includes(
            (run as { test?: unknown } | null)?.test
          )
        )
      : [];
    const { success, data } = BenchmarkResultSchema.safeParse({
      ...(found as object),
      results: runs,
    });
    if (success && !results.has(data.id)) results.set(data.id, data);
    if (!success || runs.length < (all as unknown[]).length) newer++;
  }
  return { results: [...results.values()], newer };
}

/** The office's copy of the shared results, and when it last looked. */
export const sharedBenchmarksFile = (home: string = getAIOfficeHome()) =>
  path.join(home, 'shared-benchmarks.json');

const SharedCopySchema = z.object({
  checkedAt: z.iso.datetime(),
  etag: z.string().optional(),
  shared: z.unknown(),
});
export type SharedCopy = z.infer<typeof SharedCopySchema>;

/** Undefined when there is none, or none this version can read. */
export function readSharedCopy(home?: string): SharedCopy | undefined {
  try {
    const copy = SharedCopySchema.parse(
      JSON.parse(fs.readFileSync(sharedBenchmarksFile(home), 'utf8'))
    );
    SharedSchema.parse(copy.shared);
    return copy;
  } catch {
    return undefined;
  }
}

/** Published, shared and own results, newest first; one you published is listed once. */
export function listBenchmarks(
  home?: string,
  published: string = PUBLISHED_BENCHMARKS_DIR
): {
  entries: BenchmarkEntry[];
  invalid: { file: string; error: string }[];
  /** Of the copy of the shared ones, when there is one. */
  shared?: { checkedAt: string; newer: number };
} {
  const shipped = readBenchmarks(published);
  const copy = readSharedCopy(home);
  const shared = copy && parseShared(copy.shared);
  const own = readBenchmarks(getBenchmarksDir(home));
  const packed = new Set(shipped.results.map(result => result.id));
  const others = [
    ...shipped.results,
    ...(shared?.results ?? []).filter(({ id }) => !packed.has(id)),
  ];
  const known = new Set(others.map(result => result.id));
  const entries = [
    ...others.map(result => ({
      result,
      source: 'published' as const,
    })),
    ...own.results
      .filter(result => !known.has(result.id))
      .map(result => ({ result, source: 'own' as const })),
  ].sort((a, b) => b.result.startedAt.localeCompare(a.result.startedAt));
  return {
    entries,
    invalid: [...shipped.invalid, ...own.invalid],
    ...(copy && shared
      ? { shared: { checkedAt: copy.checkedAt, newer: shared.newer } }
      : {}),
  };
}

/** What each test of a result came to, in the order of the tests. */
export function summarizeBenchmark(
  result: Pick<BenchmarkResult, 'results' | 'team'>
): BenchmarkSummary[] {
  return BENCHMARK_TESTS.flatMap(test => {
    const runs = result.results.filter(run => run.test === test);
    if (runs.length === 0) return [];
    const middle = (value: (run: BenchmarkRun) => number) =>
      median(runs.map(value));
    const total = (value: (run: BenchmarkRun) => number) =>
      runs.reduce((sum, run) => sum + value(run), 0);
    const timed = runs.filter(run => (run.modelSeconds ?? 0) > 0);
    const modelSeconds = timed.reduce((sum, r) => sum + r.modelSeconds!, 0);
    return {
      test,
      version: runs[0]!.version,
      rounds: runs.length,
      completed: runs.filter(run => run.ended === 'completed').length,
      checksPassed: total(run => run.checks.passed),
      checksTotal: total(run => run.checks.total),
      seconds: Math.round(middle(run => run.seconds)),
      inputTokens: Math.round(middle(run => run.tokens.input)),
      cachedTokens: Math.round(middle(run => run.tokens.cached)),
      outputTokens: Math.round(middle(run => run.tokens.output)),
      // Of some runs only, it would look cheaper than it is
      ...(runs.every(run => run.cost !== undefined)
        ? { cost: middle(run => run.cost!) }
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
      positions: summarizePositions(runs, result.team ?? []),
    };
  });
}

/** A team as text: the same for the same one, whatever its order. */
const teamKey = (team: NonNullable<BenchmarkRun['hired']>) =>
  team
    .map(({ position, count }) => `${position}:${count}`)
    .sort()
    .join(' ');

/**
 * The runs of its base run that a swap can be compared with: those of the
 * same test and version, by a team that the swap had too. A base run may have
 * had another team in each round.
 */
export function baseRunsOf(
  base: Pick<BenchmarkResult, 'results'>,
  swapped: Pick<BenchmarkResult, 'results'>
): BenchmarkRun[] {
  const key = ({ test, version, hired }: BenchmarkRun) =>
    hired && `${test} ${version} ${teamKey(hired)}`;
  const had = new Set(swapped.results.map(key));
  return base.results.filter(
    run => run.hired !== undefined && had.has(key(run))
  );
}

/**
 * Whether the time of two results says something: not of other hardware.
 * Someone's own office can use a provider and hardware of theirs together.
 */
export const sameMachine = (
  a: Pick<BenchmarkResult, 'runs' | 'hardware' | 'own'>,
  b: Pick<BenchmarkResult, 'runs' | 'hardware' | 'own'>
): boolean =>
  a.runs === b.runs &&
  (a.hardware === b.hardware || (a.runs === 'hosted' && a.own !== true));

function summarizePositions(
  runs: BenchmarkRun[],
  team: PositionSetup[]
): PositionSummary[] {
  const all = runs.flatMap(run => run.positions ?? []);
  return [...new Set(all.map(own => own.position))].map(position => {
    const rounds = all.filter(own => own.position === position);
    const setup = team.find(member => member.position === position);
    const middle = (value: (own: PositionRun) => number) =>
      median(rounds.map(value));
    const total = (value: (own: PositionRun) => number) =>
      rounds.reduce((sum, own) => sum + value(own), 0);
    const tools = [...new Set(rounds.flatMap(own => Object.keys(own.tools)))];
    return {
      position,
      ...(setup === undefined
        ? {}
        : {
            model: setup.model,
            template: setup.template,
            ...(setup.changes === undefined ? {} : { changes: setup.changes }),
          }),
      rounds: rounds.length,
      modelSeconds: middle(own => own.modelSeconds),
      inputTokens: Math.round(middle(own => own.tokens.input)),
      cachedTokens: Math.round(middle(own => own.tokens.cached)),
      outputTokens: Math.round(middle(own => own.tokens.output)),
      ...(rounds.every(own => own.cost !== undefined)
        ? { cost: middle(own => own.cost!) }
        : {}),
      turns: total(own => own.turns.total),
      turnsCutShort: total(own => own.turns.cutShort),
      toolCalls: total(own => own.toolCalls.total),
      toolCallsFailed: total(own => own.toolCalls.failed),
      failedTools: tools
        .map(tool => ({
          tool,
          total: total(own => own.tools[tool]?.total ?? 0),
          failed: total(own => own.tools[tool]?.failed ?? 0),
        }))
        .filter(({ failed }) => failed > 0)
        .sort((a, b) => b.failed - a.failed),
      tasksDone: total(own => own.tasks.done),
      tasksSentBack: total(own => own.tasks.sentBack),
      tasksBlocked: total(own => own.tasks.blocked),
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
