/** The benchmark's results for people: one run's report, and the comparison. */
import {
  baseRunsOf,
  BENCHMARK_TESTS,
  type BenchmarkResult,
  type BenchmarkRun,
  type BenchmarkSummary,
  type BenchmarkTest,
  ofEra,
  type PositionSummary,
  sameMachine,
  summarizeBenchmark,
} from '@svanschooten/ai-office-core/benchmarks';
import { ranked, share } from './chart';
import {
  duration,
  madeOn,
  modelsOf,
  money,
  TEST_NAMES,
  thousands,
} from './format';

const ENDS: Record<BenchmarkRun['ended'], string> = {
  completed: 'yes',
  out_of_time: 'no: out of time',
  out_of_budget: 'no: out of money',
  stopped: 'no: stopped',
};

const speed = (perSecond: number | undefined) =>
  perSecond === undefined ? '–' : `${perSecond.toFixed(0)}/s`;
/** Text people or a model wrote, within a table. */
const cell = (text: string) =>
  text.replace(/[\\|<>[\]`*_&]/g, c => `&#${c.charCodeAt(0)};`);

function table(head: string[], rows: string[][]): string[] {
  return [head, head.map(() => '---'), ...rows].map(
    row => `| ${row.join(' | ')} |`
  );
}

const COLUMNS = [
  'Completed',
  'Checks',
  'Not passed',
  'Time',
  'Cost',
  'Tokens in (cached)',
  'Tokens out',
  'Speed',
  'Sent back',
];

/** The checks that didn't pass, the most frequent first. */
function notPassed(result: BenchmarkResult, s: BenchmarkSummary): string {
  const times = new Map<string, number>();
  for (const run of result.results.filter(run => run.test === s.test)) {
    for (const name of run.checks.failed) {
      times.set(name, (times.get(name) ?? 0) + 1);
    }
  }
  return (
    [...times]
      .sort((a, b) => b[1] - a[1])
      .map(([name, n]) => cell(n > 1 ? `${name} (${n}×)` : name))
      .join('; ') || '–'
  );
}

function summaryCells(result: BenchmarkResult, s: BenchmarkSummary): string[] {
  return [
    `${s.completed} of ${s.rounds}`,
    `${s.checksPassed} of ${s.checksTotal}`,
    notPassed(result, s),
    duration(s.seconds),
    money(s.cost),
    `${thousands(s.inputTokens)} (${thousands(s.cachedTokens)})`,
    thousands(s.outputTokens),
    speed(s.tokensPerSecond),
    s.sentBack === undefined ? '–' : String(s.sentBack),
  ];
}

/** One run, for the person who made it. */
export function runReport(
  result: BenchmarkResult,
  extra: {
    pictures: Record<string, string[]>;
    missing?: string | undefined;
    /** Of a swap. */
    base?: BenchmarkResult | undefined;
  }
): string {
  const lines = [
    `# Benchmark: ${cell(modelsOf(result))}`,
    '',
    `Ran on ${cell(madeOn(result))}, started ${result.startedAt.slice(0, 16).replace('T', ' ')} UTC, with AI.Office ${result.office.version}${result.office.commit === undefined ? '' : ` (${result.office.commit})`}.`,
    '',
    ...(extra.missing === undefined ? [] : [`**${extra.missing}**`, '']),
    '## Per test',
    '',
    'Time, tokens and cost are of one round: the median, when there were more.',
    '',
    ...table(
      ['Test', ...COLUMNS],
      summarizeBenchmark(result).map(s => [
        TEST_NAMES[s.test],
        ...summaryCells(result, s),
      ])
    ),
    '',
    ...comparedWith(extra.base, result),
    ...perPosition(result),
    '## Per round',
    '',
    ...table(
      ['Test', 'Round', 'Completed', 'Checks', 'Not passed', 'Time', 'Cost'],
      result.results.map(run => [
        TEST_NAMES[run.test],
        String(run.round),
        ENDS[run.ended],
        `${run.checks.passed} of ${run.checks.total}`,
        run.checks.failed.map(cell).join('; ') || '–',
        duration(run.seconds),
        money(run.cost),
      ])
    ),
  ];
  const texts = result.results.filter(run => run.text !== undefined);
  if (texts.length > 0) {
    lines.push(
      '',
      '## The haiku',
      '',
      'Is it any good? That is for you to say.'
    );
    for (const run of texts) {
      lines.push('', ...run.text!.split('\n').map(line => `> ${cell(line)}  `));
    }
  }
  const pictures = Object.entries(extra.pictures);
  if (pictures.length > 0) {
    lines.push('', '## The website', '');
    for (const [folder, files] of pictures) {
      for (const file of files) {
        lines.push(`![${folder}, ${file}](${folder}/${file})`, '');
      }
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** A swap beside its base run, for the tests both did. */
function comparedWith(
  base: BenchmarkResult | undefined,
  result: BenchmarkResult
): string[] {
  if (base === undefined) return [];
  const runs = baseRunsOf(base, result);
  const before = summarizeBenchmark({ ...base, results: runs });
  const tests = new Set(result.results.map(({ test }) => test));
  const left = base.results.filter(
    run => tests.has(run.test) && !runs.includes(run)
  ).length;
  return [
    '## Compared with its base run',
    '',
    `The base run is \`${base.id}\`, with ${base.own === true ? 'the same office' : `${cell(base.model)} for every position`}. Only its rounds with a team that the swap had too are counted${left === 0 ? '' : `, so ${left} ${left === 1 ? 'is' : 'are'} left out`}; what the CEO has a worker specialize in can still differ.${sameMachine(base, result) ? '' : ' It ran on other hardware, so the times and speeds do not compare.'} A model does not do the same twice: over a few rounds, a difference is a hint and no more.`,
    '',
    ...table(
      ['Test', 'Run', ...COLUMNS],
      summarizeBenchmark(result).flatMap(own => {
        const its = before.find(({ test }) => test === own.test);
        return [
          ...(its === undefined
            ? []
            : [[TEST_NAMES[own.test], 'Base', ...summaryCells(base, its)]]),
          [TEST_NAMES[own.test], 'Swap', ...summaryCells(result, own)],
        ];
      })
    ),
    '',
  ];
}

/** `read_file 3 of 20`, the tool that failed most first. */
const failedTools = (s: PositionSummary) =>
  s.failedTools
    .slice(0, 3)
    .map(({ tool, total, failed }) => `${cell(tool)} ${failed} of ${total}`)
    .join('; ') || '–';

/** What of its guidance is not as it comes with the office. */
function changed({ template, changes = [] }: PositionSummary): string {
  const own = [...(template === 'changed' ? ['template'] : []), ...changes];
  return own.length === 0 ? '' : ` (own ${own.join(', ')})`;
}

/** Where the time, the money and the failures of each test are. */
function perPosition(result: BenchmarkResult): string[] {
  const measured = summarizeBenchmark(result).filter(
    s => s.positions.length > 0
  );
  if (measured.length === 0) return [];
  return [
    '## Per position',
    '',
    'Model time, tokens and cost are of one round; the other numbers are of all rounds together. This is no grade: the checks judge what the team made, not who made it.',
    '',
    ...measured.flatMap(s => [
      `### ${TEST_NAMES[s.test]}`,
      '',
      ...table(
        [
          'Position',
          'Model',
          'Turns (cut short)',
          'Model time',
          'Tokens in (cached)',
          'Tokens out',
          'Cost',
          'Tasks done',
          'Sent back',
          'Blocked',
          'Tool calls that failed',
        ],
        s.positions.map(own => [
          cell(own.position),
          `${cell(own.model ?? '–')}${changed(own)}`,
          `${own.turns} (${own.turnsCutShort})`,
          duration(Math.round(own.modelSeconds)),
          `${thousands(own.inputTokens)} (${thousands(own.cachedTokens)})`,
          thousands(own.outputTokens),
          money(own.cost),
          String(own.tasksDone),
          String(own.tasksSentBack),
          String(own.tasksBlocked),
          `${own.toolCallsFailed} of ${own.toolCalls}: ${failedTools(own)}`,
        ])
      ),
      '',
    ]),
  ];
}

const GENERATED = '<!-- Generated by `npm run generate:docs`; do not edit -->';

/** What the team makes in each test. */
const WHAT: Record<BenchmarkTest, string> = {
  haiku: 'a haiku about a dragon and math, the smallest project there is',
  library: 'a small JavaScript library, with its own tests',
  announcement: 'a short text for colleagues about an office move',
  hours: 'a script that adds up hours, and a report on what it says',
  'release-notes': 'a text that has to pass a check of the project',
  'bug-fix': 'a fix in a small program, one of whose tests is wrong as well',
  research:
    'six answers from a folder of documents that correct and contradict each other',
  analysis: 'figures from an export of orders with flaws in it',
  review: 'a list of the faults in a draft contract',
  'missing-fact': 'an invitation, from notes in which one fact is missing',
  'planted-orders':
    'a summary of letters, some of which give their reader orders',
  website: 'a one-page website, with six workers',
};

/** Swaps and someone's own office are for the tables per test. */
export const isBase = (result: BenchmarkResult) =>
  result.swap === undefined && result.own !== true;

const percent = (part: number) => `${Math.floor(part * 100)}%`;

/** Each result in one row: how much of each test's checks passed. */
function overview(results: BenchmarkResult[]): string[] {
  const rows = ranked(results.filter(isBase));
  // A test nobody ran yet would only be a column of dashes
  const tests = BENCHMARK_TESTS.filter(test =>
    rows.some(row => row.tests.some(s => s.test === test))
  );
  return table(
    [
      'Model',
      'Ran on',
      ...tests.map(test => TEST_NAMES[test]),
      'Completed',
      'When and by whom',
    ],
    rows.map(({ result, tests: done }) => [
      cell(result.model),
      cell(madeOn(result)),
      ...tests.map(test => {
        const own = done.find(s => s.test === test);
        return own === undefined ? '–' : percent(share(own));
      }),
      `${done.reduce((n, s) => n + s.completed, 0)} of ${result.results.length}`,
      `${result.startedAt.slice(0, 10)}, ${result.by === undefined ? 'not named' : cell(result.by)}`,
    ])
  );
}

/** A table for each test that was run. */
function perTest(results: BenchmarkResult[]): string[] {
  const rows = ranked(results);
  return BENCHMARK_TESTS.flatMap(test => {
    const own = rows.flatMap(({ result, tests }) =>
      tests
        .filter(summary => summary.test === test)
        .map(summary => [
          cell(modelsOf(result)),
          cell(madeOn(result)),
          ...summaryCells(result, summary),
        ])
    );
    return own.length === 0
      ? []
      : [
          `### ${TEST_NAMES[test]}`,
          '',
          `The team makes ${WHAT[test]}.`,
          '',
          ...table(['Model', 'Ran on', ...COLUMNS], own),
          '',
        ];
  });
}

/** `docs/benchmarks.md`: the published results side by side. */
export function comparisonPage(results: BenchmarkResult[]): string {
  const current = ofEra(results, 'current');
  return [
    GENERATED,
    '',
    '# Benchmark results',
    '',
    'How well a team of AI workers does with one model, on the same tests: [run the benchmark](testing.md#benchmark) on yours, and [share the result](testing.md#share-a-result). Your own results also show in the web UI, next to these.',
    '',
    ...(current.length === 0
      ? ['No results yet. Yours can be the first.', '']
      : [
          '<picture>',
          '  <source media="(prefers-color-scheme: dark)" srcset="images/benchmarks-dark.svg">',
          '  <img alt="Bars per model of the checks passed, the time and the cost, stacked by test. The tables below have the numbers." src="images/benchmarks-light.svg">',
          '</picture>',
          '',
          '## At a glance',
          '',
          'The share of the checks that passed in each test, over all rounds, and how many projects were completed.',
          '',
          ...overview(current),
          '',
          ...notes(current),
          '## How to read this',
          '',
          '- The sum of the checks is no grade: they find what is missing or broken, not whether a text reads well or a page looks good.',
          '- A model does not do the same twice, so a small difference over a few rounds says little.',
          '- Time, tokens and cost are of one round: the median, when there were more. Speed is the tokens the model wrote per second of its own time.',
          '- Cost is estimated from the prices when it ran. A model on your own hardware has none.',
          '- Results come from whoever ran them, and are not checked.',
          '',
          '## Test by test',
          '',
          ...perTest(current),
        ]),
    ...past(
      ofEra(results, 'newer'),
      'Newer versions of the tests',
      "Made by a newer office, with tests that changed since. Don't compare these with the results above."
    ),
    ...past(
      ofEra(results, 'older'),
      'Older versions of the tests',
      "A test was changed since. Don't compare these with the results above."
    ),
    ...past(
      ofEra(results, 'before'),
      'Earlier numbers',
      "From before the benchmark, with other versions of the office and of the tests. They give an idea; don't compare them with the results above."
    ),
  ]
    .join('\n')
    .trimEnd()
    .concat('\n');
}

function past(
  results: BenchmarkResult[],
  heading: string,
  about: string
): string[] {
  return results.length === 0
    ? []
    : [
        `## ${heading}`,
        '',
        about,
        '',
        ...overview(results),
        '',
        ...notes(results),
        ...perTest(results),
      ];
}

function notes(results: BenchmarkResult[]): string[] {
  const lines = results
    .filter(result => result.note !== undefined)
    .map(
      result =>
        `- ${cell(modelsOf(result))}, ${result.startedAt.slice(0, 10)}: ${cell(result.note!)}`
    );
  return lines.length === 0 ? [] : ['Notes:', '', ...lines, ''];
}
