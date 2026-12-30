import { describe, expect, it } from 'vitest';
import {
  type Candidate,
  type Comparison,
  nextPair,
  pairsLeft,
  tallyOf,
  type Verdict,
} from '../src/benchmark-comparisons';

const made = (model: string, round = 1, more = {}): Candidate => ({
  test: 'haiku',
  version: 1,
  result: `run-${model}`,
  round,
  model,
  ...more,
});
const judged = (a: Candidate, b: Candidate, verdict?: Verdict): Comparison => ({
  id: `${a.model}${a.round}${b.model}${b.round}`,
  test: 'haiku',
  version: 1,
  a,
  b,
  ...(verdict === undefined ? {} : { verdict }),
});
const models = (pair: readonly Candidate[] | undefined) =>
  pair?.map(own => own.model);

describe('results side by side', () => {
  it('pairs the same version of a test by different models', () => {
    const pairs = pairsLeft(
      [
        made('x'),
        made('x', 2),
        made('y'),
        made('z', 1, { version: 2 }),
        made('z', 1, { test: 'website' }),
      ],
      []
    );
    expect(pairs.map(models)).toEqual([
      ['x', 'y'],
      ['x', 'y'],
    ]);
  });

  it('never gives a judged pair again, whichever was A', () => {
    const [x, y] = [made('x'), made('y')];
    expect(pairsLeft([x, y], [judged(y, x, 'equal')])).toEqual([]);
    expect(pairsLeft([x, y], [judged(y, x)])).toHaveLength(1);
  });

  it('takes the models that were compared least, and either as A', () => {
    const all = [made('x'), made('x', 2), made('y'), made('z')];
    const before = [
      judged(made('x'), made('y'), 'a'),
      judged(made('z'), made('y'), 'a'),
    ];
    const seen = [0, 0.4, 0.6, 0.9].map(n =>
      models(nextPair(all, before, () => n))
    );
    expect(seen).toEqual([
      ['x', 'z'],
      ['x', 'z'],
      ['z', 'x'],
      ['z', 'x'],
    ]);
    expect(nextPair([made('x')], [])).toBeUndefined();
  });

  it('counts for both what was said, the best first', () => {
    const [x, y, z] = [made('x'), made('y'), made('z')];
    expect(
      tallyOf([
        judged(x, y, 'b'),
        judged(y, z, 'a'),
        judged(x, z, 'equal'),
        judged(x, made('z', 2), 'neither'),
        judged(x, made('y', 2)),
      ])
    ).toEqual([
      { model: 'y', better: 2, equal: 0, worse: 0, neither: 0 },
      { model: 'x', better: 0, equal: 1, worse: 1, neither: 1 },
      { model: 'z', better: 0, equal: 1, worse: 1, neither: 1 },
    ]);
  });
});
