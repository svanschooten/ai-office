import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openPullRequest } from '../../src/benchmark/pull-request';
import { shareBenchmarks, unshared } from '../../src/benchmark/share';

describe('sharing a result', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-share-'));
    fs.mkdirSync(path.join(home, 'benchmarks'));
    fs.mkdirSync(path.join(home, 'published'));
    fs.writeFileSync(
      path.join(home, 'benchmarks/mine.json'),
      JSON.stringify({
        format: 2,
        id: 'mine',
        startedAt: '2026-12-29T10:00:00.000Z',
        office: { version: '0.5.0' },
        model: 'some-model',
        runs: 'local',
        settings: {},
        swap: { position: 'coder', model: 'other', against: 'my-base' },
        team: ['coder', 'billing-expert'].map(position => ({
          position,
          model: 'some-model',
          template: 'changed',
          hash: 'ab'.repeat(8),
        })),
        results: [
          {
            test: 'haiku',
            version: 1,
            round: 1,
            ended: 'completed',
            checks: { passed: 5, total: 5, failed: [] },
            seconds: 60,
            tokens: { input: 1, cached: 0, output: 1 },
            toolCalls: { total: 1, failed: 0 },
          },
        ],
      })
    );
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('shows all that is shared, and sends nothing', async () => {
    const { shares, text } = await shareBenchmarks(['mine'], home, null);
    const all = text.join('\n');
    expect(all).toContain('"model": "some-model"');
    expect(all).toContain('shared by name: billing-expert.');
    expect(all).toContain('give both, my-base first');
    expect(all).toContain('/new/master/benchmarks?filename=mine.json');
    expect(all).toContain('Nothing was sent.');
    expect(shares[0]).toMatchObject({ missingBase: 'my-base' });
    expect(shares[0]).not.toHaveProperty('published');
  });

  it('offers the form only for a result that fits in it', async () => {
    const short = await shareBenchmarks(['mine'], home, null);
    expect(short.text.join('\n')).toContain('template=benchmark.yml');

    const file = path.join(home, 'benchmarks/mine.json');
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    result.results = Array.from({ length: 200 }, (_, i) => ({
      ...result.results[0],
      round: i + 1,
    }));
    fs.writeFileSync(file, JSON.stringify(result));
    const long = await shareBenchmarks(['mine'], home, null);
    expect(long.shares[0]).not.toHaveProperty('formUrl');
    expect(long.text.join('\n')).not.toContain('template=benchmark.yml');
    expect(long.text.join('\n')).toContain('/new/master/benchmarks');
  });

  it("puts it with the project's own in the source", async () => {
    const folder = path.join(home, 'published');
    const { shares } = await shareBenchmarks(['mine'], home, folder);
    expect(shares[0]!.published).toBe(path.join(folder, 'mine.json'));
    expect(fs.existsSync(shares[0]!.published!)).toBe(true);
  });

  it('names the results there are', async () => {
    expect(unshared(home).map(({ id }) => id)).toEqual(['mine']);
    await expect(shareBenchmarks(['nope'], home, null)).rejects.toThrow(
      /there are: mine/i
    );
  });

  it('makes a pull request with gh, in a fork, with only those files', async () => {
    const { shares, title } = await shareBenchmarks(['mine'], home, null);
    const calls: { args: string[]; input: any }[] = [];
    let forked = false;
    const url = await openPullRequest(shares, {
      user: 'someone',
      title,
      waitMs: 1,
      run: (args, input) => {
        calls.push({ args, input });
        const line = args.join(' ');
        if (line.includes('/forks')) return Promise.resolve('someone/fork');
        if (line.includes('git/ref/heads')) return Promise.resolve('abc');
        if (line.includes('git/refs') && !forked) {
          forked = true;
          return Promise.reject(new Error('gh: Not Found (HTTP 404)'));
        }
        return Promise.resolve(args[0] === 'pr' ? 'https://pull/1' : '');
      },
    });

    expect(url).toBe('https://pull/1');
    const put = calls.find(({ args }) => args.includes('PUT'))!;
    expect(put.args).toContain(
      'repos/someone/fork/contents/benchmarks/mine.json'
    );
    const { content, branch } = JSON.parse(put.input);
    expect(Buffer.from(content, 'base64').toString()).toBe(shares[0]!.content);
    const pr = calls.at(-1)!;
    expect(pr.args).toContain(`someone:${branch}`);
    expect(pr.args).toContain(
      'docs: benchmark of some-model, with other as coder'
    );
  });

  it('needs no fork for the owner of the repository', async () => {
    const { shares, title } = await shareBenchmarks(['mine'], home, null);
    const calls: string[] = [];
    await openPullRequest(shares, {
      user: 'svanschooten',
      title,
      run: args => {
        calls.push(args.join(' '));
        return Promise.resolve('');
      },
    });
    expect(calls.some(call => call.includes('/forks'))).toBe(false);
    expect(calls.join('\n')).toContain('repos/svanschooten/ai-office/contents');
  });
});
