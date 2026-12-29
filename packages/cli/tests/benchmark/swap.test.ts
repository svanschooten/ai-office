import type {
  BenchmarkResult,
  BenchmarkRun,
} from '@svanschooten/ai-office-core/benchmarks';
import type { TeamSlot } from '@svanschooten/ai-office-core/team-proposal';
import { comparisonPage, runReport } from '../../src/benchmark/report';
import {
  changesTo,
  type Hired,
  hiredOf,
  parseSwap,
  teamOf,
  testsOfSwap,
} from '../../src/benchmark/swap';

const slot = (slot_id: string, template_id: string): TeamSlot => ({
  slot_id,
  role: template_id === 'project-manager' ? 'project_manager' : 'worker',
  template_id,
  template_version: 'v',
  variables: {},
  backend: 'b',
  model: 'm',
  reason: '',
});

const TEAM: Hired = [
  { position: 'project-manager', count: 1 },
  { position: 'coder', count: 1 },
];

const run = (over: Partial<BenchmarkRun> = {}): BenchmarkRun => ({
  test: 'library',
  version: 1,
  round: 1,
  ended: 'completed',
  checks: { passed: 9, total: 10, failed: ['own tests pass'] },
  seconds: 60,
  tokens: { input: 1000, cached: 0, output: 100 },
  toolCalls: { total: 1, failed: 0 },
  hired: TEAM,
  ...over,
});

const base = (over: Partial<BenchmarkResult> = {}): BenchmarkResult => ({
  format: 2,
  id: 'base',
  startedAt: '2026-12-29T10:00:00.000Z',
  office: { version: '0.4.1' },
  model: 'model-a',
  runs: 'local',
  settings: {},
  results: [run()],
  ...over,
});

const CODER = { position: 'coder', model: 'model-b' };

describe('a swap of one position', () => {
  it('makes the proposed team that of the base run', () => {
    const slots = [
      slot('pm-1', 'project-manager'),
      slot('pm-2', 'project-manager'),
      slot('writer-1', 'writer'),
      slot('tester-1', 'tester'),
      slot('tester-2', 'tester'),
    ];
    expect(hiredOf(slots)).toEqual([
      { position: 'project-manager', count: 2 },
      { position: 'writer', count: 1 },
      { position: 'tester', count: 2 },
    ]);

    const changes = changesTo(slots, [
      ...TEAM,
      { position: 'tester', count: 1 },
    ]);

    // Those that make room first
    expect(changes).toMatchObject([
      { op: 'set_pm_count', count: 1 },
      { op: 'remove_slot', slot_id: 'writer-1' },
      { op: 'remove_slot', slot_id: 'tester-2' },
      { op: 'add_slot', template_id: 'coder' },
    ]);
    expect(changesTo(slots, hiredOf(slots))).toEqual([]);
  });

  it('reads the position and the model, whatever its name', () => {
    expect(parseSwap('coder=org/model:v=2')).toEqual({
      position: 'coder',
      model: 'org/model:v=2',
    });
    expect(parseSwap('coder')).toBeUndefined();
    expect(parseSwap('=model')).toBeUndefined();
    expect(parseSwap('coder=')).toBeUndefined();
  });

  it('does the tests its position takes part in', () => {
    const result = base({
      results: [
        run(),
        run({
          test: 'haiku',
          hired: [
            { position: 'project-manager', count: 1 },
            { position: 'writer', count: 1 },
          ],
        }),
        run({ test: 'hours', version: 99 }),
        run({ test: 'website', hired: undefined }),
      ],
    });

    expect(testsOfSwap(result, CODER, undefined)).toEqual(['library']);
    // Nobody hires the CEO
    expect(
      testsOfSwap(result, { ...CODER, position: 'ceo' }, undefined)
    ).toEqual(['library', 'haiku']);
    expect(() => testsOfSwap(result, CODER, ['library', 'haiku'])).toThrow(
      /of: Haiku$/
    );
    expect(() =>
      testsOfSwap(result, { ...CODER, position: 'codr' }, undefined)
    ).toThrow(/Its positions: ceo, project-manager, coder, writer/);
  });

  it('refuses what says nothing', () => {
    const swapped = base({ swap: { ...CODER, against: 'first' } });
    expect(() => testsOfSwap(swapped, CODER, undefined)).toThrow(/first/);
    expect(() =>
      testsOfSwap(base({ model: 'model-b' }), CODER, undefined)
    ).toThrow(/already/);
    expect(() =>
      testsOfSwap(
        base({ results: [run({ hired: undefined })] }),
        CODER,
        undefined
      )
    ).toThrow(/do the base run again/);
  });

  it('takes the team of the same round', () => {
    const second = [...TEAM, { position: 'tester', count: 1 }];
    const result = base({ results: [run(), run({ round: 2, hired: second })] });
    const team = (round: number) => teamOf(result, CODER, 'library', round);

    expect(team(1)).toEqual(TEAM);
    expect(team(2)).toEqual(second);
    expect(team(3)).toEqual(TEAM);

    // Not those without the position
    const without = base({
      results: [run({ hired: [TEAM[0]!] }), run({ round: 2 })],
    });
    expect(teamOf(without, CODER, 'library', 1)).toEqual(TEAM);
  });

  it('is reported beside its base run', () => {
    const swapped = base({
      id: 'swapped',
      swap: { ...CODER, against: 'base' },
      results: [run({ checks: { passed: 10, total: 10, failed: [] } })],
    });

    const report = runReport(swapped, { pictures: {}, base: base() });
    expect(report).toContain('# Benchmark: model-a, with model-b as coder');
    expect(report).toContain('| Code library | Base | 1 of 1 | 9 of 10 |');
    expect(report).toContain('| Code library | Swap | 1 of 1 | 10 of 10 |');

    // The base run had another team in a second round, without a coder
    const mixed = base({
      hardware: 'a big one',
      results: [
        run({ round: 1, hired: [TEAM[0]!, { position: 'writer', count: 1 }] }),
        run({ round: 2, hired: [...TEAM].reverse() }),
      ],
    });
    const beside = runReport(swapped, { pictures: {}, base: mixed });
    expect(beside).toContain('| Code library | Base | 1 of 1 | 9 of 10 |');
    expect(beside).toContain('so 1 is left out');
    expect(beside).toContain('the times and speeds do not compare');
    expect(report).not.toMatch(/left out|other hardware/);

    const page = comparisonPage([base(), swapped]);
    const [glance, tests] = page.split('## Test by test');
    expect(glance).not.toContain('model-b');
    expect(tests).toContain('| model-a, with model-b as coder |');
  });
});
