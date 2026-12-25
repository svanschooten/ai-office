import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BenchmarkResult } from '@ai-office/core/benchmarks';
import { comparisonPage } from './report';
import { answerQuestions } from './run-project';
import { BENCHMARK } from './tests';

const project = (key: string) => BENCHMARK.find(p => p.key === key)!;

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
    write('draft-1.md', HAIKU);
    write('draft-2.md', HAIKU);
    expect(await failed('haiku')).toEqual(['in one file, without drafts']);

    fs.rmSync(path.join(root, 'draft-1.md'));
    write('draft-2.md', 'The dragon sleeps\nall day');
    expect(await failed('haiku')).toEqual(['three lines', 'about math']);
  });

  it('passes nothing where nothing was made', async () => {
    for (const { key, check } of BENCHMARK) {
      const checks = await check(root, { node: nothing, script: nothing });
      expect([key, checks.filter(({ ok }) => ok)]).toEqual([key, []]);
    }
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

it('keeps what people typed from breaking the page', () => {
  const result: BenchmarkResult = {
    id: 'a',
    version: 1,
    startedAt: '2026-12-25T10:00:00.000Z',
    office: { version: '0.3.0' },
    model: 'model|<img src=x>',
    runs: 'local',
    hardware: '[click](http://example.com)',
    settings: {},
    results: [
      {
        test: 'haiku',
        project: 'haiku',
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

  expect(page).not.toMatch(/<img|\[click\]/);
  expect(page).toContain('| 1 of 1 | 5 of 5 | 2 min | 2k (0) | 20 |');
});
