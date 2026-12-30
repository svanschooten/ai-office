import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { sharedBenchmarksFile } from '@svanschooten/ai-office-core/benchmarks';
import { SharedBenchmarks } from '../../src/runtime/shared-benchmarks';

const run = {
  test: 'haiku',
  version: 1,
  round: 1,
  ended: 'completed',
  checks: { passed: 5, total: 5, failed: [] },
  seconds: 60,
  tokens: { input: 1000, cached: 0, output: 200 },
  toolCalls: { total: 10, failed: 1 },
};
const result = (id: string, more: object = {}) => ({
  format: 2,
  id,
  startedAt: '2026-12-25T10:00:00.000Z',
  office: { version: '0.5.0' },
  model: 'some-model',
  runs: 'hosted',
  settings: {},
  results: [run],
  ...more,
});
const HOUR = 60 * 60 * 1000;

describe('the shared benchmark results', () => {
  let home: string;
  let enabled: boolean;
  let now: number;
  const website = vi.fn<typeof fetch>();
  const answer = (results: unknown[], etag = '"1"') =>
    website.mockImplementationOnce(async () =>
      Response.json({ format: 2, results }, { headers: { etag } })
    );
  /** As after a start: only the file is remembered. */
  const office = () =>
    new SharedBenchmarks({
      home,
      enabled: () => enabled,
      fetch: website,
      now: () => now,
      published: path.join(home, 'published'),
    });
  const ids = ({ entries }: Awaited<ReturnType<SharedBenchmarks['list']>>) =>
    entries.map(e => [e.result.id, e.source]);

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-benchmarks-'));
    enabled = true;
    now = Date.parse('2026-12-30T10:00:00.000Z');
    website.mockReset();
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('are fetched once a day, by one request, that tells nothing', async () => {
    answer([result('a')]);
    const shared = office();

    const [first] = await Promise.all([shared.list(), shared.list()]);
    now += 23 * HOUR;
    await office().list();

    expect(ids(first)).toEqual([['a', 'published']]);
    expect(first.shared).toEqual({
      enabled: true,
      newer: 0,
      checkedAt: '2026-12-30T10:00:00.000Z',
    });
    expect(website).toHaveBeenCalledTimes(1);
    expect(website.mock.calls[0]![1]!.headers).toEqual({});
  });

  it('are not sent again when nothing changed', async () => {
    answer([result('a')], '"abc"');
    await office().list();
    now += 25 * HOUR;
    website.mockResolvedValueOnce(new Response(null, { status: 304 }));

    const found = await office().list();

    expect(website.mock.calls[1]![1]!.headers).toEqual({
      'If-None-Match': '"abc"',
    });
    expect(ids(found)).toEqual([['a', 'published']]);
    expect(found.shared.checkedAt).toBe('2026-12-31T11:00:00.000Z');
  });

  it.each([
    [
      'fetch failed',
      async () =>
        Promise.reject(
          new TypeError('fetch failed', { cause: new Error('no network') })
        ),
      'no network',
    ],
    [
      'an error',
      async () => new Response('', { status: 404 }),
      'the website answered 404',
    ],
    [
      'another file',
      async () => new Response('<html>'),
      'not one this office can read',
    ],
    [
      'another format',
      async () => Response.json({ format: 3, results: [] }),
      'not one this office can read',
    ],
  ] as [string, typeof fetch, string][])(
    'keep the last copy after %s, and wait an hour',
    async (_, fails, why) => {
      answer([result('a')]);
      await office().list();
      now += 25 * HOUR;
      website.mockImplementationOnce(fails);
      const shared = office();

      const found = await shared.list();
      await shared.list();

      expect(ids(found)).toEqual([['a', 'published']]);
      expect(found.shared.error).toContain(why);
      expect(website).toHaveBeenCalledTimes(2);

      now += HOUR;
      answer([result('b')]);
      const later = await shared.list();
      expect(ids(later)).toEqual([['b', 'published']]);
      expect(later.shared.error).toBeUndefined();
    }
  );

  it('leave out what this office does not know, and say so', async () => {
    answer([
      result('a', { results: [run, { ...run, test: 'of-later' }] }),
      result('b', { results: [{ ...run, test: 'of-later' }] }),
      result('c', { url: 'http://10.0.0.1' }),
      null,
      result('d'),
    ]);

    const found = await office().list();

    expect(ids(found).map(([id]) => id)).toEqual(['a', 'd']);
    expect(found.entries[0]!.result.results).toHaveLength(1);
    expect(found.shared.newer).toBe(4);
  });

  it('come once with those of the package and your own', async () => {
    for (const [folder, id] of [
      ['published', 'packed'],
      ['benchmarks', 'sent-in'],
      ['benchmarks', 'mine'],
    ] as const) {
      fs.mkdirSync(path.join(home, folder), { recursive: true });
      fs.writeFileSync(
        path.join(home, folder, `${id}.json`),
        JSON.stringify(result(id))
      );
    }
    answer([result('packed'), result('sent-in')]);

    expect(ids(await office().list()).sort()).toEqual([
      ['mine', 'own'],
      ['packed', 'published'],
      ['sent-in', 'published'],
    ]);
  });

  it('are neither fetched nor shown when switched off', async () => {
    answer([result('a')]);
    const shared = office();
    await shared.list();
    enabled = false;

    const found = await shared.list();

    expect(ids(found)).toEqual([]);
    expect(found.shared).toEqual({ enabled: false, newer: 0 });
    expect(fs.existsSync(sharedBenchmarksFile(home))).toBe(false);
    expect(website).toHaveBeenCalledTimes(1);
  });

  it('are given up when they never end, also when Node lost the time limit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
      new AbortController().signal
    );
    try {
      website.mockResolvedValueOnce(new Response(new ReadableStream()));
      let found: unknown;
      void office()
        .list()
        .then(list => (found = list.shared));
      await vi.advanceTimersByTimeAsync(5000);
      await vi.waitFor(() =>
        expect(found).toMatchObject({
          error: 'no answer within 5 seconds',
        })
      );
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});
