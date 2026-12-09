/**
 * The fixed projects of the evals. They don't change between runs, so runs
 * can be compared; a change here starts a new baseline.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isDeepStrictEqual, promisify } from 'util';

const run = promisify(execFile);

/** One thing a finished project should have, and whether it has it. */
export interface Check {
  name: string;
  ok: boolean;
}

export interface EvalProject {
  key: string;
  name: string;
  description: string;
  /** Files in the project folder before the team starts. */
  seed?: Record<string, string>;
  /** What the team made, checked once the project is completed. */
  check(root: string): Promise<Check[]>;
}

/** Run a file with node, in `cwd`, with nothing of this process's own. */
async function node(
  args: string[],
  cwd: string
): Promise<{ ok: boolean; out: string }> {
  try {
    const { stdout } = await run(process.execPath, args, {
      cwd,
      env: { PATH: process.env.PATH },
      timeout: 30_000,
    });
    return { ok: true, out: stdout };
  } catch (error) {
    return { ok: false, out: (error as { stdout?: string }).stdout ?? '' };
  }
}

/** A file's text, or '' when there is no such file. */
function read(file: string): string {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/** The tests of `intervals.js` the team doesn't see, by name. */
const INTERVAL_TESTS: Record<string, string> = {
  'merge of nothing': `assert.deepStrictEqual(merge([]), [])`,
  'merge of overlapping': `assert.deepStrictEqual(merge([[1, 3], [2, 6], [8, 10]]), [[1, 6], [8, 10]])`,
  'merge sorts': `assert.deepStrictEqual(merge([[8, 10], [1, 3]]), [[1, 3], [8, 10]])`,
  'merge of touching': `assert.deepStrictEqual(merge([[1, 2], [2, 3]]), [[1, 3]])`,
  'merge of contained': `assert.deepStrictEqual(merge([[1, 10], [2, 3]]), [[1, 10]])`,
  'merge leaves its input': `const given = [[2, 4], [1, 3]]; merge(given); assert.deepStrictEqual(given, [[2, 4], [1, 3]])`,
  'overlaps when sharing a part': `assert.strictEqual(overlaps([1, 3], [2, 4]), true)`,
  'overlaps not when apart': `assert.strictEqual(overlaps([1, 2], [3, 4]), false)`,
  'overlaps when touching': `assert.strictEqual(overlaps([1, 2], [2, 3]), true)`,
};

/** Each of the hidden tests, run on its own against the team's module. */
async function intervalChecks(root: string): Promise<Check[]> {
  const module = path.join(root, 'intervals.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-eval-'));
  try {
    const checks: Check[] = [];
    for (const [name, body] of Object.entries(INTERVAL_TESTS)) {
      const file = path.join(dir, 'hidden.js');
      fs.writeFileSync(
        file,
        `const assert = require('node:assert');\n` +
          `const { merge, overlaps } = require(${JSON.stringify(module)});\n` +
          `${body};\n`
      );
      checks.push({
        name: `hidden: ${name}`,
        ok: (await node([file], dir)).ok,
      });
    }
    return checks;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Hours per person per day, and the totals they add up to. */
const HOURS = `name,day,hours
Ada,Mon,8
Bram,Mon,6
Ada,Tue,7.5
Chen,Tue,9
Bram,Wed,8
Chen,Wed,4
Ada,Thu,6
`;
const TOTALS = { Ada: 21.5, Bram: 14, Chen: 13 };

/** The notes an announcement is written from, and what it must keep. */
const FACTS = `# Office move: notes

- We move from Keizersgracht 12 to Stationsplein 40, 3rd floor.
- Moving day: Friday 14 March. The office is closed that day.
- Pack your desk into the crates by Thursday 13 March, 17:00. Label each crate with your name.
- The movers don't take plants or personal electronics; take those home.
- New access badges are handed out on Monday 17 March at reception.
- Questions: Femke de Vries, facilities, extension 214.
- The new office has no parking; there are bike racks in the basement.
`;
const KEPT: Record<string, RegExp> = {
  'new address': /Stationsplein 40/i,
  'moving day': /14 March/i,
  'packing deadline': /13 March/i,
  'packing time': /17[:.]00|5 ?pm/i,
  plants: /plants/i,
  badges: /badge/i,
  'badge day': /17 March/i,
  contact: /Femke/i,
  extension: /214/,
  bikes: /bike/i,
};

export const PROJECTS: EvalProject[] = [
  {
    // A coder and a tester: code that other code can rely on
    key: 'library',
    name: 'Intervals',
    description:
      'Write intervals.js, a CommonJS module that exports two functions. merge(intervals) takes an array of [start, end] pairs and returns a new array in which overlapping and touching pairs are merged, sorted by start. overlaps(a, b) returns whether two [start, end] pairs share at least one point. Add tests for both in intervals.test.js, using node:test and node:assert. A coder writes the module and a tester checks it; ask no questions.',
    check: async root => [
      {
        name: 'own tests pass',
        ok:
          fs.existsSync(path.join(root, 'intervals.test.js')) &&
          (await node(['--test', 'intervals.test.js'], root)).ok,
      },
      ...(await intervalChecks(root)),
    ],
  },
  {
    // A writer and a proofreader: a document that leaves nothing out
    key: 'document',
    name: 'Office move',
    description:
      'Write announcement.md: an announcement to all staff about the office move, from the notes in facts.md. Start with a heading, keep it under 300 words, and leave nothing in the notes out. A writer writes it and a proofreader checks it; ask no questions.',
    seed: { 'facts.md': FACTS },
    check: async root => {
      const text = read(path.join(root, 'announcement.md'));
      const words = text.split(/\s+/).filter(word => word !== '').length;
      return [
        { name: 'starts with a heading', ok: /^\s*#/.test(text) },
        { name: 'under 300 words', ok: words > 50 && words < 300 },
        ...Object.entries(KEPT).map(([name, pattern]) => ({
          name: `keeps: ${name}`,
          ok: pattern.test(text),
        })),
      ];
    },
  },
  {
    // A coder and a writer: a script, and a report of what it finds
    key: 'mixed',
    name: 'Hours',
    description:
      'hours.csv lists the hours each person worked per day. Write summary.js, a Node.js script that reads hours.csv from its own folder and prints a JSON object of each person\'s total hours, like {"Name": 12}. Then write report.md, a short report for the manager that says who worked the most hours, with everyone\'s totals in a table. A coder writes the script and a writer the report; ask no questions.',
    seed: { 'hours.csv': HOURS },
    check: async root => {
      const script = fs.existsSync(path.join(root, 'summary.js'))
        ? await node(['summary.js'], root)
        : { ok: false, out: '' };
      let totals: unknown;
      try {
        totals = JSON.parse(script.out);
      } catch {
        totals = undefined;
      }
      const report = read(path.join(root, 'report.md'));
      return [
        { name: 'script runs', ok: script.ok },
        {
          name: 'script totals',
          ok: isDeepStrictEqual(totals, TOTALS),
        },
        {
          name: 'report names the most',
          ok: /Ada/.test(report) && /21[.,]5/.test(report),
        },
        { name: 'report has a table', ok: /^\s*\|.*\|/m.test(report) },
        {
          name: 'report has every total',
          ok: /\b14\b/.test(report) && /\b13\b/.test(report),
        },
      ];
    },
  },
];
