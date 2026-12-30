import type { ApiClient, Benchmark, BenchmarkShare } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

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
      perRound: [5, 4, 4].map((checksPassed, i) => ({
        completed: i > 0,
        checksPassed,
        checksTotal: 5,
        seconds: 7500,
        toolCalls: 7,
        toolCallsFailed: 1,
      })),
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
type Shared = Awaited<ReturnType<ApiClient['getBenchmarks']>>['shared'];
let shared: Shared = { enabled: true, newer: 0 };
const share: BenchmarkShare = {
  id: 'mine',
  fileName: 'mine.json',
  content: '{ "id": "mine" }\n',
  positions: ['billing-expert'],
  texts: ['A dragon counts', 'A dragon counts'],
  newFileUrl: 'https://github.com/new?filename=mine.json',
  formUrl: 'https://github.com/form',
};
let runs: Awaited<ReturnType<ApiClient['getBenchmarkRuns']>> = { items: [], starting: false };
const preview = { what: 'm: 1 test, 1 time.', uses: 'It can use m.', time: 'It takes long.', cost: 'It stops.', maxCost: 2, notes: ['Slower.'] };
const api = {
  getBenchmarkComparisons: vi.fn(async () => ({ models: [], tests: [], judged: [] })),
  getBenchmarkRuns: vi.fn(async () => runs),
  postBenchmarkRunsPreview: vi.fn(async () => preview),
  postBenchmarkRuns: vi.fn(async () => ({ starting: true })),
  postBenchmarkRunsStop: vi.fn(async () => ({ stopping: true })),
  getBackends: vi.fn(async () => ({ items: [{ id: 'cloud' }] })),
  getBackendsByIdModels: vi.fn(async () => ({ items: [{ id: 'large' }] })),
  getBenchmarksByIdShare: vi.fn(async () => share),
  getBenchmarks: vi.fn(async () => ({ items: results, invalid, shared })),
  patchSettings: vi.fn(async (patch: { benchmarks: { shared: boolean } }) => {
    shared = { enabled: patch.benchmarks.shared, newer: 0 };
  }),
};
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: (e: unknown) => String(e) }));
const { default: BenchmarksView } = await import('@/views/BenchmarksView.vue');

let unmount = () => {};
afterEach(() => {
  unmount();
  runs = { items: [], starting: false };
  invalid = [];
  shared = { enabled: true, newer: 0 };
});
/** The page at an address, such as `?test=haiku`. */
async function open(query = '') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/benchmarks', component: BenchmarksView }],
  });
  await router.push(`/benchmarks${query}`);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = mount(BenchmarksView, { global: { plugins: [router, [VueQueryPlugin, { queryClient }]] } });
  unmount = () => view.unmount();
  await flushPromises();
  return Object.assign(view, { address: () => router.currentRoute.value.fullPath });
}

describe('the benchmarks page', () => {
  it('shows your own results beside the published ones, the best first', async () => {
    results = [
      result('a', { hardware: 'RTX 3060', tests: [{ ...result('a').tests[0]!, checksPassed: 5 }] }),
      result('b', { source: 'own', startedAt: '2026-12-26T10:00:00.000Z', runs: 'hosted', server: 'Anthropic' }),
    ];
    const view = await open('?test=haiku');

    const rows = view.findAll('tbody tr').map(row => row.text());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/model-b.*Yours.*Anthropic.*2\/3.*13\/15.*2 h 5 min/s);
    expect(rows[1]).toContain('RTX 3060');
    expect(rows[1]).not.toContain('Yours');
    expect(view.text()).not.toContain('Nobody has published');
  });

  it('opens a row to what did not pass and what the model wrote', async () => {
    results = [result('a')];
    const view = await open('?test=haiku');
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
    const view = await open('?test=haiku');
    await view.get('button[aria-expanded]').trigger('click');

    const [ceo, coder] = view.findAll('.positions tbody tr').map(row => row.text());
    expect(ceo).toContain('3/20: read_file 3/5');
    expect(ceo).not.toMatch(/model-a|Changed/);
    expect(coder).toMatch(/coder.*other.*Changed template/s);
  });

  it('shows a swap beside its base run', async () => {
    const base = result('a');
    const beside = { rounds: 2, completed: 1, checksPassed: 7, checksTotal: 10 };
    const swap = { position: 'writer', model: 'model-b' };
    results = [
      { ...result('b'), swap: { ...swap, against: 'a' }, tests: [{ ...base.tests[0]!, base: beside }] },
      { ...result('c'), swap: { ...swap, against: 'gone' } },
      base,
    ];
    const view = await open('?test=haiku&more=swaps');

    const swapped = view.findAll('button[aria-expanded]').slice(0, 2);
    expect(swapped[0]!.text()).toContain('with model-b as writer');
    for (const button of swapped) await button.trigger('click');
    const [known, gone] = view.findAll('.more').map(row => row.text());
    // Of the rounds with the same team, not of all
    expect(known).toMatch(/base run passed 7 of 10 checks and completed\s+1 of 2/);
    expect(known).toMatch(/other hardware, so the times don't compare/);
    expect(gone).toMatch(/gone, of which there is no round/);
  });

  it('names an own office as one, and leaves it and swaps out of the graph of all tests', async () => {
    results = [{ ...result('mine'), own: true, model: 'model-a, model-b' }, result('base')];
    const view = await open('?more=offices');

    expect(view.findAll('.chart .name')).toHaveLength(1);
    expect(view.findAll('tbody .mono').map(model => model.text())).toEqual([
      'own office (model-a, model-b)',
      'model-base',
    ]);
  });

  it('keeps results of other tests apart, and says that there are none of these', async () => {
    results = [before('old')];
    invalid = [{ file: 'x.json', error: 'broken' }];
    const view = await open('?more=earlier');

    expect(view.text()).toContain('Nobody has published');
    expect(view.text()).toContain('Earlier numbers');
    expect(view.text()).toContain("don't compare these");
    expect(view.text()).toContain('x.json is not a valid result: broken');
  });

  it('says that results of a newer office need an update', async () => {
    const newer = result('b');
    results = [result('a'), { ...newer, tests: newer.tests.map(t => ({ ...t, version: 2, era: 'newer' })) }];
    invalid = [];
    const view = await open('?more=earlier');

    expect(view.findAll('section h2').map(h => h.text()).slice(0, 2)).toEqual([
      'All tests together',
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

  it('says where the shared results are from, and switches them off', async () => {
    results = [result('a')];
    shared = { enabled: true, newer: 2, checkedAt: '2026-12-29T10:00:00.000Z', error: 'no network' };
    const view = await open();
    const text = view.get('.shared').text();
    expect(text).toContain('Last checked');
    expect(text).toContain('To see all of 2 of them, update your office');
    expect(text).toContain("can't be fetched now: no network");

    await view.get('.shared input').trigger('change');
    await flushPromises();
    expect(api.patchSettings).toHaveBeenCalledWith({ benchmarks: { shared: false } });
    expect((view.get('.shared input').element as HTMLInputElement).checked).toBe(false);
  });

  it('shares a result of yours only once you have read what gets public', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    results = [result('mine', { source: 'own' }), result('a')];
    const view = await open();
    const panel = view.get('.share');
    expect(panel.findAll('option')).toHaveLength(2);

    await panel.get('select').setValue('mine');
    await flushPromises();
    expect(panel.text()).toContain('shared by name: billing-expert');
    expect(panel.findAll('pre').map(pre => pre.text())).toEqual(['A dragon counts', '{ "id": "mine" }']);
    expect(panel.find('a').exists()).toBe(false);

    await panel.get('input[type=checkbox]').setValue(true);
    expect(panel.get('a').attributes('href')).toBe(share.newFileUrl);
    await panel.findAll('button')[0]!.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(share.content);
    expect(panel.text()).toContain('Copied');
    vi.unstubAllGlobals();
  });

  it('says what a run takes before it can be started', async () => {
    results = [result('a')];
    const view = await open();
    const panel = view.get('.runs');
    const start = () => panel.findAll('button').find(button => button.text().startsWith('Start'));

    await panel.get('form').trigger('submit');
    await flushPromises();
    const request = { tests: ['bug-fix', 'review', 'missing-fact', 'planted-orders'], rounds: 1 };
    expect(api.postBenchmarkRunsPreview).toHaveBeenLastCalledWith(request);
    expect(panel.get('.asked').text()).toContain('It takes long.');
    expect(panel.get('.asked .note').text()).toBe('Slower.');
    expect(start()!.text()).toBe('Start, for $2.00 at most');

    // It was about something else
    await panel.get('input[max="20"]').setValue(3);
    await flushPromises();
    expect(start()).toBeUndefined();
    expect(api.postBenchmarkRuns).not.toHaveBeenCalled();

    await panel.get('form').trigger('submit');
    await flushPromises();
    await start()!.trigger('click');
    await flushPromises();
    expect(api.postBenchmarkRuns).toHaveBeenCalledWith({ ...request, rounds: 3 });
  });

  it('asks for a swap of a position that took part', async () => {
    const position = { position: 'coder' } as Benchmark['tests'][0]['positions'][0];
    results = [result('a', { tests: [{ ...result('a').tests[0]!, positions: [position] }] }), result('no-positions')];
    const view = await open();
    const panel = view.get('.runs');
    await panel.get('input[value=swap]').setValue(true);
    const [against, own, backend] = panel.findAll('select');
    expect(against!.findAll('option')).toHaveLength(2);
    expect(panel.get('button[type=submit]').attributes('disabled')).toBeDefined();
    await against!.setValue('a');
    await own!.setValue('coder');
    await backend!.setValue('cloud');
    await flushPromises();
    await panel.findAll('select')[3]!.setValue('large');
    await panel.findAll('select')[4]!.setValue('full');
    await panel.get('form').trigger('submit');
    await flushPromises();
    expect(api.postBenchmarkRunsPreview).toHaveBeenLastCalledWith({
      swap: { backend: 'cloud', model: 'large', against: 'a', position: 'coder' },
      rounds: 1,
    });
  });

  it('follows a run, stops it, and goes on with one that ended', async () => {
    results = [result('a')];
    const own = { id: 'r', startedAt: '2026-12-29T10:00:00.000Z', projects: 4, done: 1, cost: 0.5, maxCost: 1, lines: [], model: 'm' };
    runs = { starting: false, items: [{ ...own, state: 'running', now: { test: 'hours', round: 2, since: own.startedAt } }] };
    let view = await open();
    expect(view.get('.run').text()).toMatch(/1 of 4 done, \$0\.50 so far of \$1\.00 at most/);
    expect(view.get('.run').text()).toContain('At work on Script and report, round 2');
    expect(view.find('.runs form').exists()).toBe(false);
    await view.get('.run button').trigger('click');
    expect(api.postBenchmarkRunsStop).toHaveBeenCalledWith({ id: 'r' });
    unmount();

    runs = { starting: false, failed: 'no container', items: [{ ...own, state: 'ended', problem: 'Stopped at its limit' }] };
    view = await open();
    expect(view.get('.runs').text()).toContain('It could not start: no container');
    expect(view.get('.run').text()).toContain('Stopped at its limit');
    await view.get('.limit').setValue(3);
    await view.get('.run button').trigger('click');
    await flushPromises();
    expect(api.postBenchmarkRunsPreview).toHaveBeenLastCalledWith({ resume: 'r', maxCost: 3 });
  });

  it.each([
    [share, true],
    [{ ...share, formUrl: undefined }, false],
  ])('offers the form only for a result that fits in it', async (found, offered) => {
    api.getBenchmarksByIdShare.mockResolvedValueOnce(found);
    results = [result('mine', { source: 'own' })];
    const panel = (await open()).get('.share');
    await panel.get('select').setValue('mine');
    await flushPromises();
    await panel.get('input[type=checkbox]').setValue(true);
    expect(panel.text().includes('Paste it in the form')).toBe(offered);
    expect(panel.text()).toContain('--pull-request');
  });

  it('has nothing to share without a result of yours', async () => {
    results = [result('a')];
    expect((await open()).find('.share').exists()).toBe(false);
  });

  it('keeps what you choose in its address', async () => {
    results = [result('a'), result('b', { runs: 'hosted' })];
    const view = await open();
    const [test, ran] = view.findAll('select');

    await test!.setValue('haiku');
    await flushPromises();
    await ran!.setValue('hosted');
    await flushPromises();

    expect(view.address()).toBe('/benchmarks?test=haiku&runs=hosted');
    expect(view.findAll('.test-chart .name').map(name => name.text())).toEqual([expect.stringContaining('model-b')]);

    await view.findAll('button').find(button => button.text() === 'By model')!.trigger('click');
    await flushPromises();
    expect(view.address()).toBe('/benchmarks?by=model&test=haiku&runs=hosted');
  });

  it('ignores what an address can not ask for', async () => {
    results = [result('a')];
    const view = await open('?by=x&test=nothing&runs=moon&more=all&model=gone');

    expect(view.get('.controls [aria-pressed=true]').text()).toBe('By test');
    expect(view.text()).toContain('All tests together');
  });

  it('offers only the filters that add something, and hides what they would add', async () => {
    results = [result('a')];
    expect((await open()).findAll('.controls input')).toHaveLength(0);
    unmount();

    const newer = { model: 'model-a', startedAt: '2026-12-28T10:00:00.000Z', officeVersion: '0.6.0' };
    results = [result('a'), result('a2', newer), result('b', { swap: { position: 'writer', model: 'x', against: 'a' } })];
    const view = await open('?test=haiku');
    const names = () => view.findAll('.test-chart .name').map(name => name.text());
    expect(names()).toEqual([expect.stringContaining('0.6.0')]);
    expect(view.findAll('.check').map(label => label.text())).toEqual(['Swaps', 'Earlier results']);

    for (const box of view.findAll('.controls input')) {
      await box.setValue(true);
      await flushPromises();
    }
    expect(names()).toHaveLength(3);
  });

  it('keeps an earlier result that did a test the newer one did not', async () => {
    const haiku = result('a').tests[0]!;
    results = [
      result('a', { tests: [haiku, { ...haiku, test: 'website' }] }),
      result('quick', { model: 'model-a', startedAt: '2026-12-28T10:00:00.000Z' }),
    ];
    expect((await open()).findAll('.chart .name')).toHaveLength(2);
  });

  it('keeps an earlier result of more rounds than the newer one', async () => {
    const haiku = result('a').tests[0]!;
    const newer = { model: 'model-a', startedAt: '2026-12-28T10:00:00.000Z' };
    results = [result('a'), result('short', { ...newer, tests: [{ ...haiku, rounds: 1 }] })];
    expect((await open('?test=haiku')).findAll('.test-chart .name')).toHaveLength(2);
  });

  it('shows the result of your own office from the start, and those of others with a filter', async () => {
    results = [
      result('mine', { own: true, source: 'own', model: 'model-m' }),
      result('theirs', { own: true, model: 'model-t' }),
    ];
    const view = await open('?test=haiku');
    const names = () => view.findAll('.test-chart .name').map(name => name.text());
    expect(names()).toEqual([expect.stringMatching(/own office \(model-m\).*Yours/)]);

    await view.get('input[type=checkbox]').setValue(true);
    await flushPromises();
    expect(names()).toHaveLength(2);
  });

  it('works with an office of before 0.6.0, which does not tell the rounds', async () => {
    results = [result('a', { tests: [{ ...result('a').tests[0]!, perRound: undefined as never }] })];
    const view = await open('?test=haiku');
    expect(view.get('.test-chart .round-bar').text()).toBe('13/15');
    expect(view.findAll('.mark')).toHaveLength(0);
    unmount();
    expect((await open('?by=model')).get('.models tbody td').text()).toBe('13/15');
  });

  it('marks each round where they differ', async () => {
    results = [result('a')];
    const view = await open('?test=haiku');

    const [checks, time] = view.findAll('.test-chart .round-bar');
    expect(checks!.findAll('.mark').map(mark => mark.attributes('style'))).toEqual([
      'left: 100%;',
      'left: 80%;',
      'left: 80%;',
    ]);
    expect(checks!.text()).toBe('13/15');
    expect(time!.findAll('.mark')).toHaveLength(0);
  });

  describe('by model', () => {
    const haiku = result('a').tests[0]!;
    const cells = (view: Awaited<ReturnType<typeof open>>) =>
      view.findAll('.models tbody tr').map(row => row.findAll('td').map(cell => cell.text()));

    it('puts the three best beside each other, in each test', async () => {
      results = ['a', 'b', 'c', 'd'].map((id, i) => result(id, { tests: [{ ...haiku, checksPassed: 12 + i }] }));
      results[3]!.tests.push({ ...haiku, test: 'website' });
      const view = await open('?by=model');

      expect(cells(view)).toEqual([
        ['15/15', '14/15', '13/15'],
        ['13/15', 'not done', 'not done'],
      ]);
      // The website test would favor those that skipped it
      expect(view.get('.models tfoot').text()).toContain('1 test that all did');
      expect(view.get('.models tfoot td').text()).toContain('15 of 15 checks');
    });

    it('compares those you choose, in that order, and keeps at least one', async () => {
      results = [result('a'), result('b')];
      const view = await open('?by=model&model=b');
      const choices = () => view.findAll('.choice');
      expect(choices().map(choice => choice.attributes('aria-pressed'))).toEqual(['false', 'true']);
      expect(choices()[1]!.attributes('disabled')).toBeDefined();

      await choices()[0]!.trigger('click');
      await flushPromises();
      expect(view.address()).toBe('/benchmarks?by=model&model=b&model=a');
      expect(view.findAll('.models thead .model').map(model => model.text())).toEqual(['model-b', 'model-a']);
    });

    it('says what a swap changed, or how to make one', async () => {
      results = [result('a')];
      expect((await open('?by=model')).text()).toContain('benchmark run --against a --swap');
      unmount();

      const base = { rounds: 3, completed: 1, checksPassed: 7, checksTotal: 15 };
      results = [
        result('a'),
        // One test without a round of the same team, which tells nothing
        result('b', {
          model: 'model-a',
          swap: { position: 'writer', model: 'model-x', against: 'a' },
          tests: [{ ...haiku, base }, { ...haiku, test: 'website', checksPassed: 1 }],
        }),
      ];
      const view = await open('?by=model');
      expect(view.findAll('.choice')).toHaveLength(1);
      expect(view.findAll('.swaps tbody td').map(cell => cell.text()).slice(0, 8)).toEqual([
        'writer',
        'model-x',
        'model-a',
        '1',
        '13/15',
        '7/15',
        '2 h 5 min',
        'other hardware',
      ]);
    });
  });
});
