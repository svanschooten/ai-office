/**
 * `benchmark`: the results the office has, its own and the published ones,
 * from the daemon, so for a remote office too; and a run of the tests, which
 * is of this machine.
 */
import { Command } from 'commander';
import chalk from 'chalk';
import {
  BENCHMARK_ERAS,
  BENCHMARK_TEST_INFO,
  BENCHMARK_TESTS,
  type BenchmarkEra,
  type BenchmarkTest as TestId,
} from '@svanschooten/ai-office-core/benchmarks';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import type {
  Benchmark,
  BenchmarkPosition,
  BenchmarkTest,
} from '@svanschooten/ai-office-contract';
import { allPages, type ApiClient } from '../api/client';
import { RUN_OPTIONS, type RunOptions } from '../benchmark/options';
import type { Outcome, Runner } from '../action';
import type { CommandContext } from '../context';
import { UsageError } from '../errors';
import { table } from '../format';

const ERAS: Record<BenchmarkEra, string> = {
  current: 'With the tests as they are now',
  newer: 'With newer tests than this office knows: not to compare with others',
  older: 'With older versions of the tests: not to compare with those of now',
  before: 'From before the benchmark: not to compare with others',
};

const isTest = (id: string): id is TestId =>
  (BENCHMARK_TESTS as readonly string[]).includes(id);

/** `46 min`, `2 h 5 min`. */
function duration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const dollars = (cost: number | undefined) =>
  cost === undefined ? '–' : `$${cost.toFixed(cost < 0.1 ? 3 : 2)}`;

function tokens(n: number): string {
  if (n < 1000) return String(n);
  return n < 999_500
    ? `${Math.round(n / 1000)}k`
    : `${(n / 1_000_000).toFixed(2)}M`;
}

const times = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const day = (time: string) => time.slice(0, 10);

/** What did the tests: a model, or in a swap a model and another. */
function modelsOf({ model, own, swap }: Benchmark): string {
  const base = own ? `own office (${model})` : model;
  return swap === undefined
    ? base
    : `${base}, with ${swap.model} as ${swap.position}`;
}

function ranOn({ runs, server, hardware }: Benchmark): string {
  const on =
    runs === 'hosted'
      ? [server ?? 'a provider', hardware]
      : [server, hardware ?? 'hardware not given'];
  return on.filter(part => part !== undefined).join(', ');
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Of one round of all these tests; undefined when one has no price. */
const costOf = (tests: readonly BenchmarkTest[]) =>
  tests.every(({ cost }) => cost !== undefined)
    ? sum(tests.map(({ cost }) => cost!))
    : undefined;

type Shared = Awaited<ReturnType<ApiClient['getBenchmarks']>>['shared'];

async function read(client: ApiClient) {
  let invalid: { file: string; error: string }[] = [];
  let shared: Shared | undefined;
  const results = await allPages(async page => {
    const found = await client.getBenchmarks(page);
    ({ invalid, shared } = found);
    return found;
  });
  // The API pages by id
  results.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { results, invalid, shared };
}

/** What there is of the results on the website. */
function aboutShared(shared: Shared | undefined): string[] {
  // A daemon of before 0.6.0 doesn't fetch them
  if (shared === undefined) return [];
  if (!shared.enabled) {
    return [
      'Without the results that others shared: ai-office benchmark shared on',
    ];
  }
  const { checkedAt, newer, error } = shared;
  return [
    ...(checkedAt === undefined
      ? []
      : [
          `With the results that others shared, of ${checkedAt.slice(0, 16).replace('T', ' ')} UTC.`,
        ]),
    ...(newer === 0
      ? []
      : [
          `${times(newer, 'shared result')} take a newer AI.Office to show all.`,
        ]),
    ...(error === undefined
      ? []
      : [chalk.yellow(`The shared results were not fetched: ${error}`)]),
  ];
}

/** Lines for each group of runs that can be compared, under what it is. */
function perEra(
  results: readonly Benchmark[],
  lines: (results: Benchmark[]) => readonly string[]
): string[] {
  return BENCHMARK_ERAS.flatMap(era => {
    const own = results.flatMap(result => {
      const tests = result.tests.filter(test => test.era === era);
      return tests.length === 0 ? [] : [{ ...result, tests }];
    });
    return own.length === 0 ? [] : [chalk.bold(ERAS[era]), ...lines(own), ''];
  });
}

async function list(context: CommandContext): Promise<Outcome> {
  const { results, invalid, shared } = await read(context.client);
  return {
    data: { results, invalid, shared },
    text: [
      ...(results.length === 0
        ? ['No benchmark results.']
        : perEra(results, own =>
            table(
              own.map(result => ({
                id: result.id,
                model: modelsOf(result),
                tests: `${result.tests.length}/${BENCHMARK_TESTS.length}`,
                checks: `${sum(result.tests.map(t => t.checksPassed))}/${sum(result.tests.map(t => t.checksTotal))}`,
                time: duration(sum(result.tests.map(t => t.seconds))),
                cost: dollars(costOf(result.tests)),
                date: day(result.startedAt),
                from: result.source === 'own' ? 'you' : 'published',
              }))
            )
          )),
      ...invalid.map(bad => chalk.red(`invalid: ${bad.file}\n  ${bad.error}`)),
      ...(context.options.quiet === true ? [] : aboutShared(shared)),
      ...(context.options.quiet === true || results.length === 0
        ? []
        : [
            'Time and cost are of one round of the tests it did.',
            'One result: ai-office benchmark show <id>',
            `One test, by result: ai-office benchmark show <test>, any of ${BENCHMARK_TESTS.join(', ')}`,
          ]),
    ],
  };
}

const measures = (test: BenchmarkTest) => ({
  completed: `${test.completed}/${test.rounds}`,
  checks: `${test.checksPassed}/${test.checksTotal}`,
  time: duration(test.seconds),
  'tokens in': tokens(test.inputTokens),
  'tokens out': tokens(test.outputTokens),
  cost: dollars(test.cost),
});

/** How the results compare in one test. */
function comparison(test: TestId, results: readonly Benchmark[]): string[] {
  const { name, what } = BENCHMARK_TEST_INFO[test];
  return [
    `${chalk.bold(name)}  ${chalk.gray(what)}`,
    '',
    ...(results.length === 0
      ? ['No results of this test.']
      : perEra(results, own =>
          table(
            own.map(result => ({
              id: result.id,
              model: modelsOf(result),
              ...measures(result.tests[0]!),
              'ran on': ranOn(result),
            }))
          )
        )),
  ];
}

function about(result: Benchmark): string[] {
  const { swap } = result;
  return [
    `${chalk.cyan(result.id)}  ${chalk.bold(modelsOf(result))}`,
    `${result.source === 'own' ? 'Your own' : 'Published'}, of ${day(result.startedAt)}, with AI.Office ${result.officeVersion}${result.by === undefined ? '' : `, by ${result.by}`}`,
    `Ran on: ${ranOn(result)}`,
    ...(swap === undefined
      ? []
      : [`A swap of the ${swap.position}, to compare with ${swap.against}`]),
    ...(result.note === undefined ? [] : [`Note: ${result.note}`]),
    '',
  ];
}

const failed = ({ failedChecks, rounds }: BenchmarkTest) =>
  failedChecks.map(
    check => `${check.name}${rounds > 1 ? ` (${check.times}×)` : ''}`
  );

function overview(result: Benchmark): string[] {
  const wrong = result.tests.filter(t => t.failedChecks.length > 0);
  return [
    ...about(result),
    ...perEra([result], ([own]) =>
      table(own!.tests.map(test => ({ test: test.test, ...measures(test) })))
    ),
    ...(wrong.length === 0
      ? []
      : [
          chalk.bold("Checks that didn't pass"),
          ...wrong.map(test => `  ${test.test}: ${failed(test).join(', ')}`),
        ]),
  ];
}

const row = (own: BenchmarkPosition, model: string) => ({
  position: own.position,
  model: own.model ?? model,
  turns: own.turns,
  'cut short': own.turnsCutShort,
  time: duration(own.modelSeconds),
  'tokens in': tokens(own.inputTokens),
  'tokens out': tokens(own.outputTokens),
  cost: dollars(own.cost),
  done: own.tasksDone,
  'sent back': own.tasksSentBack,
  blocked: own.tasksBlocked,
  'failed calls': `${own.toolCallsFailed}/${own.toolCalls}`,
});

/** What is the user's own of a position, and which of its tools failed. */
function remarks(own: BenchmarkPosition): string[] {
  const changes = [
    ...(own.template === 'changed' ? ['template'] : []),
    ...(own.changes ?? []),
  ];
  return [
    ...(changes.length === 0
      ? []
      : [`  ${own.position}: not as shipped: ${changes.join(', ')}`]),
    ...(own.failedTools.length === 0
      ? []
      : [
          `  ${own.position}: calls that failed: ${own.failedTools.map(t => `${t.tool} ${t.failed}/${t.total}`).join(', ')}`,
        ]),
  ];
}

/** Against the rounds of its base run that had the same team. */
function againstBase({ swap }: Benchmark, { base }: BenchmarkTest): string[] {
  if (swap === undefined) return [];
  if (base === undefined) {
    return [`No round of ${swap.against} here had the same team.`, ''];
  }
  return [
    chalk.bold(`${swap.against}, with the same team`),
    `  completed ${base.completed}/${base.rounds}, checks ${base.checksPassed}/${base.checksTotal}, time ${base.seconds === undefined ? 'on other hardware' : duration(base.seconds)}, cost ${dollars(base.cost)}`,
    '',
  ];
}

/** How much the rounds differ; nothing for a single one. */
function byRound({ perRound }: BenchmarkTest): string[] {
  // A daemon of before 0.6.0 doesn't tell
  if ((perRound ?? []).length < 2) return [];
  return [
    chalk.bold('By round'),
    ...table(
      perRound.map((own, i) => ({
        round: i + 1,
        completed: own.completed ? 'yes' : 'no',
        checks: `${own.checksPassed}/${own.checksTotal}`,
        time: duration(own.seconds),
        cost: dollars(own.cost),
        'failed calls': `${own.toolCallsFailed}/${own.toolCalls}`,
      }))
    ),
    '',
  ];
}

/** Everything of one test in one result. */
function detail(result: Benchmark, test: BenchmarkTest): string[] {
  const { name, what } = BENCHMARK_TEST_INFO[test.test];
  const speed = test.tokensPerSecond;
  return [
    ...about(result),
    `${chalk.bold(name)}  ${chalk.gray(what)}`,
    ...(test.era === 'current' ? [] : [`${ERAS[test.era]}.`]),
    '',
    ...table([
      {
        ...measures(test),
        'tokens/s': speed === undefined ? '–' : speed.toFixed(0),
        'failed calls': `${test.toolCallsFailed}/${test.toolCalls}`,
        'sent back': test.sentBack ?? '–',
      },
    ]),
    '',
    ...byRound(test),
    ...againstBase(result, test),
    ...(test.failedChecks.length === 0
      ? []
      : [
          chalk.bold("Checks that didn't pass"),
          ...failed(test).map(check => `  ${check}`),
          '',
        ]),
    ...(test.positions.length === 0
      ? []
      : [
          chalk.bold('By position'),
          ...table(test.positions.map(own => row(own, result.model))),
          ...test.positions.flatMap(remarks),
          '',
        ]),
    ...(test.texts.length === 0
      ? []
      : [
          chalk.bold('What it wrote'),
          ...test.texts.flatMap(text => [
            ...text.split('\n').map(line => `  ${line}`),
            '',
          ]),
        ]),
    `Time, tokens and cost are of one round, the rest of ${test.rounds === 1 ? 'that round' : `all ${times(test.rounds, 'round')}`}.`,
  ];
}

async function show(
  context: CommandContext,
  id: string,
  test: string | undefined
): Promise<Outcome> {
  const { results } = await read(context.client);
  if (isTest(id)) {
    if (test !== undefined) {
      throw new UsageError(
        'Give the result first: ai-office benchmark show <id> <test>'
      );
    }
    const having = results.flatMap(result => {
      const tests = result.tests.filter(t => t.test === id);
      return tests.length === 0 ? [] : [{ ...result, tests }];
    });
    return {
      data: { test: id, ...BENCHMARK_TEST_INFO[id], results: having },
      text: comparison(id, having),
    };
  }
  const result = results.find(r => r.id === id);
  if (result === undefined) {
    throw new NotFoundError(
      'Benchmark result or test',
      `${id}. ai-office benchmark list has the results. The tests are ${BENCHMARK_TESTS.join(', ')}`
    );
  }
  if (test === undefined) return { data: result, text: overview(result) };
  const own = result.tests.find(t => t.test === test);
  if (own === undefined) {
    throw new NotFoundError(
      `Test in ${id}`,
      `${test}. It has ${result.tests.map(t => t.test).join(', ')}`
    );
  }
  return { data: { ...result, tests: [own] }, text: detail(result, own) };
}

/** The tests read and run on this machine, whichever daemon you talk to. */
function onlyHere(context: CommandContext, what: string): void {
  const { context: daemon } = context.options;
  if (daemon === undefined || daemon === 'local') return;
  throw new UsageError(
    `${what} works on this machine only, without --context. The model's context window is --context-tokens`
  );
}

async function runTests(
  context: CommandContext,
  options: RunOptions
): Promise<Outcome> {
  if (options.background === true) return runInBackground(context, options);
  onlyHere(context, 'A run without --background');
  // Only here: it brings the daemon's sandbox, which no other command needs
  const { runBenchmark } = await import('../benchmark/run');
  const done = await runBenchmark(options, {
    home: context.home,
    say: line => context.notice(line),
    confirm: question => context.confirm(question),
  });
  if (done === undefined) return { data: null, text: 'Nothing was run.' };
  if ('preview' in done) return { data: done.preview };
  const { result, file, report, text } = done;
  return { data: { result, file, report }, text };
}

/** Those the daemon takes: it has the backends, and their keys. */
const FOR_DAEMON = [
  'base',
  'backend',
  'model',
  'swap',
  'against',
  'tests',
  'rounds',
  'maxCost',
  'hardware',
  'contextTokens',
  'by',
  'note',
  'resume',
  'background',
  'dryRun',
];

/** What the daemon is asked for. */
function requestOf(options: RunOptions) {
  const extra = RUN_OPTIONS.filter(option => {
    const name = option.attributeName();
    return (
      !FOR_DAEMON.includes(name) &&
      options[name as keyof RunOptions] !== undefined
    );
  });
  if (extra.length > 0) {
    throw new UsageError(
      `The daemon can't do that with ${extra.map(({ long }) => long).join(', ')}`
    );
  }
  const { base, backend, model, swap, against, ...rest } = options;
  if ((base === true || swap !== undefined) && backend === undefined) {
    throw new UsageError(
      'Say with --backend which backend of the office has the model'
    );
  }
  if (base === true && model === undefined) {
    throw new UsageError('Give the model with --model');
  }
  if ((swap === undefined) !== (against === undefined)) {
    throw new UsageError('--swap and --against go together');
  }
  const { tests, rounds, maxCost, hardware, contextTokens, by, note, resume } =
    rest;
  return {
    ...(base === true ? { base: { backend: backend!, model: model! } } : {}),
    ...(swap === undefined
      ? {}
      : { swap: { ...swap, backend: backend!, against: against! } }),
    ...{ tests, rounds, maxCost, hardware, contextTokens, by, note, resume },
  };
}

async function runInBackground(
  context: CommandContext,
  options: RunOptions
): Promise<Outcome> {
  const request = requestOf(options);
  const { client } = context;
  const preview = await client.postBenchmarkRunsPreview(request);
  const { what, done, uses, time, cost, notes } = preview;
  const lines = [what, done, uses, time, cost, ...notes].filter(
    line => line !== undefined
  );
  if (options.dryRun === true) return { data: preview, text: lines };
  lines.forEach(line => context.notice(line));
  if (
    preview.maxCost !== undefined &&
    !(await context.confirm(
      `spend about $${preview.maxCost} at most on this benchmark`
    ))
  ) {
    return { data: null, text: 'Nothing was run.' };
  }
  const started = await client.postBenchmarkRuns(request);
  return {
    data: started,
    text: 'It is starting. Follow it with: ai-office benchmark status',
  };
}

type Runs = Awaited<ReturnType<ApiClient['getBenchmarkRuns']>>;

const STATES: Record<Runs['items'][number]['state'], string> = {
  running: 'running',
  done: 'done',
  stopped: 'stopped',
  ended: 'ended early',
};

/** The runs of the office's machine, or the last of what one said. */
async function status(
  context: CommandContext,
  id: string | undefined
): Promise<Outcome> {
  const {
    items,
    starting,
    failed: why,
  } = await context.client.getBenchmarkRuns();
  if (id !== undefined) {
    const run = items.find(own => own.id === id);
    if (run === undefined) throw new NotFoundError('Benchmark run', id);
    return {
      data: run,
      text: [
        `${chalk.cyan(run.id)}  ${STATES[run.state]}, ${run.done} of ${run.projects} projects`,
        ...run.lines,
        ...(run.problem === undefined ? [] : [chalk.yellow(run.problem)]),
        ...(run.state === 'stopped' || run.state === 'ended'
          ? [`Go on with it: ai-office benchmark run --resume ${run.id}`]
          : []),
      ],
    };
  }
  return {
    data: { items, starting, failed: why },
    text: [
      ...(starting ? ['A run is starting.'] : []),
      ...(why === undefined
        ? []
        : [chalk.red(`The last one did not start: ${why}`)]),
      ...(items.length === 0
        ? ['No runs of the benchmark.']
        : table(
            items.map(run => ({
              id: run.id,
              state: STATES[run.state],
              projects: `${run.done}/${run.projects}`,
              cost: dollars(run.cost),
              'at work on':
                run.now === undefined
                  ? '–'
                  : `${run.now.test}, round ${run.now.round}`,
            }))
          )),
    ],
  };
}

async function stop(
  context: CommandContext,
  id: string | undefined
): Promise<Outcome> {
  const { client } = context;
  let chosen = id;
  if (chosen === undefined) {
    const { items, starting } = await client.getBenchmarkRuns();
    const running = items.filter(({ state }) => state === 'running');
    if (running.length > 1) {
      throw new UsageError(
        `Say which: ${running.map(own => own.id).join(', ')}`
      );
    }
    if (running.length === 0 && !starting) {
      return { data: null, text: 'No benchmark is running.' };
    }
    chosen = running[0]?.id;
  }
  await client.postBenchmarkRunsStop(
    chosen === undefined ? {} : { id: chosen }
  );
  return {
    data: { id: chosen ?? null, stopping: true },
    text:
      chosen === undefined
        ? 'It is stopping.'
        : `It is stopping. What it has done is kept. Go on with it: ai-office benchmark run --resume ${chosen}`,
  };
}

async function share(
  context: CommandContext,
  ids: string[],
  { pullRequest }: { pullRequest?: true }
): Promise<Outcome> {
  onlyHere(context, 'Sharing');
  const { shareBenchmarks, unshared } = await import('../benchmark/share');
  if (ids.length === 0) {
    const results = unshared(context.home);
    return {
      data: results.map(({ id, model, startedAt }) => ({
        id,
        model,
        startedAt,
      })),
      text:
        results.length === 0
          ? 'You have no results that are not shared yet. ai-office benchmark run makes one.'
          : [
              'Results of yours that nobody else sees:',
              ...table(
                results.map(({ id, model, startedAt }) => ({
                  id,
                  model,
                  date: day(startedAt),
                }))
              ),
              '',
              'See what sharing one tells: ai-office benchmark share <id>',
            ],
    };
  }
  if (pullRequest !== true) {
    const { text, shares, title } = await shareBenchmarks(ids, context.home);
    return { data: { title, shares }, text };
  }
  const { text, shares, title } = await shareBenchmarks(
    ids,
    context.home,
    null
  );
  const missing = shares.find(own => own.missingBase !== undefined);
  if (missing !== undefined) {
    throw new UsageError(
      `The base run of ${missing.id} is not shared yet: give ${missing.missingBase} too`
    );
  }
  const { account, openPullRequest } =
    await import('../benchmark/pull-request');
  const user = await account();
  // All of it, but for the ways to send it
  text
    .slice(
      0,
      text.findIndex(line => line.startsWith('Nothing was sent'))
    )
    .forEach(line => context.notice(line));
  if (
    !(await context.confirm(
      `make this public on GitHub, in a pull request by ${user}`
    ))
  ) {
    return { data: { cancelled: true }, text: 'Nothing was sent.' };
  }
  const url = await openPullRequest(shares, { user, title });
  return { data: { url }, text: `Thank you! It is in ${url}` };
}

/** Whether the office shows what others shared, and a switch for it. */
async function sharedResults(
  context: CommandContext,
  to: string | undefined
): Promise<Outcome> {
  if (to !== undefined && to !== 'on' && to !== 'off') {
    throw new UsageError(`Unknown: ${to}. Choose on or off`);
  }
  if (to !== undefined) {
    await context.client.patchSettings({ benchmarks: { shared: to === 'on' } });
  }
  const { shared } = await read(context.client);
  return {
    data: shared ?? null,
    text: aboutShared(shared),
  };
}

export function registerBenchmarkCommands(program: Command, run: Runner) {
  const benchmark = program
    .command('benchmark')
    .description('Test your office or a model, and see how others did');

  benchmark
    .command('list')
    .description('List the results, the published ones and your own')
    .action(run.action(list));

  benchmark
    .command('show')
    .description('Show a result, or how the results compare in one test')
    .argument('<id>', 'The id of a result, or the name of a test')
    .argument('[test]', 'Of a result: everything about this test')
    .action(run.action(show));

  benchmark
    .command('shared')
    .description(
      'Whether the office fetches the results that others shared from the website of AI.Office'
    )
    .argument('[on|off]', 'Switch it on or off')
    .action(run.action(sharedResults));

  const tests = benchmark
    .command('run')
    .description(
      'Let your office do the tests, or with --base any model, each in a temporary office, and save the result'
    );
  RUN_OPTIONS.forEach(option => tests.addOption(option));
  tests.action(run.action(runTests));

  benchmark
    .command('status')
    .description(
      "The runs of the tests on the office's machine: which is running, and how far it is"
    )
    .argument('[id]', 'The id of a run: the last of what it said')
    .action(run.action(status));

  benchmark
    .command('stop')
    .description('Stop a run; what it has done is kept, and it can go on')
    .argument('[id]', 'The id of a run; the one that is running, if left out')
    .action(run.action(stop));

  benchmark
    .command('share')
    .description(
      'Show what sharing results of yours tells, and how to; without an id, which you have'
    )
    .argument('[id...]', 'The ids of results of yours')
    .option(
      '--pull-request',
      "Share them, once you agree, with GitHub's command gh and the account it is signed in with"
    )
    .action(run.action(share));
}
