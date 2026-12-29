import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import {
  type BenchmarkResult,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  checkShared,
  CONTRIBUTED_BENCHMARKS_DIR,
} from '../scripts/check-shared-benchmarks';

const published = readBenchmarks(PUBLISHED_BENCHMARKS_DIR).results;
const example = published.find(
  ({ id }) => id === '20261229t1917-claude-haiku-5-5'
)!;
const mine: BenchmarkResult = {
  ...example,
  id: '20261230t0900-some-model',
  model: 'some-model',
  results: example.results.map(run => ({ ...run, seconds: run.seconds + 1 })),
};

/** What the check says of one added file, unless told otherwise. */
function check(
  content: unknown = mine,
  {
    file = 'benchmarks/20261230t0900-some-model.json',
    status = 'A',
    mode = '100644',
    maintainer = false,
    beside = [] as string[],
    others = published,
  } = {}
): string[] {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return checkShared(
    [
      { status, file, mode },
      ...beside.map(name => ({ status: 'M', file: name, mode: '100644' })),
    ],
    {
      maintainer,
      read: () => Buffer.from(text),
      results:
        typeof content === 'string'
          ? others
          : [...others, content as BenchmarkResult],
      now: new Date('2026-12-30T12:00:00Z'),
    }
  );
}

describe('a pull request with results of someone else', () => {
  it('is fine with one new result', () => {
    expect(check()).toEqual([]);
  });

  it('says nothing of a change without results', () => {
    expect(
      checkShared([{ status: 'M', file: 'README.md', mode: '100644' }], {
        maintainer: false,
        read: () => Buffer.from(''),
        results: published,
      })
    ).toEqual([]);
  });

  it('changes nothing else', () => {
    expect(check(mine, { beside: ['.github/workflows/ci-cd.yml'] })).toEqual([
      '.github/workflows/ci-cd.yml: a pull request with results changes nothing else',
    ]);
  });

  it.each(['M', 'D', 'T'])('only adds results (%s)', status => {
    expect(check(mine, { status }).join()).toContain('only new results');
  });

  it('lets the maintainer correct a result or take it away', () => {
    const maintainer = true;
    expect(check(mine, { status: 'M', maintainer })).toEqual([]);
    expect(check('', { status: 'D', maintainer })).toEqual([]);
    expect(check(mine, { maintainer, beside: ['CHANGELOG.md'] })).toEqual([]);
    expect(check('{}', { status: 'M', maintainer })).not.toEqual([]);
  });

  it.each([
    ['no JSON', '<script>', 'is not JSON'],
    ['a field it does not know', { ...mine, extra: 1 }, 'extra'],
    ['the first format', { ...mine, format: undefined }, 'format'],
    ['another id', { ...mine, id: 'other' }, "the file's name"],
    [
      'a start in the future',
      { ...mine, startedAt: '2027-02-01T00:00:00.000Z' },
      'future',
    ],
    [
      'a test of the future',
      { ...mine, results: [{ ...mine.results[0], version: 99 }] },
      'version 99',
    ],
    [
      'a round twice',
      { ...mine, results: [mine.results[0], mine.results[0]] },
      'twice',
    ],
    [
      'the numbers of another result',
      { ...mine, results: example.results },
      `the same as ${example.id}`,
    ],
    [
      'a swap without its base run',
      { ...mine, swap: { position: 'coder', model: 'x', against: 'gone' } },
      'gone is not shared',
    ],
  ])('refuses %s', (_, content, problem) => {
    expect(check(content).join('\n')).toContain(problem);
  });

  it.each([
    ['a terminal code in a model', { model: 'a\u001b[2Jb' }, 'model: has'],
    ['text in reverse', { by: 'a\u202eb' }, 'by: has'],
    [
      'a terminal code in what a model wrote',
      { results: [{ ...mine.results[0]!, text: 'one\n\u001b]0;x\u0007' }] },
      'results.0.text: has',
    ],
    [
      'more checks than there are',
      {
        results: [
          { ...mine.results[0]!, checks: { passed: 9, total: 5, failed: [] } },
        ],
      },
      'more checks than there were',
    ],
    [
      'more failed calls than calls',
      {
        results: [{ ...mine.results[0]!, toolCalls: { total: 1, failed: 2 } }],
      },
      'more failed tool calls',
    ],
    [
      'more cached tokens than tokens',
      {
        results: [
          {
            ...mine.results[0]!,
            tokens: { input: 1, cached: 2, output: 1 },
          },
        ],
      },
      'more cached tokens',
    ],
  ])('refuses %s', (_, change, problem) => {
    expect(check({ ...mine, ...change }).join('\n')).toContain(problem);
  });

  it('takes what a model wrote in lines, and an emoji', () => {
    const text = 'one\r\n\ttwo\nthree 👩‍💻';
    const results = [{ ...mine.results[0]!, text }];
    expect(check({ ...mine, results })).toEqual([]);
  });

  it('refuses an id that is taken', () => {
    const others = [...published, { ...mine, model: 'other' }];
    expect(check(mine, { others }).join()).toContain('this id already');
  });

  it('refuses a file that is too large, or no plain file', () => {
    expect(check(' '.repeat(1_000_001)).join()).toContain('at most 1000');
    expect(check(mine, { mode: '120000' }).join()).toContain('plain file');
  });

  it.each(['benchmarks/a/b.json', 'benchmarks/run.sh', 'benchmarks/README.md'])(
    'refuses %s',
    file => {
      expect(check(mine, { file }).join()).toContain('.json file right in');
    }
  );
});

it('has only valid results in the folder', () => {
  expect(readBenchmarks(CONTRIBUTED_BENCHMARKS_DIR).invalid).toEqual([]);
  expect(
    fs
      .readdirSync(path.resolve(__dirname, '../benchmarks'))
      .filter(name => !name.endsWith('.json'))
  ).toEqual(['README.md']);
});
