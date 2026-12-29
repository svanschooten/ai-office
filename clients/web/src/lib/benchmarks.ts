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

/** For a first look at a model; `BENCHMARK_SETS` of the core package has the same. */
export const QUICK = ['bug-fix', 'review', 'missing-fact', 'planted-orders'] as const satisfies readonly BenchmarkTest['test'][];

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

/** Where it ran and with which office, to tell results of one model apart. */
export const aboutOf = (result: Benchmark): string => `${ranOn(result)}, AI.Office ${result.officeVersion}`;

/** What the page shows: the same in its address, so that a view can be linked. */
export interface View {
  by: 'test' | 'model';
  /** One test, or all of them together. */
  test: TestId | '';
  /** The ids of the results that stand beside each other. */
  models: readonly string[];
  runs: Benchmark['runs'] | '';
  /** What is shown besides the base runs. */
  more: readonly More[];
}

export type TestId = BenchmarkTest['test'];

export const MORE = [
  { id: 'swaps', name: 'Swaps', about: 'Runs in which one position had another model' },
  { id: 'offices', name: 'Own offices', about: "Runs that others shared, with their own templates and models" },
  { id: 'earlier', name: 'Earlier results', about: 'Those with a newer one of the same model, and of other versions of the tests' },
] as const;
export type More = (typeof MORE)[number]['id'];

export const FIRST_VIEW: View = { by: 'test', test: '', models: [], runs: '', more: [] };

/** More beside each other can't be read. */
export const MOST_MODELS = 4;

type Query = Readonly<Record<string, string | null | undefined | readonly (string | null)[]>>;

/** What an address asks for; anything it can't is left out. */
export function viewOf(query: Query): View {
  const all = (key: string) => [query[key] ?? []].flat().filter(value => typeof value === 'string');
  const [runs] = all('runs');
  return {
    by: all('by')[0] === 'model' ? 'model' : 'test',
    test: TESTS.find(({ id }) => id === all('test')[0])?.id ?? '',
    models: [...new Set(all('model'))].slice(0, MOST_MODELS),
    runs: runs === 'local' || runs === 'hosted' ? runs : '',
    more: MORE.map(({ id }) => id).filter(id => all('more').includes(id)),
  };
}

/** The same as an address, without what is so at first. */
export const queryOf = ({ by, test, models, runs, more }: View): Record<string, string | string[]> => ({
  ...(by === 'test' ? {} : { by }),
  ...(test === '' ? {} : { test }),
  ...(models.length === 0 ? {} : { model: [...models] }),
  ...(runs === '' ? {} : { runs }),
  ...(more.length === 0 ? {} : { more: [...more] }),
});

const setupOf = ({ source, model, own, swap, runs, server, hardware }: Benchmark) =>
  JSON.stringify([source, model, own, swap?.position, swap?.model, runs, server, hardware]);

/** Whether a newer result of the same model, in the same place, has all its tests as well, in as many rounds. */
const replaced = (result: Benchmark, all: readonly Benchmark[]): boolean =>
  all.some(
    other =>
      other.startedAt > result.startedAt &&
      setupOf(other) === setupOf(result) &&
      result.tests.every(({ test, rounds }) => other.tests.some(t => t.test === test && t.rounds >= rounds))
  );

/** Your own office is no extra: the page tells you to test it. */
const kindOf = ({ swap, own, source }: Benchmark): 'swaps' | 'offices' | undefined =>
  swap !== undefined ? 'swaps' : own && source !== 'own' ? 'offices' : undefined;

/** Which filters would add something; the others needn't be offered. */
export function offered(results: readonly Benchmark[]): More[] {
  const [now] = byEra(results).filter(({ era }) => era === 'current');
  const current = now?.results ?? [];
  return MORE.map(({ id }) => id).filter(id =>
    id === 'earlier'
      ? results.some(r => r.tests.some(t => t.era !== 'current')) || current.some(r => replaced(r, current))
      : results.some(r => kindOf(r) === id)
  );
}

/** The results of one era that a view asks for. */
export function shownOf(results: readonly Benchmark[], { runs, more }: View): Benchmark[] {
  return results.filter(result => {
    const kind = kindOf(result);
    return (
      (runs === '' || result.runs === runs) &&
      (kind === undefined || more.includes(kind)) &&
      (more.includes('earlier') || !replaced(result, results))
    );
  });
}

/** One value beside those of others, and those of each round where they differ. */
export interface Measure {
  /** Undefined when it isn't known, such as the cost of a model without a price. */
  value: number | undefined;
  rounds: number[];
  label: string;
}

const spread = (values: readonly (number | undefined)[]): number[] => {
  const known = values.filter(value => value !== undefined);
  return new Set(known).size < 2 ? [] : known;
};
/** An office of before 0.6.0 doesn't tell the rounds. */
const roundsOf = ({ perRound }: Partial<Pick<BenchmarkTest, 'perRound'>>) => perRound ?? [];
const part = (of: number, all: number) => (all === 0 ? 0 : of / all);

export type MeasureId = 'checks' | 'time' | 'cost' | 'failed';

export const MEASURES: readonly { id: MeasureId; name: string; about: string; of: (test: BenchmarkTest) => Measure }[] = [
  {
    id: 'checks',
    name: 'Checks passed',
    about: 'of all rounds',
    of: t => ({
      value: part(t.checksPassed, t.checksTotal),
      rounds: spread(roundsOf(t).map(r => part(r.checksPassed, r.checksTotal))),
      label: `${t.checksPassed}/${t.checksTotal}`,
    }),
  },
  {
    id: 'time',
    name: 'Time',
    about: 'of one round',
    of: t => ({ value: t.seconds, rounds: spread(roundsOf(t).map(r => r.seconds)), label: duration(t.seconds) }),
  },
  {
    id: 'cost',
    name: 'Cost',
    about: 'of one round',
    of: t => ({
      value: t.cost,
      rounds: t.cost === undefined ? [] : spread(roundsOf(t).map(r => r.cost)),
      label: t.cost === undefined ? 'no price' : cost(t.cost),
    }),
  },
  {
    id: 'failed',
    name: 'Tool calls that failed',
    about: 'of all rounds',
    of: t => ({
      value: part(t.toolCallsFailed, t.toolCalls),
      rounds: spread(roundsOf(t).map(r => part(r.toolCallsFailed, r.toolCalls))),
      label: `${t.toolCallsFailed}/${t.toolCalls}`,
    }),
  },
];

/** The end of a scale: all of them for checks and calls, as one failed call would look like many; else the highest there is. */
export const scaleOf = (id: MeasureId, measures: readonly Measure[]): number =>
  id === 'checks' || id === 'failed' ? 1 : Math.max(...measures.flatMap(m => [m.value ?? 0, ...m.rounds])) || 1;

/** What some tests of a result come to. */
export interface Total {
  completed: number;
  rounds: number;
  checksPassed: number;
  checksTotal: number;
  seconds: number;
  /** Unknown when one of them has no price. */
  cost: number | undefined;
}

export const totalOf = (tests: readonly BenchmarkTest[]): Total => ({
  completed: sum(tests.map(t => t.completed)),
  rounds: sum(tests.map(t => t.rounds)),
  checksPassed: sum(tests.map(t => t.checksPassed)),
  checksTotal: sum(tests.map(t => t.checksTotal)),
  seconds: sum(tests.map(t => t.seconds)),
  cost: tests.every(t => t.cost !== undefined) ? sum(tests.map(t => t.cost!)) : undefined,
});

/** The best first: on checks, then on time. */
export const best = (a: BenchmarkTest, b: BenchmarkTest): number =>
  part(b.checksPassed, b.checksTotal) - part(a.checksPassed, a.checksTotal) || a.seconds - b.seconds;

/** What a position changed with another model: the tests that its base run did with the same team. */
export interface Swapped {
  result: Benchmark;
  position: string;
  model: string;
  /** The model of the rest of the team. */
  team: string;
  tests: number;
  now: Total;
  /** Without a time when it ran on other hardware. */
  base: Omit<Total, 'seconds'> & { seconds: number | undefined };
}

/** The swaps of these results, and those in which their models took a position elsewhere. */
export function swapsOf(chosen: readonly Benchmark[], all: readonly Benchmark[]): Swapped[] {
  return all.flatMap(result => {
    const { swap } = result;
    if (swap === undefined || !chosen.some(c => c.id === swap.against || (isBase(c) && c.model === swap.model))) return [];
    const tests = result.tests.filter(t => t.era === 'current' && t.base !== undefined);
    if (tests.length === 0) return [];
    const bases = tests.map(t => t.base!);
    const known = (values: readonly (number | undefined)[]) =>
      values.every(value => value !== undefined) ? sum(values) : undefined;
    return {
      result,
      position: swap.position,
      model: swap.model,
      team: result.model,
      tests: tests.length,
      now: totalOf(tests),
      base: {
        completed: sum(bases.map(b => b.completed)),
        rounds: sum(bases.map(b => b.rounds)),
        checksPassed: sum(bases.map(b => b.checksPassed)),
        checksTotal: sum(bases.map(b => b.checksTotal)),
        seconds: known(bases.map(b => b.seconds)),
        cost: known(bases.map(b => b.cost)),
      },
    };
  });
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
