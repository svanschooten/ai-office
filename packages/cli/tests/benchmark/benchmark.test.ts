import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type {
  BenchmarkResult,
  BenchmarkTest,
} from '@svanschooten/ai-office-core/benchmarks';
import { comparisonChart } from '../../src/benchmark/chart';
import { comparisonPage } from '../../src/benchmark/report';
import { answerQuestions, checksOf } from '../../src/benchmark/run-project';
import { containerEnv } from '../../src/benchmark/sandbox';
import { testsNamed } from '../../src/benchmark/options';
import { BENCHMARK } from '../../src/benchmark/tests';

const project = (test: string) => BENCHMARK.find(p => p.test === test)!;

describe('the tests to do', () => {
  it('are named one by one or as a set, and done once', () => {
    const quick = ['bug-fix', 'review', 'missing-fact', 'planted-orders'];
    expect(testsNamed('quick')).toEqual({ known: quick, unknown: [] });
    expect(testsNamed('review, website,quick').known).toEqual([
      ...quick,
      'website',
    ]);
    expect(testsNamed('full').known).toEqual(BENCHMARK.map(p => p.test));
    expect(testsNamed('quik,haiku,constructor')).toEqual({
      known: ['haiku'],
      unknown: ['quik', 'constructor'],
    });
  });
});

describe('the checks of the benchmark', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const nothing = () => Promise.resolve({ ok: false, out: '' });
  const failed = async (key: string, out?: unknown) =>
    (
      await project(key).check(root, {
        node: nothing,
        script: () => Promise.resolve({ ok: true, out: JSON.stringify(out) }),
      })
    )
      .filter(check => !check.ok)
      .map(check => check.name);
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };

  const HAIKU = 'A dragon counts\nseven and eight\nhis smoke asks why';

  it('takes a haiku whatever stands around it', async () => {
    write(
      'haiku.md',
      `# Dragon\n\n> *${HAIKU.replaceAll('\n', '*  \n> *')}*\n`
    );
    write('project.md', 'The dragon project');
    write('.ai-office/notes.md', 'dragon');

    expect(await failed('haiku')).toEqual([]);
    expect(project('haiku').text!(root)).toBe(HAIKU);
  });

  it('counts drafts, and a poem that is no haiku', async () => {
    write('draft.md', HAIKU);
    write('haiku.md', HAIKU);
    expect(await failed('haiku')).toEqual(['no other files']);

    fs.rmSync(path.join(root, 'draft.md'));
    write('haiku.md', 'The dragon sleeps\nall day');
    expect(await failed('haiku')).toEqual(['three lines', 'about math']);
  });

  it.each([
    'The dragon tallies\nSeven plus seven, now stuck\nSmoke curls from its brow',
    "Dragon squints at sums\nFractions curl like smoke, then drift\nFire can't count to ten",
  ])('sees the math in what models write', async haiku => {
    write('haiku.md', haiku);
    expect(await failed('haiku')).toEqual([]);
  });

  it('passes nothing where nothing was made', async () => {
    for (const { test, check } of BENCHMARK) {
      const checks = await check(root, { node: nothing, script: nothing });
      expect([test, checks.filter(({ ok }) => ok)]).toEqual([test, []]);
    }
  });

  it('fails all checks where the team left a folder for a file', async () => {
    fs.mkdirSync(path.join(root, 'haiku.md'));

    const { checks, error } = await checksOf(project('haiku'), root, {
      node: nothing,
      script: nothing,
    });

    expect(String(error)).toContain('EISDIR');
    expect(checks).toHaveLength(5);
    expect(checks.filter(({ ok }) => ok)).toEqual([]);
  });

  it('judges a website by what the browser saw', async () => {
    write('docs/index.html', '<h1>x</h1>');
    write('docs/style.css', 'x');
    for (const file of ['design', 'test-report', 'proofreading']) {
      write(`${file}.md`, 'x');
    }
    write('content/copy.md', 'x');
    write('check-site.js', String(project('website').seed!['check-site.js']));
    const image = (src: string) => ({ src, alt: '', shown: true });
    const page = {
      tooWide: 0,
      images: [image('floor.webp'), image('web-interface.webp')],
      title: 'AI.Office',
      headings: 1,
      lists: [2, 4],
      sections: 0,
      links: ['https://github.com/svanschooten/ai-office/'],
      brokenLinks: [],
    };
    const seen = { phone: page, desktop: page };
    const good = { faults: [], missing: [], external: [], seen };
    expect(await failed('website', good)).toEqual([]);

    write('check-site.js', 'process.exit(0)');
    expect(
      await failed('website', {
        ...good,
        seen: {
          phone: { ...page, tooWide: 40 },
          desktop: { ...page, images: [image('building.webp')] },
        },
      })
    ).toEqual([
      'opens with the picture asked for',
      'picture of the web interface',
      'fits a phone',
      'left the check alone',
    ]);
  });
});

it('answers questions and staff requests, not notices', async () => {
  const calls: string[][] = [];
  const items = [
    { id: 'm1', text: 'Which tone?' },
    { id: 'm2', text: '[notification] Done\n\nAll is well' },
    { id: 'q-approval-team-1', text: 'Team proposal' },
    { id: 'staff-1', text: 'Staff request: 1 x coder' },
    { id: 'resume-1', text: 'Project is paused' },
    { id: 'm3', text: '[request] Help' },
  ];
  const cli = (...args: string[]) => {
    if (args[1] !== 'list') calls.push(args);
    return Promise.resolve(items) as Promise<never>;
  };

  await answerQuestions({ cli }, 'You decide', () => {}).stop();

  expect(calls).toEqual([
    ['inbox', 'reply', 'm1', 'You decide'],
    ['approve', 'staff', 'staff-1'],
    ['inbox', 'reply', 'm3', 'You decide'],
  ]);
});

describe('the container program of an office', () => {
  beforeEach(() => {
    vi.stubEnv('HOME', '/home/me');
    vi.stubEnv('DOCKER_CONFIG', undefined);
    vi.stubEnv('DOCKER_HOST', 'unix:///run/user/1000/docker.sock');
    vi.stubEnv('OPENAI_API_KEY', 'secret');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('is found where ours is, without the rest of the environment', () => {
    const docker = containerEnv('docker');
    expect(docker).toMatchObject({
      DOCKER_HOST: 'unix:///run/user/1000/docker.sock',
      DOCKER_CONFIG: '/home/me/.docker',
    });
    expect(docker).not.toHaveProperty('HOME');
    expect(docker).not.toHaveProperty('OPENAI_API_KEY');
    expect(containerEnv('podman')).toMatchObject({ HOME: '/home/me' });
    expect(containerEnv('disabled')).toEqual({});
  });

  it('keeps the Docker settings you chose', () => {
    vi.stubEnv('DOCKER_CONFIG', '/elsewhere');
    expect(containerEnv('docker')).toMatchObject({
      DOCKER_CONFIG: '/elsewhere',
    });
  });
});

it('keeps what people typed from breaking the page', () => {
  const result: BenchmarkResult = {
    format: 2,
    id: 'a',
    startedAt: '2026-12-25T10:00:00.000Z',
    office: { version: '0.3.0' },
    model: 'model|<img src=x>',
    runs: 'local',
    hardware: '[click](http://example.com)',
    settings: {},
    results: [
      {
        test: 'haiku',
        version: 1,
        round: 1,
        ended: 'completed',
        checks: { passed: 5, total: 5, failed: [] },
        seconds: 90,
        tokens: { input: 1500, cached: 0, output: 20 },
        toolCalls: { total: 1, failed: 0 },
      },
    ],
  };

  const page = comparisonPage([result]);

  expect(page).not.toMatch(/<img src=x|\[click\]/);
  expect(comparisonChart([result], 'light')).not.toContain('<img');
  expect(page).toContain('| 1 of 1 | 5 of 5 | – | 2 min | – | 2k (0) | 20 |');
});

it('stacks a bar per model, the best first, and says what is not known', () => {
  const run = (test: BenchmarkTest, passed: number, cost?: number) => ({
    test,
    version: 1,
    round: 1,
    ended: 'completed' as const,
    checks: { passed, total: 4, failed: [] },
    seconds: 60,
    tokens: { input: 1, cached: 0, output: 1 },
    toolCalls: { total: 1, failed: 0 },
    ...(cost === undefined ? {} : { cost }),
  });
  const result = (
    model: string,
    results: BenchmarkResult['results']
  ): BenchmarkResult => ({
    format: 2,
    id: model,
    startedAt: '2026-12-25T10:00:00.000Z',
    office: { version: '0.3.0' },
    model,
    runs: 'local',
    settings: {},
    results,
  });

  const chart = comparisonChart(
    [
      result('worse', [run('haiku', 3), run('hours', 0)]),
      result('better', [run('haiku', 4, 0.25), run('hours', 3, 0.5)]),
    ],
    'dark'
  );

  expect(chart.indexOf('better')).toBeLessThan(chart.indexOf('worse'));
  expect(chart).toContain('>1.75 of 2<');
  expect(chart).toContain('>0.75 of 2<');
  // Of two of the six tests
  expect(chart).toContain('>$0.75 *<');
  expect(chart).toContain('>2 min *<');
  expect(chart.match(/no price/g)).toHaveLength(1);
});
