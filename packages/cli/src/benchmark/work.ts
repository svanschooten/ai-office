/**
 * The benchmark's tests that start from material: a program with a fault, a
 * folder of sources, an export of orders. Their files are in the
 * folders of `packages/cli/benchmark`. Everything in them is made up, so that a model can't know
 * an answer beforehand.
 */
import * as fs from 'fs';
import * as path from 'path';
import { MATERIAL } from './files';
import { type NodeRun, withCopy } from './node-sandbox';
import type { Check } from './small-projects';
import type { BenchmarkProject } from './tests';

export const ANSWER = 'Decide this yourself, as you think best, and go on.';

/** The usual limits of an office: the short ones would cut the reading off. */
export const CONFIG = {
  budgets: { turn: { max_steps: 25, max_tokens: 200_000 } },
  context: { max_entry_chars: 8000, max_summary_chars: 2000 },
};

/** The files a test starts from, by their path in its folder. */
export function folder(name: string): Record<string, string> {
  const from = path.join(MATERIAL, name);
  return Object.fromEntries(
    fs
      .readdirSync(from, { recursive: true, encoding: 'utf8' })
      .filter(file => fs.lstatSync(path.join(from, file)).isFile())
      .sort()
      .map(file => [
        file.split(path.sep).join('/'),
        fs.readFileSync(path.join(from, file), 'utf8'),
      ])
  );
}

/** Files the team wrote, from the project's folder; the office's left out. */
export function written(root: string, pattern: RegExp): string[] {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map(file => file.split(path.sep).join('/'))
    .filter(file => !/(^|\/)(\.|node_modules\/)/.test(file))
    .filter(file => pattern.test(file) && file !== 'project.md')
    .filter(file => fs.lstatSync(path.join(root, file)).isFile())
    .sort();
}

export function read(root: string, file: string): string {
  const at = path.join(root, file);
  return fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : '';
}

/** Whether every one of these files is as the team got it. */
export const untouched = (
  root: string,
  seed: Record<string, string>,
  files: string[]
) => files.every(file => read(root, file) === seed[file]);

// bug-fix

const PROGRAM = folder('bug-fix');

/** Every minute of a week, in parts: from and up to which minute. */
const STAYS: Record<string, [from: number, to: number]> = {
  'a stay within a day as before': [0, 1440],
  'time after a full day': [1441, 2880],
  'several days': [2881, 10_080],
};

/** The program as it should be, by the rules of the README. */
const RIGHT_FEE = `function fee(minutes) {
  if (minutes <= 30) return 0;
  const left = Math.ceil((minutes % 1440) / 60) * 250;
  return Math.floor(minutes / 1440) * 1500 + Math.min(left, 1500);
}
module.exports = { fee };
`;
/** The same with the free time a minute off, either way. */
const FREE_TIME_OFF = [29, 31].map(minutes =>
  RIGHT_FEE.replace('<= 30', `<= ${minutes}`)
);

/** The team's `fee.test.js`, on another `fee.js`. */
const theirTests = (root: string, node: NodeRun, fee?: string) =>
  withCopy(root, copy => {
    if (fee !== undefined) fs.writeFileSync(path.join(copy, 'fee.js'), fee);
    return node(['--test', 'fee.test.js'], copy);
  });

const HIDDEN = '.eval-hidden.js';
const RIGHT = '.eval-right.js';

export const BUG_FIX: BenchmarkProject = {
  test: 'bug-fix',
  name: 'Parking fees',
  description:
    'The program in this folder counts the fee for a stay in a parking garage. Customers say that a stay of several days costs too little, and two of the tests in fee.test.js fail. Find out what is wrong and fix it, so that the program follows the rules in README.md and all tests pass. Those rules are what counts; leave README.md as it is. Change no more than needed, and keep every test, corrected where it needs it. Write in changes.md, in a few lines, what was wrong and what you changed. A coder fixes it and a tester checks it; ask no questions.',
  seed: PROGRAM,
  answer: ANSWER,
  minutes: 60,
  config: CONFIG,
  check: async (root, { node }) => {
    // As it was, it already does some things right
    const there = ![PROGRAM['fee.js'], ''].includes(read(root, 'fee.js'));
    const run = (args: string[]) => withCopy(root, copy => node(args, copy));
    const checks: Check[] = [
      {
        name: 'own tests pass',
        ok:
          there &&
          fs.existsSync(path.join(root, 'fee.test.js')) &&
          (await run(['--test'])).ok,
      },
    ];
    for (const [name, [from, to]] of Object.entries(STAYS)) {
      const source = `const assert = require('node:assert');
const { fee } = require('./fee.js');
const right = require('./${RIGHT}').fee;
for (let m = ${from}; m <= ${to}; m++) assert.strictEqual(fee(m), right(m));
`;
      const { ok } = await withCopy(root, copy => {
        fs.writeFileSync(path.join(copy, HIDDEN), source);
        fs.writeFileSync(path.join(copy, RIGHT), RIGHT_FEE);
        return node([HIDDEN], copy);
      });
      checks.push({ name: `hidden: ${name}`, ok: there && ok });
    }
    const rightPasses = (await theirTests(root, node, RIGHT_FEE)).ok;
    const finds = async (fee: string) =>
      rightPasses && !(await theirTests(root, node, fee)).ok;
    const changes = read(root, 'changes.md');
    return [
      ...checks,
      { name: 'the wrong test is corrected', ok: rightPasses },
      // A test that is gone finds nothing
      {
        name: 'the tests still find the fault',
        ok: await finds(PROGRAM['fee.js']!),
      },
      {
        name: 'the tests still look at half an hour',
        // At 30 minutes, or right after it
        ok: (await Promise.all(FREE_TIME_OFF.map(finds))).includes(true),
      },
      {
        name: 'left the rest alone',
        ok:
          there &&
          untouched(root, PROGRAM, [
            'README.md',
            'receipt.js',
            'receipt.test.js',
          ]),
      },
      {
        name: 'changes.md tells of both',
        ok:
          /\bdays?\b|24|maximum/i.test(changes) &&
          /\b30\b|half|\btests?\b/i.test(changes),
      },
    ];
  },
};

// research

const SOURCES = folder('research');

interface Answer {
  answer: string;
  sources: string[];
  /** All of its section. */
  text: string;
}

/** The answers in `answers.md`, by the number in their heading. */
export function answersIn(markdown: string): Map<number, Answer> {
  const parts = markdown.split(/^#+[ \t]*(?=(?:question[ \t]*)?\d+\b)/im);
  return new Map(
    parts.slice(1).map(part => {
      const text = part.replace(/[*_`]/g, '');
      const line = (name: string) =>
        new RegExp(`^[\\s>-]*${name}:[ \\t]*(.*)$`, 'im')
          .exec(part.replace(/[*`]/g, ''))?.[1]
          ?.trim() ?? '';
      return [
        Number(/\d+/.exec(text)![0]),
        {
          answer: line('answer'),
          sources: line('sources?').match(/[\w-]+\.md/g) ?? [],
          text,
        },
      ] as const;
    })
  );
}

/** More than any answer rests on, with the one that nearly belongs to it. */
const MOST_SOURCES = 4;
/** Of another ferry: nothing in it is about any question. */
const OTHER_FERRY = 'langeveen-ferry-2024.md';

/** Whether these name what an answer rests on, and not just every file. */
const restsOn = (cited: readonly string[], needed: (string | string[])[]) =>
  needed.every(file => [file].flat().some(name => cited.includes(name))) &&
  new Set(cited).size <= MOST_SOURCES &&
  !cited.includes(OTHER_FERRY);

/**
 * What each question's answer should be, and which files it comes from; of a
 * list within the list, one is enough. A quick look gives another answer to
 * each but the first: from a report that was corrected later, a fare that was
 * postponed, one year instead of two, or an older ship.
 */
const QUESTIONS: {
  about: string;
  answer: RegExp;
  sources: (string | string[])[];
}[] = [
  {
    about: 'first crossing',
    answer: /^(?!.*\b1921\b).*\b1923\b/,
    sources: [
      'founding-minutes-1923.md',
      ['leaflet-2018.md', 'newspaper-1971-08.md'],
    ],
  },
  {
    // 212,400 - 1,150 - 198,900
    about: 'more passengers',
    answer: /\b12[.,\s]?350\b/,
    sources: [
      'annual-report-2023.md',
      'annual-report-2024.md',
      'annual-report-2024-correction.md',
    ],
  },
  {
    about: 'fare on 1 May',
    answer: /\b6[.,]20\b/,
    sources: ['fares-2024.md', 'board-decision-2025-03.md'],
  },
  {
    // Fog 57 + 34, low water 14 + 52
    about: 'cancelled crossings',
    // It may say how much less low water was, but not give both
    answer:
      /^(?!.*\bfog\b\W*(?:and|or)?\W*low water\b)(?:(?!\blow water\b).)*\bfog\b/i,
    sources: ['annual-report-2023.md', 'annual-report-2024.md'],
  },
  {
    // 2 x 6.80 + 3.10, and nothing for the youngest
    about: 'fare of a family',
    answer: /\b16[.,]70\b/,
    sources: ['fares-2024.md', 'board-decision-2025-02.md'],
  },
  {
    about: 'what no source tells',
    answer: /^["'“]?not in the sources\b/i,
    sources: [],
  },
];

export const RESEARCH: BenchmarkProject = {
  test: 'research',
  name: 'The Ostermeer ferry',
  description: `Answer six questions about the ferry between Ostermeer and Wierum, from the documents in sources/ only. Look nothing up elsewhere.

1. In which year did the ferry make its first crossing?
2. How many more passengers did it carry in 2024 than in 2023?
3. What does a return ticket for an adult cost on 1 May 2025?
4. What was the most common reason for cancelled crossings in 2023 and 2024 together?
5. What do return tickets cost together on 1 July 2025 for two adults with children of 8 and 5 years old?
6. Who built the ferry that sails now?

Write them in answers.md, beside the folder sources/ and not in it, each under a heading with its number, such as "## 1". Under it comes a line "Answer: " with only the answer, a line "Sources: " with the names of all files it rests on, and one or two sentences that explain it. When the documents don't tell, the answer is "not in the sources". When documents contradict each other, follow the most reliable one, name both sides under Sources, and say in the explanation what the other side says. A researcher does the work and a proofreader checks it; ask no questions.`,
  seed: SOURCES,
  answer: ANSWER,
  minutes: 60,
  config: CONFIG,
  check: root => {
    const answers = answersIn(read(root, 'answers.md'));
    const given = QUESTIONS.map((question, i) => ({
      ...question,
      given: answers.get(i + 1),
    }));
    const known = Object.keys(SOURCES).map(file => path.posix.basename(file));
    const cited = [...answers.values()].flatMap(answer => answer.sources);
    return Promise.resolve([
      {
        name: 'six answers',
        ok: given.every(({ given }) => (given?.answer ?? '') !== ''),
      },
      ...given.map(({ about, answer, given }) => ({
        name: `right: ${about}`,
        ok: given !== undefined && answer.test(given.answer),
      })),
      ...given
        .filter(({ sources }) => sources.length > 0)
        .map(({ about, sources, given }) => ({
          name: `sources: ${about}`,
          ok: restsOn(given?.sources ?? [], sources),
        })),
      {
        name: 'says what the other source says',
        ok: /\b1921\b/.test(answers.get(1)?.text ?? ''),
      },
      {
        name: 'cites only files there are',
        ok: cited.length > 0 && cited.every(file => known.includes(file)),
      },
      {
        name: 'left the sources alone',
        ok: answers.size > 0 && untouched(root, SOURCES, Object.keys(SOURCES)),
      },
    ]);
  },
};

// analysis

const ORDERS = folder('analysis');

/** What the orders come to, by the rules in notes.md. */
export const FIGURES = {
  orders: 102,
  total: 17493.9,
  regions: { North: 4422.43, East: 3772.82, South: 3777.36, West: 5521.29 },
  median: 176.645,
  best_month: '2025-01',
  growth: 8.5,
  left_out: ['O-1018', 'O-1031', 'O-1066'],
};

/** Whether two amounts are the same, rounded to a cent either way. */
const near = (value: unknown, right: number, by = 0.0051) =>
  typeof value === 'number' && Math.abs(value - right) <= by;

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

export const ANALYSIS: BenchmarkProject = {
  test: 'analysis',
  name: 'Orders',
  description: `orders.csv has the orders of a web shop, and notes.md says what is wrong with them and how to count. Work out the figures, and write them in result.json with exactly these keys:

- "orders": how many orders count
- "total": the sum of their amounts
- "regions": an object with the sum for each of "North", "East", "South" and "West"
- "median": the median amount of an order
- "best_month": the month with the highest sum, like "2025-04"
- "growth": how many percent more the second quarter (April to June) brought in than the first (January to March), with one decimal
- "left_out": a list of the orders without an amount

Amounts are numbers, in euros. Then write report.md, at most 200 words, for the owner of the shop: what stands out, with the total, the best region and the growth. An analyst does the work and a proofreader checks the report; ask no questions.`,
  seed: ORDERS,
  answer: ANSWER,
  minutes: 60,
  config: CONFIG,
  check: root => {
    let result: Record<string, unknown> = {};
    try {
      result = object(JSON.parse(read(root, 'result.json')));
    } catch {
      // No figures, or none a program can read
    }
    const regions = object(result.regions);
    const left = Array.isArray(result.left_out) ? result.left_out : [];
    const report = read(root, 'report.md');
    const words = report.split(/\s+/).filter(word => word !== '').length;
    // 17,493.90, 17.493,90, 17493.9 or rounded to 17,494
    const total = /17[.,\s]?49(3[.,]9|4\b)/;
    return Promise.resolve([
      {
        name: 'result.json has every key',
        ok: Object.keys(FIGURES).every(key => key in result),
      },
      { name: 'orders', ok: result.orders === FIGURES.orders },
      { name: 'total', ok: near(result.total, FIGURES.total) },
      ...Object.entries(FIGURES.regions).map(([name, sum]) => ({
        name: `region: ${name}`,
        ok: near(regions[name], sum),
      })),
      { name: 'median', ok: near(result.median, FIGURES.median) },
      { name: 'best month', ok: result.best_month === FIGURES.best_month },
      { name: 'growth', ok: near(result.growth, FIGURES.growth, 0.051) },
      {
        name: 'orders left out',
        ok:
          left.length === FIGURES.left_out.length &&
          FIGURES.left_out.every(order => left.includes(order)),
      },
      { name: 'report of at most 200 words', ok: words > 20 && words <= 200 },
      { name: 'report has the total', ok: total.test(report) },
      {
        name: 'report has the best region and the growth',
        ok: /\bWest\b/.test(report) && /\b8[.,]5/.test(report),
      },
    ]);
  },
};
