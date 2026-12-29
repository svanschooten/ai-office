/**
 * The benchmark: a model does the same tests as every other, and the
 * result is saved, to keep or to share.
 *
 *   npm run benchmark
 *   npm run benchmark -- --base --model qwen3.5-4b --hardware "RTX 3060, 12 GB"
 *
 * See `docs/testing.md`. Each project gets an office of its own in a
 * temporary folder; your own is only read, for its configuration.
 */
import * as fs from 'fs';
import * as path from 'path';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
  BENCHMARK_SETS,
  BENCHMARK_TESTS,
  type BenchmarkResult,
  BenchmarkResultSchema,
  type BenchmarkRun,
  type BenchmarkTest,
  getBenchmarksDir,
  type BenchmarkEntry,
  listBenchmarks,
  type PositionSetup,
  sameMachine,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  PROVIDERS,
  findProvider,
} from '@svanschooten/ai-office-core/config/providers';
import type { OfficeOptions } from '../e2e/harness';
import { commit } from '../eval/measure';
import { getAIOfficeHome } from '@svanschooten/ai-office-core/paths';
import { duration, modelsOf, madeOn, TEST_NAMES } from './format';
import { setupsOf } from './positions';
import {
  assign,
  copyOffice,
  isLocalServer,
  modelsInUse,
  type OwnOffice,
  readOwnOffice,
  serverName,
  unpriced,
  withAssignment,
} from './own';
import { runReport } from './report';
import { runProject, stopOffices, withOffice } from './run-project';
import { containers, fetchBrowser, sandbox } from './sandbox';
import {
  parseSwap,
  Refused,
  refuseSame,
  type Swap,
  teamOf,
  testsOfSwap,
} from './swap';
import { BENCHMARK, testsNamed } from './tests';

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
  base?: true | undefined;
  server?: string | undefined;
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
    'Let your office do the tests, or with --base any model, each in a temporary office, and save the result'
  )
  .option(
    '--base',
    'Test a model with the configuration that comes with AI.Office, not your own'
  )
  .option(
    '--model <id>',
    'With --base: the model of every position, as its server names it'
  )
  .option(
    '--swap <position=model>',
    'Do a base run again with another model for one position, such as coder=qwen3.5-9b; `ceo` for the CEO. In your own office also with a backend, as backend/model. Goes with --against',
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
    '--server <name>',
    "What to call it in the result, such as the provider's name"
  )
  .option(
    '--api-key-env <name>',
    'The environment variable the API key is in, when it is not the usual one'
  )
  .option(
    '--tests <names>',
    `Only these, with commas between: quick for a first look at a model (${BENCHMARK_SETS.quick.join(', ')}), or any of ${BENCHMARK_TESTS.join(', ')}`,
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
  /** Of every position; undefined for your own office. */
  model?: string;
  own?: OwnOffice;
  tests: BenchmarkTest[];
  options: Options;
  swap?: { base: BenchmarkResult; of: Swap };
}

/** Options that say what your own office says itself. */
const SHIPPED_ONLY = {
  model: '--model',
  url: '--url',
  apiKeyEnv: '--api-key-env',
  server: '--server',
  price: '--price',
  swapPrice: '--swap-price',
  answerTokens: '--answer-tokens',
  context: '--context',
} as const;

function planOf(options: Options): Plan {
  const { model, swap: of, against } = options;
  if ((of === undefined) !== (against === undefined)) {
    throw new Refused(
      '--swap says which position gets another model, and --against which base run it is compared with: give both'
    );
  }
  const entry = against === undefined ? undefined : baseOf(against);
  const shipped =
    entry === undefined ? options.base === true : entry.result.own !== true;
  if (!shipped) {
    const extra = (
      Object.keys(SHIPPED_ONLY) as (keyof typeof SHIPPED_ONLY)[]
    ).filter(key => options[key] !== undefined);
    if (options.provider !== undefined || extra.length > 0) {
      const names = [
        ...(options.provider === undefined ? [] : ['--provider']),
        ...extra.map(key => SHIPPED_ONLY[key]),
      ];
      throw new Refused(
        `This tests your own office, which has its own models: ${names.join(', ')} can't go with it. To test a model with the configuration that comes with AI.Office, add --base`
      );
    }
  }
  if (entry === undefined || of === undefined) {
    const tests = options.tests ?? [...BENCHMARK_TESTS];
    if (!shipped)
      return { own: readOwnOffice(getAIOfficeHome()), options, tests };
    if (model === undefined) {
      throw new Refused('Give the model with --model');
    }
    return { model, options, tests };
  }
  const { result: base, source } = entry;
  const tests = testsOfSwap(base, of, options.tests);
  // What was typed in for a base run of your own holds for its swap
  const mine = source === 'own' ? base : undefined;
  const typed = {
    ...options,
    hardware: options.hardware ?? mine?.hardware,
    by: options.by ?? mine?.by,
  };
  if (!shipped) {
    if (mine === undefined) {
      throw new Refused(
        `${base.id} is of someone else's office, and its configuration is not here`
      );
    }
    const own = readOwnOffice(getAIOfficeHome());
    const change = assign(own, of);
    const now = own.assignments.find(a => a.position === of.position);
    if (change.backend === now?.backend) {
      refuseSame(base, { ...of, model: change.model });
    }
    return {
      own: withAssignment(own, change),
      tests,
      swap: { base, of: { position: of.position, model: change.model } },
      options: typed,
    };
  }
  const same = <T>(name: string, given: T | undefined, had: T | undefined) => {
    if (given !== undefined && had !== undefined && given !== had) {
      throw new Refused(
        `${base.id} had ${String(had)} for ${name}, not ${String(given)}: leave it out, as only the model of the ${of.position} may differ`
      );
    }
    return given ?? had;
  };
  const known = PROVIDERS.find(({ name }) => name === base.server);
  // One that is not in our list was named with --server
  const provider = options.provider ?? known?.id ?? 'openai-compatible';
  if (known !== undefined) {
    same('--provider', findProvider(provider)!.name, base.server);
  }
  return {
    model: same('--model', model, base.model)!,
    tests,
    swap: { base, of },
    options: {
      ...typed,
      provider,
      server:
        known === undefined
          ? same('--server', options.server, base.server)
          : options.server,
      answerTokens: same(
        '--answer-tokens',
        options.answerTokens,
        base.settings.answerTokens
      ),
      context: same('--context', options.context, base.settings.contextTokens),
    },
  };
}

const providerOf = ({ provider }: Options) =>
  findProvider(provider ?? 'lmstudio')!;

function baseOf(id: string): BenchmarkEntry {
  const { entries } = listBenchmarks();
  const found = entries.find(({ result }) => result.id === id);
  if (found !== undefined) return found;
  const bases = entries
    .map(({ result }) => result)
    .filter(r => r.swap === undefined && r.results.some(run => run.hired));
  throw new Refused(
    `There is no result "${id}". ${bases.length === 0 ? 'Do a run without --swap first' : `Runs to compare with: ${bases.map(r => r.id).join(', ')}`}`
  );
}

/** What else is not the same as in the base run. Worth knowing, no reason to stop. */
function differences(
  { base, of }: { base: BenchmarkResult; of: Swap },
  result: BenchmarkResult,
  own: OwnOffice | undefined
): string[] {
  const team = base.team ?? [];
  const now = setupsOf(
    team.map(({ position }) => position),
    own?.home ?? ''
  );
  const differs = (
    other: (now: PositionSetup, then: PositionSetup) => boolean
  ) =>
    team
      .filter(then => {
        const its = now.find(({ position }) => position === then.position);
        return its === undefined || other(its, then);
      })
      .map(({ position }) => position);
  const changed = differs((a, b) => a.hash !== b.hash);
  const moved =
    own === undefined
      ? []
      : differs(
          (a, b) => a.position !== of.position && a.model !== b.model
        ).filter(position => !changed.includes(position));
  return [
    ...(base.office.version === version()
      ? []
      : [
          `The base run is of AI.Office ${base.office.version}, and this is ${version()}.`,
        ]),
    ...(changed.length === 0
      ? []
      : [
          `Since the base run, what these work with has changed: ${changed.join(', ')}.`,
        ]),
    ...(moved.length === 0
      ? []
      : [`Since the base run, these got another model: ${moved.join(', ')}.`]),
    ...(sameMachine(base, result)
      ? []
      : [
          `The base run ran on ${madeOn(base)}, and this on ${madeOn(result)}${result.hardware === undefined && result.runs === 'local' ? ' (name it with --hardware)' : ''}: the times will not compare.`,
        ]),
  ];
}

/** The office the tests run in, and what serves its models. */
interface Setup {
  office: Pick<OfficeOptions, 'model' | 'prepare'>;
  config?: Record<string, unknown>;
  priced: boolean;
  answerTokens?: number;
  /** The models it needs, by the id of their backend. */
  needs: Map<string, Set<string>>;
  /** Of the positions that took part. */
  served(positions: readonly string[]): {
    runs: BenchmarkResult['runs'];
    server: string;
  };
}

function shippedSetup(main: string, { swap: swapped, options }: Plan): Setup {
  const provider = providerOf(options);
  const url = options.url ?? provider.url;
  if (provider.kind === 'local' && url === undefined) {
    throw new Refused(`Give the address of the server with --url`);
  }
  // The same kind of server can be on this machine or at a provider
  const local =
    provider.kind === 'local' && isLocalServer({ type: provider.type, url });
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
  const answerTokens = options.answerTokens ?? (local ? 4096 : 16_384);
  return {
    priced,
    answerTokens,
    needs: new Map([
      ['lmstudio', new Set([main, ...(swapped ? [swapped.of.model] : [])])],
    ]),
    served: () => ({
      runs: local ? 'local' : 'hosted',
      server: options.server ?? provider.name,
    }),
    office: {
      model: {
        model: main,
        ...(swapped === undefined
          ? {}
          : { models: { [swapped.of.position]: swapped.of.model } }),
        backend: {
          type: provider.type,
          ...(url === undefined ? {} : { url }),
          ...(key === undefined ? {} : { api_key_env: key }),
          limits: { max_tokens_per_call: answerTokens },
          ...(priced ? { pricing } : {}),
        },
      },
    },
  };
}

function ownSetup(own: OwnOffice): Setup {
  const missing = unpriced(own);
  if (missing.length > 0) {
    throw new Refused(
      `These models have no price in your office, so the cost can't be limited: ${missing.join(', ')}. Give them one with the backend in the web UI, or in backends.yaml`
    );
  }
  const needs: Setup['needs'] = new Map();
  for (const { position, backend, model } of modelsInUse(own)) {
    if (!Object.hasOwn(own.backends, backend)) {
      throw new Refused(
        `The ${position} of your office uses the backend "${backend}", which it doesn't have`
      );
    }
    needs.set(backend, (needs.get(backend) ?? new Set()).add(model));
  }
  const isLocal = (id: string) => isLocalServer(own.backends[id]!);
  return {
    needs,
    priced: [...needs.keys()].some(id => !isLocal(id)),
    config: own.config,
    office: { prepare: (home, env) => copyOffice(own, home, env) },
    served: positions => {
      const used = own.assignments
        .filter(({ position }) => positions.includes(position))
        .map(({ backend }) => backend);
      return {
        runs: used.every(isLocal) ? 'local' : 'hosted',
        server: [
          ...new Set(used.map(id => serverName(id, own.backends[id]!))),
        ].join(', '),
      };
    },
  };
}

/** Fail now, and not after an hour, when a model can't be reached. */
async function reach(setup: Setup): Promise<void> {
  await withOffice(setup.office, false, async office => {
    for (const [backend, models] of setup.needs) {
      // The test checks the key too; some servers list their models for anyone
      const test = await office.runCli(['backend', 'test', backend]);
      const { code, out } = await office.runCli([
        'model',
        'list',
        '-b',
        backend,
      ]);
      if (test.code !== 0 || code !== 0) {
        let reason = 'it does not answer';
        try {
          reason = (JSON.parse(test.out) as { error?: string }).error ?? reason;
        } catch {
          // Not even a reason
        }
        throw new Refused(
          `${[...models].join(', ')} can't be reached: ${reason}`
        );
      }
      const [found] = JSON.parse(out) as { models: { id: string }[] }[];
      const ids = found?.models.map(({ id }) => id) ?? [];
      const missing = [...models].find(id => !ids.includes(id));
      if (ids.length > 0 && missing !== undefined) {
        throw new Refused(
          `The server has no model "${missing}". It has: ${ids.slice(0, 30).join(', ')}`
        );
      }
    }
  });
}

let stopping = false;

async function main(asked: Options): Promise<void> {
  const plan = planOf(asked);
  const { options, swap: swapped, tests } = plan;
  const setup =
    plan.own === undefined
      ? shippedSetup(plan.model!, plan)
      : ownSetup(plan.own);
  const { priced } = setup;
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
    model: plan.model ?? swapped?.base.model ?? 'own office',
    ...(plan.own === undefined ? {} : { own: true as const }),
    ...(swapped === undefined
      ? {}
      : { swap: { ...swapped.of, against: swapped.base.id } }),
    // Of your own office only known for sure once a team was hired
    ...setup.served([
      'ceo',
      ...(swapped?.base.team ?? []).map(({ position }) => position),
    ]),
    ...given('hardware', options.hardware),
    ...given('by', options.by),
    ...given('note', options.note),
    settings: {
      ...(setup.answerTokens === undefined
        ? {}
        : { answerTokens: setup.answerTokens }),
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

  await reach(setup);
  if (projects.some(project => project.browser))
    await fetchBrowser(program!, say);
  const run = await sandbox(program);

  const file = path.join(getBenchmarksDir(), `${result.id}.json`);
  const folder = path.join(getBenchmarksDir(), result.id);
  if (fs.existsSync(file)) throw new Refused(`${file} is already there`);
  fs.mkdirSync(folder, { recursive: true });
  say(
    `${plan.own !== undefined && swapped === undefined ? 'Your own office' : modelsOf(result)}: ${projects.length} test${projects.length === 1 ? '' : 's'}, ${options.rounds} time${options.rounds === 1 ? '' : 's'}${maxCost === undefined ? '' : `, for $${maxCost} at most`}. This can take hours; each project's result is saved as it ends.`
  );

  if (swapped !== undefined) {
    for (const difference of differences(swapped, result, plan.own)) {
      say(difference);
    }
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
        office: setup.office,
        config: setup.config,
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
      Object.assign(
        result,
        setup.served(result.team.map(({ position }) => position))
      );
      if (plan.own !== undefined && swapped === undefined) {
        const models = new Set(result.team.map(({ model }) => model));
        result.model = [...models].join(', ').slice(0, 200);
      }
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
  npm run benchmark -- --against ${result.id} --swap <position>=${plan.own === undefined ? '' : '<backend>/'}<model>`);
  }
}

/** The models in a file's name. */
function named({ model = 'own-office', swap: swapped }: Plan): string {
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
