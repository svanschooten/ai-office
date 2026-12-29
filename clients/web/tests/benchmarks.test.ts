import type { Benchmark } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

const result = (id: string, more: Partial<Benchmark> = {}): Benchmark => ({
  id,
  source: 'published',
  startedAt: '2026-12-25T10:00:00.000Z',
  officeVersion: '0.3.0',
  model: `model-${id}`,
  runs: 'local',
  tests: [
    {
      test: 'haiku',
      version: 1,
      era: 'current',
      rounds: 3,
      completed: 2,
      checksPassed: 13,
      checksTotal: 15,
      failedChecks: [{ name: 'three lines', times: 2 }],
      seconds: 7500,
      inputTokens: 1000,
      cachedTokens: 0,
      outputTokens: 200,
      toolCalls: 20,
      toolCallsFailed: 3,
      texts: ['A dragon counts\nto four'],
      positions: [],
    },
  ],
  ...more,
});

/** The same, from before the benchmark. */
const before = (id: string): Benchmark => {
  const now = result(id);
  return { ...now, tests: now.tests.map(t => ({ ...t, version: 0, era: 'before' })) };
};

let results: Benchmark[];
let invalid: { file: string; error: string }[] = [];
const api = {
  getBenchmarks: vi.fn(async () => ({ items: results, invalid })),
};
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: (e: unknown) => String(e) }));
const { default: BenchmarksView } = await import('@/views/BenchmarksView.vue');

let unmount = () => {};
afterEach(() => {
  unmount();
  invalid = [];
});
async function open() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = mount(BenchmarksView, { global: { plugins: [[VueQueryPlugin, { queryClient }]] } });
  unmount = () => view.unmount();
  await flushPromises();
  return view;
}

describe('the benchmarks page', () => {
  it('shows your own results beside the published ones, newest first', async () => {
    results = [
      result('a', { hardware: 'RTX 3060' }),
      result('b', { source: 'own', startedAt: '2026-12-26T10:00:00.000Z', runs: 'hosted', server: 'Anthropic' }),
    ];
    const view = await open();

    const rows = view.findAll('tbody tr').map(row => row.text());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/model-b.*Yours.*Anthropic.*2\/3.*13\/15.*2 h 5 min/s);
    expect(rows[1]).toContain('RTX 3060');
    expect(rows[1]).not.toContain('Yours');
    expect(view.text()).not.toContain('Nobody has published');
  });

  it('opens a row to what did not pass and what the model wrote', async () => {
    results = [result('a')];
    const view = await open();
    expect(view.text()).not.toContain('three lines');

    const button = view.get('button[aria-expanded]');
    await button.trigger('click');

    expect(button.attributes('aria-expanded')).toBe('true');
    expect(view.text()).toContain('three lines (2×)');
    expect(view.text()).toContain('3 of 20 tool calls failed');
    expect(view.get('blockquote').text()).toBe('A dragon counts\nto four');
  });

  it('says what each position did, and which had another model', async () => {
    const own = {
      template: 'shipped' as const,
      rounds: 3,
      modelSeconds: 90,
      inputTokens: 9000,
      cachedTokens: 0,
      outputTokens: 100,
      turns: 7,
      turnsCutShort: 2,
      toolCalls: 20,
      toolCallsFailed: 3,
      failedTools: [{ tool: 'read_file', total: 5, failed: 3 }],
      tasksDone: 3,
      tasksSentBack: 1,
      tasksBlocked: 0,
    };
    const base = result('a');
    results = [
      {
        ...base,
        tests: [
          {
            ...base.tests[0]!,
            positions: [
              { ...own, position: 'ceo', model: 'model-a' },
              { ...own, position: 'coder', model: 'other', template: 'changed' },
            ],
          },
        ],
      },
    ];
    const view = await open();
    await view.get('button[aria-expanded]').trigger('click');

    const [ceo, coder] = view.findAll('.positions tbody tr').map(row => row.text());
    expect(ceo).toContain('3/20: read_file 3/5');
    expect(ceo).not.toMatch(/model-a|Changed/);
    expect(coder).toMatch(/coder.*other.*Changed template/s);
  });

  it('shows a swap beside its base run, and not in the graph', async () => {
    const base = result('a');
    const measured = {
      position: 'ceo',
      rounds: 1,
      modelSeconds: 1,
      inputTokens: 1,
      cachedTokens: 0,
      outputTokens: 1,
      turns: 1,
      turnsCutShort: 0,
      toolCalls: 0,
      toolCallsFailed: 0,
      failedTools: [],
      tasksDone: 0,
      tasksSentBack: 0,
      tasksBlocked: 0,
    };
    base.tests[0]!.positions.push(measured);
    const swap = { position: 'writer', model: 'model-b' };
    results = [
      { ...result('b'), swap: { ...swap, against: 'a' } },
      { ...result('c'), swap: { ...swap, against: 'gone' } },
      base,
    ];
    const view = await open();

    expect(view.findAll('.chart .name')).toHaveLength(1);
    const swapped = view.findAll('button[aria-expanded]').slice(0, 2);
    expect(swapped[0]!.text()).toContain('with model-b as writer');
    for (const button of swapped) await button.trigger('click');
    const [known, gone] = view.findAll('.more').map(row => row.text());
    expect(known).toMatch(/The\s+base run passed \d+ of \d+/);
    expect(gone).toMatch(/gone, which is not here/);
  });

  it('names an own office as one, and leaves it out of the graph', async () => {
    results = [{ ...result('mine'), own: true, model: 'model-a, model-b' }, result('base')];
    const view = await open();

    expect(view.findAll('.chart .name')).toHaveLength(1);
    expect(view.get('button[aria-expanded]').text()).toBe('own office (model-a, model-b)');
  });

  it('keeps results of other tests apart, and says that there are none of these', async () => {
    results = [before('old')];
    invalid = [{ file: 'x.json', error: 'broken' }];
    const view = await open();

    expect(view.text()).toContain('Nobody has published');
    expect(view.text()).toContain('Earlier numbers');
    expect(view.text()).toContain("don't compare these");
    expect(view.text()).toContain('x.json is not a valid result: broken');
  });

  it('says that results of a newer office need an update', async () => {
    const newer = result('b');
    results = [result('a'), { ...newer, tests: newer.tests.map(t => ({ ...t, version: 2, era: 'newer' })) }];
    invalid = [];
    const view = await open();

    expect(view.findAll('section h2').map(h => h.text()).slice(0, 2)).toEqual([
      'Results',
      'Newer versions of the tests',
    ]);
    expect(view.text()).toContain('Update yours');
  });

  it('stacks each result by test in the graph, the best first', async () => {
    const haiku = result('a').tests[0]!;
    results = [
      result('worse', { tests: [{ ...haiku, checksPassed: 5 }] }),
      result('better', {
        tests: [
          { ...haiku, checksPassed: 15, cost: 0.25 },
          { ...haiku, test: 'website', checksPassed: 9, checksTotal: 12, cost: 0.5 },
        ],
      }),
      before('old'),
    ];
    const view = await open();

    const bars = view.findAll('.chart [role=img]').map(bar => bar.attributes('aria-label'));
    expect(bars).toHaveLength(6);
    expect(bars[0]).toBe('Checks passed: 1.75 of 2, Haiku 15 of 15 checks, Website 9 of 12 checks');
    expect(bars[2]).toMatch(/^Cost: \$0\.7500 \*,/);
    expect(view.get('.chart').text()).toContain('* Did not do every test');
    expect(bars[3]).toBe('Checks passed: 0.33 of 1, Haiku 5 of 15 checks');
    expect(bars[5]).toBe('Cost: no price');
  });
});
