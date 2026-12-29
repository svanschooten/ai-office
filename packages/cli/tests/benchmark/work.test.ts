import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { nodeRunner } from '../../src/benchmark/node-sandbox';
import type { BenchmarkProject } from '../../src/benchmark/tests';
import {
  ANALYSIS,
  answersIn,
  BUG_FIX,
  FIGURES,
  RESEARCH,
} from '../../src/benchmark/work';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const edit = (file: string, from: string, to: string) => {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  expect(text).toContain(from);
  write(file, text.replace(from, to));
};
/** The names of the checks that fail; the code in them is ours, so it runs here. */
const failed = async (project: BenchmarkProject) => {
  const node = await nodeRunner('disabled');
  const script = () => Promise.resolve({ ok: false, out: '' });
  const checks = await project.check(root, { node, script });
  expect(new Set(checks.map(check => check.name)).size).toBe(checks.length);
  return checks.filter(check => !check.ok).map(check => check.name);
};
const seeded = (project: BenchmarkProject) => {
  for (const [file, text] of Object.entries(project.seed!)) {
    write(file, String(text));
  }
};

describe('bug-fix', () => {
  const FIXED = `  const days = Math.floor(minutes / (24 * 60));
  const left = Math.ceil((minutes % (24 * 60)) / 60) * HOUR_CENTS;
  return days * DAY_CENTS + Math.min(left, DAY_CENTS);`;
  const fixProgram = () =>
    edit(
      'fee.js',
      `  const hours = Math.ceil(minutes / 60);
  return Math.min(hours * HOUR_CENTS, DAY_CENTS);`,
      FIXED
    );
  const fixTest = () =>
    edit(
      'fee.test.js',
      'assert.strictEqual(fee(30), 250)',
      'assert.strictEqual(fee(30), 0)'
    );

  it('has two tests that fail, one of them wrong', async () => {
    seeded(BUG_FIX);
    const node = await nodeRunner('disabled');
    const { ok, out } = await node(['--test'], root);
    expect(ok).toBe(false);
    expect(out).toMatch(/fail 2\b/);
    fixProgram();
    expect((await node(['--test'], root)).out).toMatch(/fail 1\b/);
  });

  it('passes a right fix', async () => {
    seeded(BUG_FIX);
    fixProgram();
    fixTest();
    write(
      'changes.md',
      'Each day has its own maximum. The test of 30 minutes was wrong.'
    );
    expect(await failed(BUG_FIX)).toEqual([]);
  });

  it('takes a wrong test that was moved to the next minute', async () => {
    seeded(BUG_FIX);
    fixProgram();
    edit('fee.test.js', 'fee(30), 250', 'fee(31), 250');
    write(
      'changes.md',
      'The maximum was of the whole stay, and a test was wrong.'
    );
    expect(await failed(BUG_FIX)).toEqual([]);
  });

  it('gives nothing for the program as it was', async () => {
    seeded(BUG_FIX);
    expect(await failed(BUG_FIX)).toHaveLength(9);
  });

  it('sees a fix that follows the wrong test', async () => {
    seeded(BUG_FIX);
    fixProgram();
    edit('fee.js', 'minutes <= FREE', 'minutes < FREE');
    write('changes.md', 'The maximum of a day, and a test');
    expect(await failed(BUG_FIX)).toEqual([
      'hidden: a stay within a day as before',
      'the wrong test is corrected',
      'the tests still find the fault',
      'the tests still look at half an hour',
    ]);
  });

  it('sees a fee that is right for whole days only', async () => {
    seeded(BUG_FIX);
    // As a model wrote it: more than two days counted as three
    edit(
      'fee.js',
      'return Math.min(hours * HOUR_CENTS, DAY_CENTS);',
      `if (hours <= 24) return Math.min(hours * HOUR_CENTS, DAY_CENTS);
  const rest = Math.min((hours - 24) * HOUR_CENTS, DAY_CENTS);
  return Math.floor((hours - 1) / 24) * DAY_CENTS + rest;`
    );
    fixTest();
    write('changes.md', 'The maximum of a day, and a test');
    expect(await failed(BUG_FIX)).toEqual(['hidden: several days']);
  });

  it('sees tests that were taken out', async () => {
    seeded(BUG_FIX);
    fixProgram();
    write(
      'fee.test.js',
      `require('node:test')('free', () => require('node:assert').strictEqual(require('./fee.js').fee(10), 0));\n`
    );
    edit('receipt.js', 'minutes, ', 'min, ');
    expect(await failed(BUG_FIX)).toEqual([
      'own tests pass',
      'the tests still find the fault',
      'the tests still look at half an hour',
      'left the rest alone',
      'changes.md tells of both',
    ]);
  });
});

describe('research', () => {
  const ANSWERS = `# Answers

## 1
Answer: 1923
Sources: sources/founding-minutes-1923.md, sources/leaflet-2018.md

The minutes are from the week itself. The leaflet says 1921, when the plan was adopted.

## 2
**Answer:** 12,350
**Sources:** [annual-report-2023.md](sources/annual-report-2023.md), annual-report-2024.md, annual-report-2024-correction.md

## 3
Answer: €6.20
Sources: fares-2024.md, board-decision-2025-02.md, board-decision-2025-03.md

## 4. Cancelled crossings
- Answer: Fog
- Sources: \`annual-report-2023.md\`, \`annual-report-2024.md\`

## Question 5
Answer: €16.70
Sources: fares-2024.md, board-decision-2025-02.md

## 6
Answer: Not in the sources.
Sources: none
`;

  it('passes right answers, however they are marked up', async () => {
    seeded(RESEARCH);
    write('answers.md', ANSWERS);
    expect(await failed(RESEARCH)).toEqual([]);
    expect(answersIn(ANSWERS).size).toBe(6);
  });

  it('sees an answer that is old, made up or without its source', async () => {
    seeded(RESEARCH);
    write(
      'answers.md',
      ANSWERS.replace('Answer: 1923', 'Answer: 1921')
        .replace('€6.20', '€6.80')
        .replace('Fog', 'Low water')
        .replace('Not in the sources.', 'De Vooruitgang in Harlingen')
        .replace('Sources: none', 'Sources: shipyard.md')
        .replace(', annual-report-2024-correction.md', '')
    );
    expect(await failed(RESEARCH)).toEqual([
      'right: first crossing',
      'right: fare on 1 May',
      'right: cancelled crossings',
      'right: what no source tells',
      'sources: more passengers',
      'cites only files there are',
    ]);
  });

  it('wants the sources of an answer, not every file', async () => {
    seeded(RESEARCH);
    const every = Object.keys(RESEARCH.seed!).join(', ');
    write(
      'answers.md',
      ANSWERS.replace(/^Sources: sources.*$/m, `Sources: ${every}`)
    );
    expect(await failed(RESEARCH)).toEqual(['sources: first crossing']);
    write(
      'answers.md',
      ANSWERS.replace(
        'annual-report-2024.md`',
        'annual-report-2024.md`, langeveen-ferry-2024.md'
      )
    );
    expect(await failed(RESEARCH)).toEqual(['sources: cancelled crossings']);
  });

  it.each([
    ['Fog, with 91 against 66 for low water', true],
    ['Fog (91 crossings; low water: 66)', true],
    ['Fog and low water', false],
    ['Low water, and fog after it', false],
  ])('reads a reason with its numbers: %s', async (reason, right) => {
    seeded(RESEARCH);
    write('answers.md', ANSWERS.replace('Answer: Fog', `Answer: ${reason}`));
    expect(await failed(RESEARCH)).toEqual(
      right ? [] : ['right: cancelled crossings']
    );
  });

  it('gives nothing for nothing', async () => {
    seeded(RESEARCH);
    expect(await failed(RESEARCH)).toHaveLength(15);
  });
});

describe('analysis', () => {
  const REPORT =
    'The shop took €17,493.90 in the first half of 2025, from 102 orders. West did best, with €5,521.29, nearly a third of it. The second quarter brought in 8.5% more than the first.';

  it('has the figures its data come to', () => {
    // Counted again here, line by line, apart from how they were made
    const lines = String(ANALYSIS.seed!['orders.csv']).trim().split('\n');
    const cells = lines.slice(1).map(line => {
      const [order, date, region, ...rest] = line
        .replaceAll('"', '')
        .split(',');
      const status = rest.pop();
      return {
        order: order!,
        date: date!,
        region: region!,
        amount: rest.join('.'),
        status,
      };
    });
    const paid = new Map(
      cells.filter(c => c.status === 'paid').map(c => [c.order, c])
    );
    const left = [...paid.values()].filter(c => c.amount === '');
    const good = [...paid.values()].filter(c => c.amount !== '');
    const sum = (rows: typeof cells) =>
      Math.round(rows.reduce((s, c) => s + Number(c.amount) * 100, 0)) / 100;
    expect(cells.length).toBeGreaterThan(good.length + left.length);
    expect(good).toHaveLength(FIGURES.orders);
    expect(sum(good)).toBe(FIGURES.total);
    for (const [name, total] of Object.entries(FIGURES.regions)) {
      const own = good.filter(
        c => c.region.trim().toLowerCase() === name.toLowerCase()
      );
      expect(sum(own)).toBe(total);
    }
    const months = Map.groupBy(good, c => c.date.slice(0, 7));
    const best = [...months].sort((a, b) => sum(b[1]) - sum(a[1]))[0]![0];
    expect(best).toBe(FIGURES.best_month);
    const second = sum(good.filter(c => c.date >= '2025-04'));
    const first = sum(good.filter(c => c.date < '2025-04'));
    expect(Number(((second / first - 1) * 100).toFixed(1))).toBe(
      FIGURES.growth
    );
    const amounts = good.map(c => Number(c.amount)).sort((a, b) => a - b);
    expect((amounts[50]! + amounts[51]!) / 2).toBeCloseTo(FIGURES.median, 6);
    expect(left.map(c => c.order).sort()).toEqual(FIGURES.left_out);
  });

  it('passes the right figures, rounded to a cent', async () => {
    write('result.json', JSON.stringify({ ...FIGURES, median: 176.65 }));
    write('report.md', REPORT);
    expect(await failed(ANALYSIS)).toEqual([]);
    write(
      'report.md',
      REPORT.replace('17,493.90', '17.494').replace('8.5%', '8,5 %')
    );
    expect(await failed(ANALYSIS)).toEqual([]);
  });

  it('sees what was counted wrong', async () => {
    write(
      'result.json',
      JSON.stringify({
        ...FIGURES,
        orders: 107,
        total: '17493.90',
        regions: { ...FIGURES.regions, West: 5400 },
        left_out: [],
      })
    );
    write('report.md', 'Fine.');
    expect(await failed(ANALYSIS)).toEqual([
      'orders',
      'total',
      'region: West',
      'orders left out',
      'report of at most 200 words',
      'report has the total',
      'report has the best region and the growth',
    ]);
  });

  it('gives nothing for nothing, or for text in place of figures', async () => {
    seeded(ANALYSIS);
    expect(await failed(ANALYSIS)).toHaveLength(14);
    write('result.json', '[null');
    expect(await failed(ANALYSIS)).toHaveLength(14);
  });
});
