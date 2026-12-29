/** The options of `benchmark run`, light enough to load with every command. */
import { InvalidArgumentError, Option } from 'commander';
import {
  BENCHMARK_SETS,
  BENCHMARK_TESTS,
  type BenchmarkTest,
} from '@svanschooten/ai-office-core/benchmarks';
import { PROVIDERS } from '@svanschooten/ai-office-core/config/providers';
import { parseSwap, type Swap } from './swap';

export type Price = {
  input_per_mtok: number;
  output_per_mtok: number;
  cache_read_per_mtok?: number | undefined;
};

export interface RunOptions {
  base?: true | undefined;
  server?: string | undefined;
  model?: string | undefined;
  backend?: string | undefined;
  swap?: Swap | undefined;
  against?: string | undefined;
  swapPrice?: Price | undefined;
  provider?: string | undefined;
  url?: string | undefined;
  apiKeyEnv?: string | undefined;
  tests?: BenchmarkTest[] | undefined;
  rounds?: number | undefined;
  /** The id of a run that was stopped: its options are used again. */
  resume?: string | undefined;
  hardware?: string | undefined;
  contextTokens?: number | undefined;
  by?: string | undefined;
  note?: string | undefined;
  price?: Price | undefined;
  maxCost?: number | undefined;
  answerTokens?: number | undefined;
  minutes?: number | undefined;
  keep?: boolean | undefined;
  dryRun?: boolean | undefined;
  background?: boolean | undefined;
}

function positive(text: string): number {
  const n = Number(text);
  if (!(n > 0)) throw new InvalidArgumentError('It must be above 0.');
  return n;
}

function whole(text: string): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) {
    throw new InvalidArgumentError('It must be a whole number above 0.');
  }
  return n;
}

/** The tests that `--tests` names, one by one or as a set, each once. */
export function testsNamed(text: string): {
  known: BenchmarkTest[];
  unknown: string[];
} {
  const sets: Record<string, readonly string[]> = BENCHMARK_SETS;
  const asked = text
    .split(',')
    .map(name => name.trim())
    .flatMap(name => (Object.hasOwn(sets, name) ? sets[name]! : [name]));
  return {
    known: BENCHMARK_TESTS.filter(test => asked.includes(test)),
    unknown: asked.filter(
      name => !(BENCHMARK_TESTS as readonly string[]).includes(name)
    ),
  };
}

function tests(text: string): BenchmarkTest[] {
  const { known, unknown } = testsNamed(text);
  if (unknown.length > 0) {
    throw new InvalidArgumentError(
      `No test ${unknown.join(', ')}: there are ${BENCHMARK_TESTS.join(', ')}, and the sets ${Object.keys(BENCHMARK_SETS).join(' and ')}.`
    );
  }
  return known;
}

function swap(text: string): Swap {
  const parsed = parseSwap(text);
  if (parsed === undefined) {
    throw new InvalidArgumentError(
      'It must be position=model, such as coder=qwen3.5-9b.'
    );
  }
  return parsed;
}

function price(text: string): Price {
  const [input, cached, output, ...rest] = text.split('/').map(Number);
  const parts = [input, cached, output];
  if (rest.length > 0 || parts.some(n => !(n !== undefined && n >= 0))) {
    throw new InvalidArgumentError(
      'It must be input/cached/output, such as 0.10/0.01/0.50.'
    );
  }
  return {
    input_per_mtok: input!,
    cache_read_per_mtok: cached!,
    output_per_mtok: output!,
  };
}

const option = <T>(
  flags: string,
  description: string,
  parse?: (text: string) => T
) => {
  const made = new Option(flags, description);
  return parse === undefined ? made : made.argParser(parse);
};

/** In the order the help shows them. */
export const RUN_OPTIONS: readonly Option[] = [
  option(
    '--base',
    'Test a model with the configuration that comes with AI.Office, not your own'
  ),
  option(
    '--model <id>',
    'With --base: the model of every position, as its server names it'
  ),
  option(
    '--swap <position=model>',
    'Do a base run again with another model for one position, such as coder=qwen3.5-9b; `ceo` for the CEO. In your own office also with a backend, as backend/model. Goes with --against',
    swap
  ),
  option(
    '--against <id>',
    'The base run to compare a swap with: it gives the model, the tests and the teams'
  ),
  option(
    '--provider <id>',
    'What serves it: lmstudio unless you say so, or that of the base run'
  ).choices(PROVIDERS.map(provider => provider.id)),
  option(
    '--backend <id>',
    'What serves it: this backend of your own office, with its address, key and prices'
  ),
  option(
    '--url <address>',
    "The server's address, when it isn't the usual one"
  ),
  option(
    '--server <name>',
    "What to call it in the result, such as the provider's name"
  ),
  option(
    '--api-key-env <name>',
    'The environment variable the API key is in, when it is not the usual one'
  ),
  option(
    '--tests <names>',
    `Only these, with commas between: quick for a first look at a model (${BENCHMARK_SETS.quick.join(', ')}), or any of ${BENCHMARK_TESTS.join(', ')}`,
    tests
  ),
  option(
    '--rounds <n>',
    'How often to do each: once unless you say so; 3 to publish',
    whole
  ),
  option(
    '--hardware <text>',
    'What the model runs on, such as "RTX 3060, 12 GB"'
  ),
  option(
    '--context-tokens <n>',
    "The model's context window, as you set it",
    whole
  ),
  option('--by <name>', 'Your name, if you want it with the result'),
  option(
    '--note <text>',
    'Anything else worth knowing, such as the quantization'
  ),
  option(
    '--price <input/cached/output>',
    'US dollars per million tokens, for a model whose price is not known',
    price
  ),
  option(
    '--swap-price <input/cached/output>',
    'The same, for the model of --swap',
    price
  ),
  option(
    '--max-cost <dollars>',
    'Stop before it costs more; 5 unless you say so, at a paid provider',
    positive
  ),
  option(
    '--answer-tokens <n>',
    'The most tokens an answer may take; 4096 for a local model, else 16384',
    whole
  ),
  option(
    '--minutes <n>',
    'Time for each project, instead of its own',
    positive
  ),
  option('--keep', 'Leave the temporary offices, to look into'),
  option(
    '--resume <id>',
    'Go on with a run that was stopped, as it was started; only --max-cost and --keep go with it'
  ),
  option(
    '--dry-run',
    'Only say what it would do, how long it takes and what it can cost'
  ),
  option(
    '--background',
    'Let the daemon run it, also one on another machine; follow it with benchmark status. With --base it needs --backend'
  ),
];

/** Without the CLI's own options, such as `--yes`, which commander gives too. */
export const ownOptions = (options: RunOptions): Record<string, unknown> =>
  Object.fromEntries(
    RUN_OPTIONS.map(made => made.attributeName())
      .map(name => [name, options[name as keyof RunOptions]] as const)
      .filter(
        ([name, value]) =>
          !['resume', 'dryRun', 'background'].includes(name) &&
          value !== undefined
      )
  );
