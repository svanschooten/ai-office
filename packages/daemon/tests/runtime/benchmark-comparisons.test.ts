import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BenchmarkEntry } from '@svanschooten/ai-office-core/benchmarks';
import { readBenchmarks } from '@svanschooten/ai-office-core/benchmarks';
import { BenchmarkComparisons } from '../../src/runtime/benchmark-comparisons';

const entry = (
  id: string,
  model: string,
  runs: { test: string; text?: string; version?: number }[]
) =>
  ({
    source: 'own',
    result: {
      id,
      model,
      results: runs.map(run => ({ version: 1, round: 1, ...run })),
    },
  }) as unknown as BenchmarkEntry;

describe('comparing results yourself', () => {
  let home: string;
  let entries: BenchmarkEntry[];
  let compared: BenchmarkComparisons;
  const put = (file: string, content: string) => {
    const at = path.join(home, 'benchmarks', file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, content);
  };
  const open = () =>
    new BenchmarkComparisons({
      home,
      entries: async () => entries,
      random: () => 0,
    });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-'));
    entries = [
      entry('r1', 'secret-one', [
        { test: 'haiku', text: 'dragon counts' },
        { test: 'website' },
        { test: 'bug-fix' },
      ]),
      entry('r2', 'secret-two', [
        { test: 'haiku', text: 'numbers burn' },
        { test: 'website' },
        { test: 'bug-fix' },
      ]),
    ];
    compared = open();
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('names the models only after the verdict, and keeps it', async () => {
    const pair = (await compared.next())!;
    expect(pair).toMatchObject({ test: 'haiku', a: [{ path: 'haiku.md' }] });
    const file = await compared.file(pair.id, 'a', 'haiku.md');
    expect(file.content).toBe('dragon counts');
    expect(JSON.stringify([pair, file, await compared.list()])).not.toMatch(
      /secret|r1|r2/
    );
    // The same one until it is judged, also after a restart
    expect((await open().next())!.id).toBe(pair.id);

    expect(compared.judge(pair.id, 'b')).toMatchObject({
      a: { model: 'secret-one' },
      b: { model: 'secret-two' },
      verdict: 'b',
    });
    expect(await open().next()).toBeUndefined();
    compared.judge(pair.id, 'a');
    expect(await open().list()).toMatchObject({
      models: [{ model: 'secret-one', better: 1 }, { worse: 1 }],
      tests: [{ test: 'haiku', judged: 1, left: 0 }],
      judged: [{ verdict: 'a' }],
    });
    // It is no result
    expect(readBenchmarks(path.join(home, 'benchmarks')).invalid).toEqual([]);
  });

  it('shows the pictures and files a run kept, and nothing else', async () => {
    fs.writeFileSync(path.join(home, 'secrets.yaml'), 'key');
    for (const id of ['r1', 'r2']) {
      put(`${id}/website-1/phone.png`, 'png');
      put(`${id}/website-1/work/docs/index.html`, '<p>');
      put(`${id}/log.txt`, 'by secret-one');
      fs.symlinkSync(
        path.join(home, 'secrets.yaml'),
        path.join(home, `benchmarks/${id}/website-1/work/link.md`)
      );
    }
    const pair = (await compared.next('website'))!;
    expect(pair.a).toEqual([
      { path: 'phone.png', kind: 'picture', bytes: 3 },
      { path: 'docs/index.html', kind: 'text', bytes: 3 },
    ]);
    expect((await compared.file(pair.id, 'b', 'phone.png')).content).toBe(
      Buffer.from('png').toString('base64')
    );
    for (const other of ['../log.txt', 'link.md', '../../../secrets.yaml']) {
      await expect(compared.file(pair.id, 'a', other)).rejects.toThrow(
        'not found'
      );
    }
    // Of a run that kept nothing there is nothing to compare
    expect(await compared.next('bug-fix')).toBeUndefined();
  });

  it('leaves a file with verdicts that it can not read alone', async () => {
    put('comparisons.json', '{"format":2}');
    await expect(compared.next()).rejects.toThrow();
    expect(
      fs.readFileSync(path.join(home, 'benchmarks/comparisons.json'), 'utf8')
    ).toBe('{"format":2}');
  });
});
