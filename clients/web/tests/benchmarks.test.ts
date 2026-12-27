import type { Benchmark } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

const result = (id: string, more: Partial<Benchmark> = {}): Benchmark => ({
  id,
  source: 'published',
  version: 1,
  startedAt: '2026-12-25T10:00:00.000Z',
  officeVersion: '0.3.0',
  model: `model-${id}`,
  runs: 'local',
  tests: [
    {
      test: 'haiku',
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
    },
  ],
  ...more,
});

let results: Benchmark[];
let invalid: { file: string; error: string }[] = [];
const api = {
  getBenchmarks: vi.fn(async () => ({ items: results, currentVersion: 1, invalid })),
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

  it('keeps results of other tests apart, and says that there are none of these', async () => {
    results = [result('old', { version: 0 })];
    invalid = [{ file: 'x.json', error: 'broken' }];
    const view = await open();

    expect(view.text()).toContain('Nobody has published');
    expect(view.text()).toContain('Earlier numbers');
    expect(view.text()).toContain("don't compare these");
    expect(view.text()).toContain('x.json is not a valid result: broken');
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
      result('old', { version: 0 }),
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
