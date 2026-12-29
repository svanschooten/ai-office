/** `benchmark run --background`, `status` and `stop`: what they ask the daemon, and say. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import { EXIT } from '../../src/errors';
import { runCli } from '../../../../tests/helpers/cli';
import { stubApi, type StubApi } from '../../../../tests/helpers/stub-api';

const own = {
  id: 'one',
  state: 'running',
  startedAt: '2026-12-29T10:00:00.000Z',
  model: 'm',
  projects: 4,
  done: 1,
  cost: 0.5,
  now: { test: 'hours', round: 2, since: '2026-12-29T10:05:00.000Z' },
  lines: ['Haiku, round 1 …'],
};
const preview = {
  what: 'm: 4 tests, 1 time.',
  uses: 'It can use m (LM Studio).',
  time: 'It takes long.',
  notes: ['Slower.'],
};

describe('a benchmark that the daemon runs', () => {
  let home: string;
  let api: StubApi | undefined;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-background-'));
  });
  afterEach(async () => {
    await api?.close();
    api = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function daemon(runs: object = { items: [] }, takes: object = preview) {
    api = await stubApi(route => {
      if (route === 'GET /benchmark-runs') {
        return { body: { starting: false, ...runs } };
      }
      if (route === 'POST /benchmark-runs/preview') return { body: takes };
      if (route === 'POST /benchmark-runs') {
        return { status: 202, body: { starting: true } };
      }
      return { body: { stopping: true } };
    });
  }
  const cli = (args: string[], ask?: () => Promise<boolean>) =>
    runCli(['benchmark', ...args], { home, env: api?.env ?? {}, ask });
  const background = (...args: string[]) => ['run', '--background', ...args];
  const ONE = ['--base', '--backend', 'mine', '--model', 'm'];

  it('says what it takes, asks when it costs money, and starts it', async () => {
    await daemon({}, { ...preview, cost: 'It stops at $2.', maxCost: 2 });
    const args = background(...ONE, '--rounds', '2');
    const no = await cli(args, () => Promise.resolve(false));
    expect(no.err).toContain('It stops at $2.');
    expect(no.out).toContain('Nothing was run.');
    const request = '{"base":{"backend":"mine","model":"m"},"rounds":2}';
    expect(api!.asked).toEqual([`POST /benchmark-runs/preview ${request}`]);

    const yes = await cli([...args, '--yes']);
    expect(yes.out).toContain('ai-office benchmark status');
    expect(api!.asked.at(-1)).toBe(`POST /benchmark-runs ${request}`);
  });

  it('only says what it takes with --dry-run', async () => {
    await daemon();
    const { out } = await cli(
      background(
        '--dry-run',
        ...['--against', 'before', '--swap', 'coder=big', '--backend', 'mine']
      )
    );
    expect(out).toContain('It takes long.');
    expect(out).toContain('Slower.');
    expect(api!.asked).toEqual([
      'POST /benchmark-runs/preview {"swap":{"position":"coder","model":"big","backend":"mine","against":"before"}}',
    ]);
  });

  it.each([
    [['--url', 'http://x/v1', '--keep'], /can't do that with --url, --keep/],
    [['--base', '--model', 'm'], /--backend/],
    [['--base', '--backend', 'mine'], /--model/],
    [['--swap', 'coder=big', '--backend', 'mine'], /go together/],
  ])('refuses %j before it asks the daemon', async (args, reason) => {
    await daemon();
    const { code, err } = await cli(background(...args));
    expect(code).toBe(EXIT.usage);
    expect(err).toMatch(reason);
    expect(api!.asked).toEqual([]);
  });

  it('tells how far the runs are', async () => {
    const ended = { ...own, id: 'two', state: 'ended', problem: 'No credit' };
    delete (ended as { now?: unknown }).now;
    await daemon({ items: [own, ended], failed: 'no container' });
    const { out } = await cli(['status']);
    expect(out).toContain('The last one did not start: no container');
    expect(out).toMatch(/one +running +1\/4 +\$0\.50 +hours, round 2/);
    expect(out).toMatch(/two +ended early/);

    const { out: last } = await cli(['status', 'two']);
    expect(last).toContain('Haiku, round 1 …');
    expect(last).toContain('No credit');
    expect(last).toContain('ai-office benchmark run --resume two');
    expect((await cli(['status', 'three'])).err).toContain('three');
  });

  it('says so when there are no runs, or one is starting', async () => {
    await daemon();
    expect((await cli(['status'])).out).toContain('No runs');
    expect((await cli(['stop'])).out).toContain('No benchmark is running');
    await api!.close();
    await daemon({ items: [], starting: true });
    expect((await cli(['status'])).out).toContain('A run is starting.');
    expect((await cli(['stop'])).out).toContain('It is stopping.');
    expect(api!.asked.at(-1)).toBe('POST /benchmark-runs/stop {}');
  });

  it('stops the one that runs, and asks which when there are more', async () => {
    await daemon({ items: [own] });
    expect((await cli(['stop'])).out).toContain('--resume one');
    expect(api!.asked.at(-1)).toBe('POST /benchmark-runs/stop {"id":"one"}');
    await api!.close();
    await daemon({ items: [own, { ...own, id: 'two' }] });
    expect((await cli(['stop'])).err).toContain('Say which: one, two');
  });
});

describe('a model of a backend of your own', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-backend-'));
    fs.mkdirSync(path.join(home, 'config'));
    fs.writeFileSync(
      path.join(home, 'config/backends.yaml'),
      yaml.stringify({
        backends: {
          mine: { type: 'openai-compatible', url: 'http://127.0.0.1:1/v1' },
          paid: {
            type: 'openai',
            pricing: { known: { input_per_mtok: 1, output_per_mtok: 2 } },
          },
        },
      })
    );
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
  const dry = (...args: string[]) =>
    runCli(
      ['benchmark', 'run', '--base', '--tests', 'haiku', '--dry-run', ...args],
      { home, env: {} }
    );

  it('has its address and prices, and warns when your office uses it too', async () => {
    const mine = await dry('--backend', 'mine', '--model', 'm', '--json');
    expect(JSON.parse(mine.out)).toMatchObject({
      what: 'm: 1 test, 1 time.',
      notes: [expect.stringContaining('as its backend "mine"')],
    });
    const paid = await dry(
      ...['--backend', 'paid', '--model', 'known', '--max-cost', '3', '--json']
    );
    expect(JSON.parse(paid.out)).toMatchObject({ maxCost: 3, notes: [] });
    expect(fs.existsSync(path.join(home, 'benchmarks'))).toBe(false);
  });

  it.each([
    [['--backend', 'gone', '--model', 'm'], 'It has: mine, paid'],
    [['--backend', 'constructor', '--model', 'm'], 'has no backend'],
    [['--backend', 'paid', '--model', 'other'], 'The price of other'],
    [
      ['--backend', 'mine', '--model', 'm', '--url', 'http://x'],
      'leave out --provider',
    ],
  ])('refuses %j', async (args, reason) => {
    expect((await dry(...args)).err).toContain(reason);
  });
});
