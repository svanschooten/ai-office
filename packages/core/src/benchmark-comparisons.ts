/**
 * Two results of the same test side by side, for a person to say which is
 * better. The checks can't tell whether a text reads well or a page looks
 * good. What someone says stays in their own office.
 */
import { z } from 'zod';
import {
  BENCHMARK_TESTS,
  type BenchmarkResult,
  type BenchmarkTest,
} from './benchmarks';

/** `neither`: neither is good enough. */
export const VERDICTS = ['a', 'b', 'equal', 'neither'] as const;
export type Verdict = (typeof VERDICTS)[number];

const SideSchema = z.strictObject({
  /** The id of the result. */
  result: z.string(),
  round: z.number().int().min(1),
  /** What made it, kept here as a result can be gone later. */
  model: z.string(),
});
export type ComparedSide = z.infer<typeof SideSchema>;

const ComparisonSchema = z.strictObject({
  id: z.string(),
  test: z.enum(BENCHMARK_TESTS),
  /** Of the test. */
  version: z.number().int().min(0),
  a: SideSchema,
  b: SideSchema,
  /** Unset while it waits for one. */
  verdict: z.enum(VERDICTS).optional(),
  judgedAt: z.iso.datetime().optional(),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

export const ComparisonsFileSchema = z.strictObject({
  format: z.literal(1),
  comparisons: z.array(ComparisonSchema),
});

/** The work of one round, that can be put beside that of another. */
export interface Candidate extends ComparedSide {
  test: BenchmarkTest;
  version: number;
}

/** What did the tests: a model, or in a swap a model and another. */
export function madeBy({
  model,
  own,
  swap,
}: Pick<BenchmarkResult, 'model' | 'own' | 'swap'>): string {
  const base = own ? `own office (${model})` : model;
  return swap === undefined
    ? base
    : `${base}, with ${swap.model} as ${swap.position}`;
}

const runKey = ({ result, round }: ComparedSide) => `${result} ${round}`;
/** The same for a pair, whichever is A. */
const pairKey = (test: string, a: string, b: string) =>
  JSON.stringify([test, ...[a, b].sort()]);

/** Pairs of the same test by different models that nobody judged yet. */
export function pairsLeft(
  candidates: readonly Candidate[],
  comparisons: readonly Comparison[]
): [Candidate, Candidate][] {
  const judged = new Set(
    comparisons
      .filter(own => own.verdict !== undefined)
      .map(({ test, a, b }) => pairKey(test, runKey(a), runKey(b)))
  );
  return candidates.flatMap((a, at) =>
    candidates
      .slice(at + 1)
      .filter(
        b =>
          b.test === a.test &&
          b.version === a.version &&
          b.model !== a.model &&
          !judged.has(pairKey(a.test, runKey(a), runKey(b)))
      )
      .map((b): [Candidate, Candidate] => [a, b])
  );
}

/**
 * One of those pairs: by chance, of the models that were compared least in
 * their test, and by chance which is A.
 */
export function nextPair(
  candidates: readonly Candidate[],
  comparisons: readonly Comparison[],
  random: () => number = Math.random
): [Candidate, Candidate] | undefined {
  const times = new Map<string, number>();
  for (const { test, a, b, verdict } of comparisons) {
    if (verdict === undefined) continue;
    const key = pairKey(test, a.model, b.model);
    times.set(key, (times.get(key) ?? 0) + 1);
  }
  let fewest = Infinity;
  let least: [Candidate, Candidate][] = [];
  for (const pair of pairsLeft(candidates, comparisons)) {
    const [a, b] = pair;
    const n = times.get(pairKey(a.test, a.model, b.model)) ?? 0;
    if (n > fewest) continue;
    if (n < fewest) least = [];
    fewest = n;
    least.push(pair);
  }
  const chosen = least[Math.floor(random() * least.length)];
  if (chosen === undefined) return undefined;
  return random() < 0.5 ? chosen : [chosen[1], chosen[0]];
}

/** How a model did against the others, in the eyes of the user. */
export interface ComparedModel {
  model: string;
  better: number;
  equal: number;
  worse: number;
  /** Neither it nor the other was good enough. */
  neither: number;
}

/** Of these comparisons, the model that was better most often first. */
export function tallyOf(comparisons: readonly Comparison[]): ComparedModel[] {
  const models = new Map<string, ComparedModel>();
  const count = (
    { model }: ComparedSide,
    how: 'better' | 'equal' | 'worse' | 'neither'
  ) => {
    const own = models.get(model) ?? {
      model,
      better: 0,
      equal: 0,
      worse: 0,
      neither: 0,
    };
    own[how]++;
    models.set(model, own);
  };
  for (const { a, b, verdict } of comparisons) {
    if (verdict === undefined) continue;
    if (verdict === 'equal' || verdict === 'neither') {
      count(a, verdict);
      count(b, verdict);
    } else {
      count(verdict === 'a' ? a : b, 'better');
      count(verdict === 'a' ? b : a, 'worse');
    }
  }
  const share = ({ better, equal, worse, neither }: ComparedModel) =>
    (better + equal / 2) / (better + equal + worse + neither);
  return [...models.values()].sort(
    (a, b) => share(b) - share(a) || a.model.localeCompare(b.model)
  );
}
