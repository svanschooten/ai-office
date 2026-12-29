/**
 * The benchmark: a model does the same tests as every other, and the
 * result is saved, to keep or to share.
 *
 *   npm run benchmark -- --model qwen3.5-4b --hardware "RTX 3060, 12 GB"
 *
 * See `docs/testing.md`. Each project gets an office of its own in a
 * temporary folder; your own office is not used.
 */
import * as fs from 'fs';
import * as path from 'path';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
  BENCHMARK_TESTS,
  type BenchmarkResult,
  BenchmarkResultSchema,
  type BenchmarkRun,
  type BenchmarkTest,
  getBenchmarksDir,
  type BenchmarkEntry,
  listBenchmarks,
  sameMachine,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  PROVIDERS,
  findProvider,
} from '@svanschooten/ai-office-core/config/providers';
import type { RealModel } from '../e2e/harness';
import { commit } from '../eval/measure';
import { duration, modelsOf, TEST_NAMES } from './format';
import { setupsOf } from './positions';
import { runReport } from './report';
import { runProject, stopOffices, withOffice } from './run-project';
import { containers, fetchBrowser, sandbox } from './sandbox';
import { parseSwap, Refused, type Swap, teamOf, testsOfSwap } from './swap';
import { BENCHMARK } from './tests';

const ROOT = path.resolve(__dirname, '../..');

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

function tests(text: string): BenchmarkTest[] {
  const names = text.split(',').map(name => name.trim());
  const unknown = names.filter(
    name => !(BENCHMARK_TESTS as readonly string[]).includes(name)
  );
  if (unknown.length > 0) {
    throw new InvalidArgumentError(
      `No test ${unknown.join(', ')}: there are ${BENCHMARK_TESTS.join(', ')}.`
    );
  }
  return names as BenchmarkTest[];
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

type Price = {
  input_per_mtok: number;
  output_per_mtok: number;
  cache_read_per_mtok?: number;
};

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

interface Options {
  model?: string | undefined;
  swap?: Swap | undefined;
  against?: string | undefined;
  swapPrice?: Price | undefined;
  provider?: string | undefined;
  url?: string | undefined;
  apiKeyEnv?: string | undefined;
  tests?: BenchmarkTest[] | undefined;
  rounds: number;
  hardware?: string | undefined;
  context?: number | undefined;
  by?: string | undefined;
  note?: string | undefined;
  price?: Price | undefined;
  maxCost?: number | undefined;
  answerTokens?: number | undefined;
  minutes?: number | undefined;
  keep?: boolean | undefined;
}

const program = new Command()
  .name('npm run benchmark --')
  .description(
    'Let a model do the tests, each in a temporary office, and save the result'
  )
  .option('--model <id>', 'The model of every position, as its server names it')
  .option(
    '--swap <position=model>',
    'Do a base run again with another model for one position, such as coder=qwen3.5-9b; `ceo` for the CEO. Goes with --against',
    swap
  )
  .option(
    '--against <id>',
    'The base run to compare a swap with: it gives the model, the tests and the teams'
  )
  .addOption(
    new Option(
      '--provider <id>',
      'What serves it: lmstudio unless you say so, or that of the base run'
    ).choices(PROVIDERS.map(provider => provider.id))
  )
  .option(
    '--url <address>',
    "The server's address, when it isn't the usual one"
  )
  .option(
    '--api-key-env <name>',
    'The environment variable the API key is in, when it is not the usual one'
  )
  .option(
    '--tests <names>',
    `Only these, with commas between, of ${BENCHMARK_TESTS.join(', ')}`,
    tests
  )
  .option('--rounds <n>', 'How often to do each; 3 to publish', whole, 1)
  .option(
    '--hardware <text>',
    'What the model runs on, such as "RTX 3060, 12 GB"'
  )
  .option(
    '--context <tokens>',
    "The model's context window, as you set it",
    whole
  )
  .option('--by <name>', 'Your name, if you want it with the result')
  .option(
    '--note <text>',
    'Anything else worth knowing, such as the quantization'
  )
  .option(
    '--price <input/cached/output>',
    'US dollars per million tokens, for a model whose price is not known',
    price
  )
  .option(
    '--swap-price <input/cached/output>',
    'The same, for the model of --swap',
    price
  )
  .option(
    '--max-cost <dollars>',
    'Stop before it costs more; 5 unless you say so, at a paid provider',
    positive
  )
  .option(
    '--answer-tokens <n>',
    'The most tokens an answer may take; 4096 for a local model, else 16384',
    whole
  )
  .option(
    '--minutes <n>',
    'Time for each project, instead of its own',
    positive
  )
  .option('--keep', 'Leave the temporary offices, to look into');

const say = (line: string) => void process.stdout.write(`${line}\n`);

/** Everything a run needs to know; from the base run too, for a swap. */
interface Plan {
  model: string;
  tests: BenchmarkTest[];
  options: Options;
  swap?: { base: BenchmarkResult; of: Swap };
}

function planOf(options: Options): Plan {
  const { model, swap: of, against } = options;
  if (of === undefined && against === undefined) {
    if (model === undefined) throw new Refused('Give the model with --model');
    return { model, options, tests: options.tests ?? [...BENCHMARK_TESTS] };
  }
  if (of === undefined || against === undefined) {
    throw new Refused(
      '--swap says which position gets another model, and --against which base run it is compared with: give both'
    );
  }
  const { result: base, source } = baseOf(against);
  const tests = testsOfSwap(base, of, options.tests);
  const same = <T>(name: string, given: T | undefined, had: T | undefined) => {
    if (given !== undefined && had !== undefined && given !== had) {
      throw new Refused(
        `${base.id} had ${String(had)} for ${name}, not ${String(given)}: leave it out, as only the model of the ${of.position} may differ`
      );
    }
    return given ?? had;
  };
  const provider =
    options.provider ?? PROVIDERS.find(({ name }) => name === base.server)?.id;
  same(
    '--provider',
    provider === undefined ? undefined : findProvider(provider)!.name,
    base.server
  );
  // What was typed in for a base run of your own holds for its swap
  const mine = source === 'own' ? base : undefined;
  return {
    model: same('--model', model, base.model)!,
    tests,
    swap: { base, of },
    options: {
      ...options,
      provider,
      answerTokens: same(
        '--answer-tokens',
        options.answerTokens,
        base.settings.answerTokens
      ),
      context: same('--context', options.context, base.settings.contextTokens),
      hardware: options.hardware ?? mine?.hardware,
      by: options.by ?? mine?.by,
    },
  };
}

function baseOf(id: string): BenchmarkEntry {
  const { entries } = listBenchmarks();
  const found = entries.find(({ result }) => result.id === id);
  if (found !== undefined) return found;
  const bases = entries
    .map(({ result }) => result)
    .filter(r => r.swap === undefined && r.results.some(run => run.hired));
  throw new Refused(
    `There is no result "${id}". ${bases.length === 0 ? 'Do a base run first, with --model' : `Base runs: ${bases.map(r => r.id).join(', ')}`}`
  );
}

/** What else is not the same as in the base run. Worth knowing, no reason to stop. */
function differences(base: BenchmarkResult, result: BenchmarkResult): string[] {
  const now = new Map(
    setupsOf(
      (base.team ?? []).map(own => own.position),
      ''
    ).map(own => [own.position, own.hash])
  );
  const changed = (base.team ?? [])
    .filter(own => now.get(own.position) !== own.hash)
    .map(own => own.position);
  return [
    ...(base.office.version === version()
      ? []
      : [
          `The base run is of AI.Office ${base.office.version}, and this is ${version()}.`,
        ]),
    ...(changed.length === 0
      ? []
      : [
          `Since the base run, the template changed of: ${changed.join(', ')}.`,
        ]),
    ...(sameMachine(base, result)
      ? []
      : [
          `The base run ran on ${base.hardware ?? 'hardware it does not name'}, and this on ${result.hardware ?? 'hardware you did not name (--hardware)'}: the times will not compare.`,
        ]),
  ];
}

function backendOf({ model: main, swap: swapped, options }: Plan): {
  model: RealModel;
  local: boolean;
  priced: boolean;
  server: string;
} {
  const provider = findProvider(options.provider ?? 'lmstudio')!;
  const local = provider.kind === 'local';
  const url = options.url ?? provider.url;
  if (local && url === undefined) {
    throw new Refused(`Give the address of the server with --url`);
  }
  const key = options.apiKeyEnv ?? provider.env;
  if (key !== undefined && !process.env[key]) {
    throw new Refused(
      `The environment variable ${key} is empty: put the API key in it, or name another with --api-key-env`
    );
  }
  const pricing: Record<string, Price> = {};
  let priced = true;
  const priceOf = (id: string, given: Price | undefined, option: string) => {
    const known =
      given ?? provider.models.find(model => model.id === id)?.pricing;
    if (known !== undefined) pricing[id] = known as Price;
    else if (local) priced = false;
    else {
      throw new Refused(
        `The price of ${id} is not known here, so its cost can't be limited: give it with ${option} input/cached/output`
      );
    }
  };
  priceOf(main, options.price, '--price');
  if (swapped !== undefined) {
    priceOf(swapped.of.model, options.swapPrice, '--swap-price');
  }
  return {
    local,
    priced,
    server: provider.name,
    model: {
      model: main,
      ...(swapped === undefined
        ? {}
        : { models: { [swapped.of.position]: swapped.of.model } }),
      backend: {
        type: provider.type,
        ...(url === undefined ? {} : { url }),
        ...(key === undefined ? {} : { api_key_env: key }),
        limits: {
          max_tokens_per_call: options.answerTokens ?? (local ? 4096 : 16_384),
        },
        ...(priced ? { pricing } : {}),
      },
    },
  };
}

/** Fail now, and not after an hour, when the model can't be reached. */
async function reach(model: RealModel): Promise<void> {
  await withOffice({ model }, false, async office => {
    // The test checks the key too; some servers list their models for anyone
    const test = await office.runCli(['backend', 'test', 'lmstudio']);
    const { code, out } = await office.runCli([
      'model',
      'list',
      '-b',
      'lmstudio',
    ]);
    if (test.code !== 0 || code !== 0) {
      let reason = 'it does not answer';
      try {
        reason = (JSON.parse(test.out) as { error?: string }).error ?? reason;
      } catch {
        // Not even a reason
      }
      throw new Refused(`The model can't be reached: ${reason}`);
    }
    const [found] = JSON.parse(out) as { models: { id: string }[] }[];
    const ids = found?.models.map(({ id }) => id) ?? [];
    const missing = [model.model, ...Object.values(model.models ?? {})].find(
      id => !ids.includes(id)
    );
    if (ids.length > 0 && missing !== undefined) {
      throw new Refused(
        `The server has no model "${missing}". It has: ${ids.slice(0, 30).join(', ')}`
      );
    }
  });
}

let stopping = false;

async function main(asked: Options): Promise<void> {
  const plan = planOf(asked);
  const { options, swap: swapped, tests } = plan;
  const { model, local, priced, server } = backendOf(plan);
  const projects = BENCHMARK.filter(({ test }) => tests.includes(test));
  const program = await containers();
  if (program === undefined && tests.some(test => test !== 'haiku')) {
    throw new Refused(
      'The tests run what the team makes in a container, and need Docker or Podman, started. Without one there is --tests haiku'
    );
  }
  const maxCost = priced ? (options.maxCost ?? 5) : undefined;

  const startedAt = new Date().toISOString();
  const result: BenchmarkResult = {
    format: 2,
    id: `${startedAt.slice(0, 16).replace(/[-:]/g, '').toLowerCase()}-${named(plan)}`,
    startedAt,
    office: { version: version(), ...head() },
    model: plan.model,
    ...(swapped === undefined
      ? {}
      : { swap: { ...swapped.of, against: swapped.base.id } }),
    runs: local ? 'local' : 'hosted',
    server,
    ...given('hardware', options.hardware),
    ...given('by', options.by),
    ...given('note', options.note),
    settings: {
      answerTokens: model.backend.limits!.max_tokens_per_call!,
      ...(options.context === undefined
        ? {}
        : { contextTokens: options.context }),
    },
    results: [],
  };
  // What was typed in must fit before hours of work, not after
  const typed = BenchmarkResultSchema.omit({ results: true }).safeParse(
    (({ results: _, ...rest }) => rest)(result)
  );
  if (!typed.success) {
    throw new Refused(
      typed.error.issues
        .map(issue => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')
    );
  }

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      say('Stopping the office. Results so far are saved.');
      void stopOffices(options.keep === true).finally(() => process.exit(130));
    });
  }

  await reach(model);
  if (projects.some(project => project.browser))
    await fetchBrowser(program!, say);
  const run = await sandbox(program);

  const file = path.join(getBenchmarksDir(), `${result.id}.json`);
  const folder = path.join(getBenchmarksDir(), result.id);
  if (fs.existsSync(file)) throw new Refused(`${file} is already there`);
  fs.mkdirSync(folder, { recursive: true });
  say(
    `${modelsOf(result)}: ${projects.length} test${projects.length === 1 ? '' : 's'}, ${options.rounds} time${options.rounds === 1 ? '' : 's'}${maxCost === undefined ? '' : `, for $${maxCost} at most`}. This can take hours; each project's result is saved as it ends.`
  );

  if (swapped !== undefined) {
    for (const difference of differences(swapped.base, result)) say(difference);
  }

  const pictures: Record<string, string[]> = {};
  const spent = () =>
    result.results.reduce((sum, { cost }) => sum + (cost ?? 0), 0);
  let missing: string | undefined;
  /** After each project, so that stopping early loses little. */
  const save = () => {
    if (result.results.length === 0) return;
    fs.writeFileSync(
      file,
      `${JSON.stringify(BenchmarkResultSchema.parse(result), null, 2)}\n`
    );
    fs.writeFileSync(
      path.join(folder, 'report.md'),
      runReport(result, { pictures, missing, base: swapped?.base })
    );
  };

  rounds: for (let round = 1; round <= options.rounds; round++) {
    for (const project of projects) {
      const left = maxCost === undefined ? undefined : maxCost - spent();
      if (left !== undefined && left < 0.0001) {
        missing = `Stopped at its limit of $${maxCost}: not everything ran.`;
        say(missing);
        break rounds;
      }
      say(`${TEST_NAMES[project.test]}, round ${round} …`);
      const outcome = await runProject(project, {
        round,
        office: { model },
        run,
        runner: program ?? 'disabled',
        priced,
        maxCost: left,
        minutes: options.minutes,
        ...(swapped === undefined
          ? {}
          : { team: teamOf(swapped.base, swapped.of, project.test, round) }),
        folder,
        keep: options.keep === true,
        say,
      });
      // What the office got to while it was stopped is no result
      if (stopping) return;
      if (outcome.run.tokens.input + outcome.run.tokens.output === 0) {
        // Says something of the server, nothing of the model
        throw new Refused(
          `The model gave no answer, so this is no result: ${outcome.error?.slice(0, 1500) ?? 'no reason given'}`
        );
      }
      result.results.push(outcome.run);
      const known = new Set((result.team ??= []).map(own => own.position));
      result.team.push(...outcome.team.filter(own => !known.has(own.position)));
      if (outcome.pictures.length > 0) {
        pictures[`${project.test}-${round}`] = outcome.pictures;
      }
      if (outcome.error !== undefined) {
        fs.appendFileSync(
          path.join(folder, 'log.txt'),
          `${project.test}, round ${round}: ${outcome.error}\n\n`
        );
      }
      save();
      say(`  ${line(outcome.run)}`);
      if (outcome.office !== undefined) say(`  kept in ${outcome.office}`);
    }
  }
  save();
  say(`
Result: ${file}
Report: ${path.join(folder, 'report.md')}

The web UI shows it under Benchmarks. To share it, read the result file first:
it is all that gets shared. Then:
  npm run benchmark:share -- ${result.id}`);
  if (swapped === undefined && result.results.some(run => run.hired)) {
    say(`
To see what another model for one position does, in the same teams:
  npm run benchmark -- --against ${result.id} --swap <position>=<model>`);
  }
}

/** The models in a file's name. */
function named({ model, swap: swapped }: Plan): string {
  const plain = (text: string, most: number) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .slice(0, most);
  return swapped === undefined
    ? plain(model, 60)
    : `${plain(model, 30)}-${plain(`${swapped.of.position}-${swapped.of.model}`, 50)}`;
}

function line(run: BenchmarkRun): string {
  return [
    run.ended === 'completed' ? 'completed' : `not completed (${run.ended})`,
    `${run.checks.passed} of ${run.checks.total} checks`,
    duration(run.seconds),
    ...(run.cost === undefined ? [] : [`$${run.cost.toFixed(4)}`]),
  ].join(', ');
}

function given<K extends string>(key: K, value: string | undefined) {
  return (value === undefined ? {} : { [key]: value }) as Partial<
    Record<K, string>
  >;
}

function version(): string {
  const file = path.join(ROOT, 'packages/core/package.json');
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string })
    .version;
}

function head(): { commit?: string } {
  const found = commit();
  return found === undefined ? {} : { commit: found };
}

program.parse();
main(program.opts<Options>()).catch((error: unknown) => {
  // The office went away under it
  if (stopping) return;
  process.stderr.write(
    `${error instanceof Refused ? error.message : error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
  );
  process.exitCode = 1;
});
