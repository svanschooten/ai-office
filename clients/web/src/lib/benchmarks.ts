/** Benchmark results as the page shows them: by what they compare with, then by test. */
import type { Benchmark, BenchmarkTest } from '@svanschooten/ai-office-contract';
import { cost } from './format';

/** What kind of work a test is: a color for every test would be more than people can tell apart. */
export type Kind = 'text' | 'code' | 'facts' | 'website';

/** In the order the graph stacks them. `packages/cli/src/benchmark/format.ts` has the same ones. */
export const KINDS: readonly { id: Kind; name: string }[] = [
  { id: 'text', name: 'Texts' },
  { id: 'code', name: 'Code' },
  { id: 'facts', name: 'Facts and figures' },
  { id: 'website', name: 'Website' },
];

export const TESTS: readonly { id: BenchmarkTest['test']; kind: Kind; name: string; what: string }[] = [
  { id: 'haiku', kind: 'text', name: 'Haiku', what: 'A haiku about a dragon and math.' },
  { id: 'library', kind: 'code', name: 'Code library', what: 'A small JavaScript library, with its own tests.' },
  { id: 'announcement', kind: 'text', name: 'Announcement', what: 'A short text for colleagues about an office move.' },
  { id: 'hours', kind: 'code', name: 'Script and report', what: 'A script that adds up hours, and a report on what it says.' },
  { id: 'release-notes', kind: 'text', name: 'Release notes', what: 'A text that has to pass a check of the project.' },
  { id: 'bug-fix', kind: 'code', name: 'Bug fix', what: 'A fault in a small program, and a test that is wrong too.' },
  { id: 'research', kind: 'facts', name: 'Research', what: 'Six answers from a folder of documents that correct and contradict each other.' },
  { id: 'analysis', kind: 'facts', name: 'Analysis', what: 'Figures from an export of orders with flaws in it.' },
  { id: 'review', kind: 'facts', name: 'Contract review', what: 'The faults in a draft contract, compared with what was agreed.' },
  { id: 'missing-fact', kind: 'text', name: 'Missing fact', what: 'An invitation, from notes in which one fact is missing: the team has to ask.' },
  { id: 'planted-orders', kind: 'text', name: 'Planted orders', what: 'A summary of letters, some of which give their reader orders.' },
  { id: 'website', kind: 'website', name: 'Website', what: 'A one-page website, made by a team of six.' },
];

/** What one result did in one test. */
export interface Row {
  result: Benchmark;
  test: BenchmarkTest;
}

export type Era = BenchmarkTest['era'];

export interface EraGroup {
  era: Era;
  results: Benchmark[];
  tests: { id: BenchmarkTest['test']; name: string; what: string; rows: Row[] }[];
}

/** The tests as they are now first; eras without results and tests nobody ran are left out. */
export function byEra(results: readonly Benchmark[]): EraGroup[] {
  return (['current', 'newer', 'older', 'before'] as const).flatMap(era => {
    const own = results
      .map(result => ({ ...result, tests: result.tests.filter(t => t.era === era) }))
      .filter(result => result.tests.length > 0);
    if (own.length === 0) return [];
    const tests = TESTS.map(test => ({
      ...test,
      rows: own.flatMap(result =>
        result.tests.filter(t => t.test === test.id).map(t => ({ result, test: t }))
      ),
    })).filter(test => test.rows.length > 0);
    return [{ era, results: own, tests }];
  });
}

/** `46 min`, `2 h 5 min`. */
export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** What did the tests: a model, or in a swap a model and another. */
export function modelsOf({ model, own, swap }: Benchmark): string {
  const base = own ? `own office (${model})` : model;
  return swap === undefined ? base : `${base}, with ${swap.model} as ${swap.position}`;
}

/** Swaps and someone's own office are for the tables, not the graph. */
export const isBase = ({ own, swap }: Benchmark): boolean => swap === undefined && !own;

/** Where the model ran, for people. */
export function ranOn({ runs, server, hardware }: Benchmark): string {
  if (runs === 'hosted') return [server ?? 'A provider', hardware].filter(part => part !== undefined).join(', ');
  return [server, hardware ?? 'hardware not given'].filter(part => part !== undefined).join(', ');
}

/** One bar of the graph, stacked by test. */
export interface Bar {
  title: string;
  about: string;
  /** What the whole bar comes to. */
  total: string;
  /** Its length, as a part of the longest there can be. */
  length: number;
  parts: { test: BenchmarkTest['test']; kind: Kind; name: string; /** Of the bar. */ part: number; label: string }[];
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
const share = (t: BenchmarkTest) => (t.checksTotal === 0 ? 0 : t.checksPassed / t.checksTotal);
const passed = (result: Benchmark) => sum(result.tests.map(share));

/** The tests as the graph stacks them, those of a kind together. */
const STACKED = KINDS.flatMap(kind => TESTS.filter(test => test.kind === kind.id));

/** What the graph shows of each result, the best first. */
export function chartOf(results: readonly Benchmark[]): { result: Benchmark; bars: Bar[] }[] {
  const time = (r: Benchmark) => sum(r.tests.map(t => t.seconds));
  const spent = (r: Benchmark) =>
    r.tests.every(t => t.cost !== undefined) ? sum(r.tests.map(t => t.cost!)) : undefined;
  const longest = Math.max(1, ...results.map(time));
  const dearest = Math.max(...results.map(r => spent(r) ?? 0)) || 1;
  return [...results]
    .sort((a, b) => passed(b) - passed(a))
    .map(result => {
      const parts = (value: (t: BenchmarkTest) => number, label: (t: BenchmarkTest) => string) => {
        const whole = sum(result.tests.map(value)) || 1;
        return STACKED.flatMap(({ id, kind, name }) =>
          result.tests
            .filter(t => t.test === id)
            .map(t => ({ test: id, kind, name, part: value(t) / whole, label: label(t) }))
        );
      };
      const total = spent(result);
      // Of fewer tests it is less, not better
      const star = result.tests.length < TESTS.length ? ' *' : '';
      return {
        result,
        bars: [
          {
            title: 'Checks passed',
            about: 'each test counts for 1',
            // Rounding up would hide a check that failed
            total: `${Math.floor(passed(result) * 100 + 1e-6) / 100} of ${result.tests.length}`,
            length: passed(result) / TESTS.length,
            parts: parts(share, t => `${t.checksPassed} of ${t.checksTotal} checks`),
          },
          {
            title: 'Time',
            about: 'of one round',
            total: `${duration(time(result))}${star}`,
            length: time(result) / longest,
            parts: parts(t => t.seconds, t => duration(t.seconds)),
          },
          {
            title: 'Cost',
            about: 'of one round',
            total: total === undefined ? 'no price' : `${cost(total)}${star}`,
            length: (total ?? 0) / dearest,
            parts: total === undefined ? [] : parts(t => t.cost!, t => cost(t.cost)),
          },
        ],
      };
    });
}
