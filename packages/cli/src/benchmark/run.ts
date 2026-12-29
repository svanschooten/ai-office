/**
 * `ai-office benchmark run`: a model does the same tests as every other, and
 * the result is saved, to keep or to share.
 *
 * See `docs/testing.md`. Each project gets an office of its own in a
 * temporary folder; your own is only read, for its configuration.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  BENCHMARK_TESTS,
  type BenchmarkResult,
  BenchmarkResultSchema,
  type BenchmarkRun,
  type BenchmarkTest,
  getBenchmarksDir,
  type BenchmarkEntry,
  type BenchmarkPrice,
  listBenchmarks,
  type PositionSetup,
  sameMachine,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  cacheRates,
  DEFAULT_URLS,
  isLocalServer,
  PROVIDERS,
  findProvider,
} from '@svanschooten/ai-office-core/config/providers';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { RunLog } from '@svanschooten/ai-office-daemon/runtime/benchmark-runs';
import type { OfficeOptions, RealModel } from './office';
import { ownOptions, type Price, type RunOptions } from './options';
import { expected } from './estimate';
import { changedSince, picturesOf, type Resumed, resumedRun } from './resume';
import { commit } from './measure';
import { duration, modelsOf, madeOn, TEST_NAMES } from './format';
import { setupsOf } from './positions';
import {
  assign,
  copyOffice,
  keepKey,
  keptKey,
  modelsInUse,
  type OwnOffice,
  readBackends,
  readOwnOffice,
  serverName,
  unpriced,
  withAssignment,
} from './own';
import { runReport } from './report';
import { runProject, stopOffices, withOffice } from './run-project';
import { containers, fetchBrowser, sandbox } from './sandbox';
import { Refused, refuseSame, type Swap, teamOf, testsOfSwap } from './swap';
import { BENCHMARK, type BenchmarkProject } from './tests';

/** Everything a run needs to know; from the base run too, for a swap. */
interface Plan {
  /** Of every position; undefined for your own office. */
  model?: string;
  own?: OwnOffice;
  tests: BenchmarkTest[];
  options: RunOptions;
  swap?: { base: BenchmarkResult; of: Swap };
}

/** Options that say what your own office says itself. */
const SHIPPED_ONLY = {
  model: '--model',
  url: '--url',
  apiKeyEnv: '--api-key-env',
  backend: '--backend',
  server: '--server',
  price: '--price',
  swapPrice: '--swap-price',
  answerTokens: '--answer-tokens',
  contextTokens: '--context-tokens',
} as const;

function planOf(options: RunOptions, home: string): Plan {
  const { model, swap: of, against } = options;
  if (
    options.backend !== undefined &&
    [options.provider, options.url, options.apiKeyEnv].some(
      given => given !== undefined
    )
  ) {
    throw new Refused(
      '--backend says itself where the model is: leave out --provider, --url and --api-key-env'
    );
  }
  if ((of === undefined) !== (against === undefined)) {
    throw new Refused(
      '--swap says which position gets another model, and --against which base run it is compared with: give both'
    );
  }
  const entry = against === undefined ? undefined : baseOf(against, home);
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
    if (!shipped) return { own: readOwnOffice(home), options, tests };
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
    const own = readOwnOffice(home);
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
  if (options.backend !== undefined) {
    const { type } = sourceOf(options, home).backend;
    if (known !== undefined && type !== known.type) {
      throw new Refused(
        `${base.id} ran on ${base.server}, which the backend "${options.backend}" is not`
      );
    }
  } else if (known !== undefined) {
    same('--provider', findProvider(provider)!.name, base.server);
  }
  return {
    model: same('--model', model, base.model)!,
    tests,
    swap: { base, of },
    options: {
      ...typed,
      ...(options.backend === undefined ? { provider } : {}),
      server:
        known === undefined || options.backend !== undefined
          ? same('--server', options.server, base.server)
          : options.server,
      answerTokens: same(
        '--answer-tokens',
        options.answerTokens,
        base.settings.answerTokens
      ),
      contextTokens: same(
        '--context-tokens',
        options.contextTokens,
        base.settings.contextTokens
      ),
    },
  };
}

const providerOf = ({ provider }: RunOptions) =>
  findProvider(provider ?? 'lmstudio')!;

function baseOf(id: string, home: string): BenchmarkEntry {
  const { entries } = listBenchmarks(home);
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
  prices: BenchmarkPrice[];
  answerTokens?: number;
  /** Those on hardware of yours, which your office may use too. */
  servers: { type: string; url?: string | undefined }[];
  /** The models it needs, by the id of their backend. */
  needs: Map<string, Set<string>>;
  /** Of the positions that took part. */
  served(positions: readonly string[]): {
    runs: BenchmarkResult['runs'];
    server: string;
  };
}

/** What serves the models of a run with one of them for every position. */
interface Source {
  backend: RealModel['backend'];
  name: string;
  local: boolean;
  /** Its key, where that isn't in a variable or in `backend`. */
  key?: string | undefined;
  priceOf(model: string): Price | undefined;
}

function sourceOf(options: RunOptions, home: string): Source {
  if (options.backend !== undefined) {
    const backends = readBackends(home) ?? {};
    const own = Object.hasOwn(backends, options.backend)
      ? backends[options.backend]
      : undefined;
    if (own === undefined) {
      const ids = Object.keys(backends);
      throw new Refused(
        `Your office has no backend "${options.backend}". ${ids.length === 0 ? 'It has none' : `It has: ${ids.join(', ')}`}`
      );
    }
    return {
      backend: own,
      name: serverName(options.backend, own),
      local: isLocalServer(own),
      key: keptKey(home, options.backend),
      priceOf: model => own.pricing?.[model],
    };
  }
  const provider = providerOf(options);
  const url = options.url ?? provider.url;
  if (provider.kind === 'local' && url === undefined) {
    throw new Refused(`Give the address of the server with --url`);
  }
  const key = options.apiKeyEnv ?? provider.env;
  if (key !== undefined && (process.env[key] ?? '') === '') {
    throw new Refused(
      `The environment variable ${key} is empty: put the API key in it, or name another with --api-key-env`
    );
  }
  return {
    backend: {
      type: provider.type,
      ...(url === undefined ? {} : { url }),
      ...(key === undefined ? {} : { api_key_env: key }),
    },
    name: provider.name,
    // The same kind of server can be on this machine or at a provider
    local:
      provider.kind === 'local' && isLocalServer({ type: provider.type, url }),
    priceOf: id =>
      provider.models.find(model => model.id === id)?.pricing as
        Price | undefined,
  };
}

function shippedSetup(
  main: string,
  { swap: swapped, options }: Plan,
  home: string
): Setup {
  const source = sourceOf(options, home);
  const { backend, local, key } = source;
  const pricing: Record<string, Price> = {};
  let priced = true;
  const priceOf = (id: string, given: Price | undefined, option: string) => {
    const known = given ?? source.priceOf(id);
    if (known !== undefined) pricing[id] = known;
    else if (local) priced = false;
    else {
      throw new Refused(
        `The price of ${id} is not known here, so its cost can't be limited: give it with ${option} input/cached/output${options.backend === undefined ? '' : ', or with the backend in the web UI'}`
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
    prices: Object.entries(pricing).map(([id, price]) =>
      priceFor(backend.type, id, price)
    ),
    answerTokens,
    needs: new Map([
      ['lmstudio', new Set([main, ...(swapped ? [swapped.of.model] : [])])],
    ]),
    servers: local ? [backend] : [],
    served: () => ({
      runs: local ? 'local' : 'hosted',
      server: options.server ?? source.name,
    }),
    office: {
      ...(key === undefined
        ? {}
        : { prepare: temporary => keepKey(temporary, 'lmstudio', key) }),
      model: {
        model: main,
        ...(swapped === undefined
          ? {}
          : { models: { [swapped.of.position]: swapped.of.model } }),
        backend: {
          ...backend,
          limits: { ...backend.limits, max_tokens_per_call: answerTokens },
          pricing: priced ? pricing : undefined,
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
    servers: [...needs.keys()].filter(isLocal).map(id => own.backends[id]!),
    priced: [...needs.keys()].some(id => !isLocal(id)),
    prices: [...needs].flatMap(([id, models]) =>
      [...models].flatMap(model => {
        const { type, pricing } = own.backends[id]!;
        const price = pricing?.[model];
        return price === undefined ? [] : [priceFor(type, model, price)];
      })
    ),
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

/** With the rate for cached input that the office counts with. */
function priceFor(type: string, model: string, price: Price): BenchmarkPrice {
  const { input_per_mtok: input, output_per_mtok: output } = price;
  const rate = cacheRates(type, model)?.read;
  const cached =
    price.cache_read_per_mtok ??
    // Without the noise of the multiplication
    (rate === undefined ? undefined : Number((input * rate).toPrecision(12)));
  return { model, input, ...(cached === undefined ? {} : { cached }), output };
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

/** The backend of your office on a server that a run uses too. */
function sharedServer(
  home: string,
  servers: Setup['servers']
): string | undefined {
  const at = ({ type, url }: Setup['servers'][number]) =>
    url ?? DEFAULT_URLS[type as keyof typeof DEFAULT_URLS];
  const used = new Set(servers.map(at));
  return Object.entries(readBackends(home) ?? {}).find(([, own]) =>
    used.has(at(own))
  )?.[0];
}

export interface RunContext {
  /** The office whose results these join, and that is tested without --base. */
  home: string;
  /** Hears how far it is. */
  say: (line: string) => void;
  /** Asks before it spends money. */
  confirm: (question: string) => Promise<boolean>;
}

/** What a run will do, in sentences. */
export interface RunPreview {
  what: string;
  /** Of one that goes on. */
  done?: string;
  uses: string;
  time: string;
  /** Unset where nothing it uses has a price. */
  cost?: string;
  /** In US dollars. */
  maxCost?: number;
  /** What to know before it starts. */
  notes: string[];
}

export interface RunOutcome {
  result: BenchmarkResult;
  file: string;
  report: string;
  /** What to do with it, for a person. */
  text: string[];
}

/** Less than this, in US dollars, is no money left. */
const SMALLEST = 0.0001;

const toGoOn = (id: string) =>
  `Go on with it: ai-office benchmark run --resume ${id}`;

/** Take over what the run had, when nothing changed that its results rest on. */
function goOn(
  { id, result: had }: Resumed,
  result: BenchmarkResult,
  plan: Plan
): void {
  if (had === undefined) return;
  const then = had.office;
  const now = result.office;
  if (then.version !== now.version || then.commit !== now.commit) {
    const name = ({ version, commit }: typeof then) =>
      `${version}${commit === undefined ? '' : ` (${commit})`}`;
    throw new Refused(
      `${id} was started with AI.Office ${name(then)}, and this is ${name(now)}: one result is of one version. Start a new run`
    );
  }
  const changed = changedSince(had, plan.own, plan.swap?.of.position);
  if (changed.length > 0) {
    throw new Refused(
      `Since ${id} was stopped, your office has changed for: ${changed.join(', ')}. One result is of one configuration: put it back, or start a new run`
    );
  }
  Object.assign(result, had);
}

/** Set once it is interrupted: it ends the process when the offices are gone. */
let ending: Promise<void> | undefined;

/** Undefined when it wasn't to go on. */
export async function runBenchmark(
  asked: RunOptions,
  context: RunContext
): Promise<RunOutcome | { preview: RunPreview } | undefined> {
  try {
    return await runTests(asked, context);
  } catch (error) {
    // The office went away under it
    if (ending !== undefined) await ending;
    throw error;
  }
}

/** The most time it can take, and what that depends on. */
const longest = (left: readonly Step[], { minutes }: RunOptions) =>
  duration(
    left.reduce((sum, { project }) => sum + (minutes ?? project.minutes), 0) *
      60
  );

/** One project to do. */
interface Step {
  project: BenchmarkProject;
  round: number;
}

async function runTests(
  request: RunOptions,
  { home, say: tell, confirm }: RunContext
): Promise<RunOutcome | { preview: RunPreview } | undefined> {
  const resumed =
    request.resume === undefined
      ? undefined
      : await resumedRun(request.resume, request, home);
  const asked = {
    ...(resumed?.options ?? request),
    dryRun: request.dryRun,
  };
  const rounds = asked.rounds ?? 1;
  let say = tell;
  // Once there is something to go on with
  let hint = '';
  const plan = planOf(asked, home);
  const { options, swap: swapped, tests } = plan;
  const setup =
    plan.own === undefined
      ? shippedSetup(plan.model!, plan, home)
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

  const startedAt = resumed?.startedAt ?? new Date().toISOString();
  const result: BenchmarkResult = {
    format: 2,
    id:
      resumed?.id ??
      `${startedAt.slice(0, 16).replace(/[-:]/g, '').toLowerCase()}-${named(plan)}`,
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
      ...(options.contextTokens === undefined
        ? {}
        : { contextTokens: options.contextTokens }),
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

  if (resumed !== undefined) goOn(resumed, result, plan);
  const isDone = (test: BenchmarkTest, round: number) =>
    result.results.some(run => run.test === test && run.round === round);
  const left = Array.from({ length: rounds }, (_, i) => i + 1).flatMap(round =>
    projects
      .filter(({ test }) => !isDone(test, round))
      .map((project): Step => ({ project, round }))
  );
  const spent = () =>
    result.results.reduce((sum, { cost }) => sum + (cost ?? 0), 0);
  const before = spent();
  if (left.length === 0) {
    throw new Refused(
      `${result.id} has done all its tests: there is nothing left`
    );
  }
  if (maxCost !== undefined && maxCost - before < SMALLEST) {
    throw new Refused(
      `${result.id} has cost $${before.toFixed(2)}, and its limit is $${maxCost}: give a higher one with --max-cost`
    );
  }

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (ending !== undefined) return;
      say(`Stopping the office. Results so far are saved.${hint}`);
      ending = stopOffices(options.keep === true).finally(() =>
        process.exit(130)
      );
    });
  }

  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const used = [...setup.needs].map(
    ([backend, models]) =>
      `${[...models].join(', ')} (${plan.own === undefined ? result.server : backend})`
  );
  const share = sharedServer(home, setup.servers);
  const preview: RunPreview = {
    what: `${plan.own !== undefined && swapped === undefined ? 'Your own office' : modelsOf(result)}: ${count(projects.length, 'test')}, ${count(rounds, 'time')}.`,
    ...(resumed === undefined
      ? {}
      : {
          done: `${result.results.length} of ${projects.length * rounds} projects are done${before === 0 ? '' : `, for $${before.toFixed(2)}`}.`,
        }),
    uses: `It can use ${used.join(', ')}.`,
    time: `It takes ${longest(left, options)} at most. ${expected(
      home,
      result,
      left.map(({ project }) => project.test),
      setup.prices
    )} Each project's result is saved as it ends.`,
    ...(maxCost === undefined
      ? {}
      : {
          cost: `It stops once it has cost $${maxCost}, and can end a little over that: a call that has started is finished, and the CEO's first look at a project is not limited.`,
          maxCost,
        }),
    notes: [
      ...(share === undefined
        ? []
        : [
            `Your office has the same model server, as its backend "${share}": while both work, both are slower.`,
          ]),
      ...(swapped === undefined ? [] : differences(swapped, result, plan.own)),
    ],
  };
  const { what, done, uses, time, cost, notes } = preview;
  for (const text of [what, done, uses, time, cost, ...notes]) {
    if (text !== undefined) say(text);
  }
  if (options.dryRun === true) return { preview };
  if (
    maxCost !== undefined &&
    !(await confirm(
      `spend about $${before === 0 ? maxCost : (maxCost - before).toFixed(2)}${before === 0 ? '' : ' more'} at most on this benchmark`
    ))
  ) {
    return undefined;
  }
  await reach(setup);
  if (left.some(({ project }) => project.browser))
    await fetchBrowser(program!, say);
  const run = await sandbox(program);

  if (resumed === undefined) {
    result.id = claimId(getBenchmarksDir(home), result.id);
  }
  const log = await RunLog.open(home, {
    id: result.id,
    startedAt,
    options: ownOptions(asked),
    projects: projects.length * rounds,
    done: result.results.length,
    ...(maxCost === undefined ? {} : { cost: before, maxCost }),
    lines: resumed?.lines ?? [],
  });
  if (log === undefined) {
    throw new Refused(`${result.id} is at work already`);
  }
  hint = ` ${toGoOn(result.id)}`;
  say = line => {
    log.say(line);
    tell(line);
  };
  const file = path.join(getBenchmarksDir(home), `${result.id}.json`);
  const folder = path.join(getBenchmarksDir(home), result.id);
  const pictures = picturesOf(folder);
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

  try {
    for (const { project, round } of left) {
      const money = maxCost === undefined ? undefined : maxCost - spent();
      if (money !== undefined && money < SMALLEST) {
        missing = `Stopped at its limit of $${maxCost}: not everything ran.`;
        say(missing);
        break;
      }
      log.update({
        now: {
          test: project.test,
          round,
          since: new Date().toISOString(),
        },
      });
      say(`${TEST_NAMES[project.test]}, round ${round} …`);
      const outcome = await runProject(project, {
        round,
        office: setup.office,
        config: setup.config,
        run,
        runner: program ?? 'disabled',
        priced,
        maxCost: money,
        minutes: options.minutes,
        ...(swapped === undefined
          ? {}
          : { team: teamOf(swapped.base, swapped.of, project.test, round) }),
        folder,
        keep: options.keep === true,
        say,
      });
      // What the office got to while it was stopped is no result
      if (ending !== undefined) await ending;
      if (outcome.unusable !== undefined && outcome.run.ended !== 'completed') {
        missing = `Stopped, as a model can't be used: ${outcome.unusable.slice(0, 500)}. The project it was at is left out.`;
        if (result.results.length === 0) throw new Refused(missing);
        say(missing);
        break;
      }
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
      const using = new Set(result.team.map(({ model }) => model));
      const prices = setup.prices.filter(({ model }) => using.has(model));
      if (prices.length > 0) result.prices = prices;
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
      log.update({
        done: result.results.length,
        ...(maxCost === undefined ? {} : { cost: spent() }),
      });
      say(`  ${line(outcome.run)}`);
      if (outcome.office !== undefined) say(`  kept in ${outcome.office}`);
    }
    save();
  } catch (error) {
    missing = errorMessage(error);
    throw error;
  } finally {
    // One that was interrupted has no problem: it can go on
    if (ending === undefined) {
      log.update({ problem: missing });
      log.close();
    }
  }
  return {
    result,
    file,
    report: path.join(folder, 'report.md'),
    text: [
      `Result: ${file}`,
      `Report: ${path.join(folder, 'report.md')}`,
      ...(missing === undefined ? [] : [toGoOn(result.id)]),
      '',
      `See it with: ai-office benchmark show ${result.id}`,
      'The web UI shows it under Benchmarks, if this machine has your office.',
      `Share it with: ai-office benchmark share ${result.id}`,
      ...(swapped === undefined && result.results.some(run => run.hired)
        ? [
            'What another model for one position does, in the same teams:',
            `  ai-office benchmark run --against ${result.id} --swap <position>=${plan.own === undefined ? '' : '<backend>/'}<model>`,
          ]
        : []),
    ],
  };
}

/**
 * Make the folder of a result, and give its id: with a number after it when
 * another run began in the same minute, which may still be at work.
 */
export function claimId(dir: string, id: string): string {
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const free = n === 1 ? id : `${id}-${n}`;
    if (fs.existsSync(path.join(dir, `${free}.json`))) continue;
    try {
      fs.mkdirSync(path.join(dir, free));
      return free;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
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
  const file = path.join(packageRoot(), 'package.json');
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string })
    .version;
}

function head(): { commit?: string } {
  const found = commit();
  return found === undefined ? {} : { commit: found };
}
