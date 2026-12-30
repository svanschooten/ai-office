import type { BenchmarkVerdicts } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const row = { equal: 0, neither: 0 };
let verdicts: BenchmarkVerdicts;
const file = (path: string, kind: 'text' | 'picture' = 'text') => ({ path, kind, bytes: 3 });
const api = {
  getBenchmarkComparisons: vi.fn(async () => verdicts),
  postBenchmarkComparisons: vi.fn(async (): Promise<unknown> => ({
    pair: {
      id: 'p1',
      test: 'website',
      a: [file('desktop.png', 'picture'), file('copy.md')],
      b: [file('desktop.png', 'picture'), file('extra.txt')],
    },
  })),
  getBenchmarkComparisonsByIdFile: vi.fn(async (_id: string, { side, path }: { side: string; path: string }) => ({
    ...file(path, path.endsWith('.png') ? 'picture' : 'text'),
    content: `${side}-${path}`,
  })),
  postBenchmarkComparisonsByIdVerdict: vi.fn(async (_id: string, { verdict }: { verdict: string }) => {
    verdicts = {
      models: [
        { model: 'model-one', better: 1, worse: 0, ...row },
        { model: 'model-two', better: 0, worse: 1, ...row },
      ],
      tests: [{ test: 'website', judged: 1, left: 0, models: [] }],
      judged: [],
    };
    return { id: 'p1', test: 'website', verdict, judgedAt: '', a: { model: 'model-one' }, b: { model: 'model-two' } };
  }),
};
let scope = true;
vi.mock('@/api/client', () => ({ api, may: () => scope, describeError: (e: unknown) => String(e) }));
const { default: BenchmarkJudge } = await import('@/components/benchmarks/BenchmarkJudge.vue');

async function open() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = mount(BenchmarkJudge, { global: { plugins: [[VueQueryPlugin, { queryClient }]] } });
  await flushPromises();
  const press = async (name: string) => {
    await view.findAll('button').find(own => own.text() === name)!.trigger('click');
    await flushPromises();
  };
  return { view, press };
}

describe('comparing results yourself', () => {
  beforeEach(() => {
    scope = true;
    verdicts = { models: [], tests: [{ test: 'website', judged: 0, left: 2, models: [] }], judged: [] };
  });

  it('names the models only once you have chosen', async () => {
    const { view, press } = await open();
    await press('Show me two');
    expect(view.findAll('img').map(own => own.attributes('src'))).toEqual([
      'data:image/png;base64,a-desktop.png',
      'data:image/png;base64,b-desktop.png',
    ]);
    expect(view.text()).not.toContain('model-');

    await press('A is better');
    expect(api.postBenchmarkComparisonsByIdVerdict).toHaveBeenCalledWith('p1', { verdict: 'a' });
    expect(view.get('[role=status]').text()).toContain('A is model-one, B is model-two');
    expect(view.findAll('tbody tr').map(own => own.text())).toEqual(['model-one1000', 'model-two0010']);
  });

  it('shows a file that only one of them made', async () => {
    const { view, press } = await open();
    await press('Show me two');
    await press('extra.txt');
    const [a, b] = view.findAll('article');
    expect(a!.text()).toContain("didn't make this file");
    expect(b!.get('pre').text()).toBe('b-extra.txt');
  });

  it('says when nothing is left, and only shows the tally to who may not judge', async () => {
    api.postBenchmarkComparisons.mockResolvedValueOnce({});
    const { view, press } = await open();
    await press('Show me two');
    expect(view.text()).toContain('Nothing left to compare');

    scope = false;
    expect((await open()).view.text()).not.toContain('Show me two');
  });
});
