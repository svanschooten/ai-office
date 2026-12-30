import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, type Ref } from 'vue';

type Options = { signal?: AbortSignal; onVersion?: (tag: string) => void; timeoutMs?: number };
type Call = { method: string; args: unknown[]; options: Options };

const calls: Call[] = [];
/** What each method answers; those with a version tell `v1`. */
let answers: Record<string, unknown>;
const api = new Proxy({} as Record<string, (...args: unknown[]) => Promise<unknown>>, {
  get:
    (_target, method: string) =>
    async (...args: unknown[]) => {
      const options = args.at(-1) as Options;
      calls.push({ method, args: args.slice(0, -1), options });
      if (!(method in answers)) throw new Error(`${method} is not set up in this test`);
      options.onVersion?.('v1');
      return answers[method];
    },
});
vi.mock('@/api/client', () => ({ api }));
const settings = await import('@/api/settings');

let unmount = () => {};
beforeEach(() => {
  calls.length = 0;
  answers = {};
});
afterEach(() => unmount());

type Query = { data: Ref<unknown>; refetch: () => Promise<unknown> };

function use(query: () => unknown): Query {
  let made!: Query;
  const wrapper = mount(
    defineComponent({
      setup() {
        made = query() as Query;
        return () => h('div');
      },
    }),
    {
      global: {
        plugins: [
          [
            VueQueryPlugin,
            { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
          ],
        ],
      },
    }
  );
  unmount = () => wrapper.unmount();
  return made;
}

const names = { names: ['Ada'] };
const item = { id: 'x' };
it.each([
  ['the backends', 'getBackends', () => settings.useBackends(), { items: [item] }, [item]],
  ['the providers', 'getProviders', () => settings.useProviders(), { items: [item] }, [item]],
  ['the playbooks', 'getPlaybooks', () => settings.usePlaybooks(), { items: [item] }, [item]],
  ['a playbook', 'getPlaybooksById', () => settings.usePlaybook('x'), item, item],
  ['web search', 'getWebSearch', () => settings.useWebSearch(), item, item],
  ['the message templates', 'getMessageTemplates', () => settings.useMessageTemplates(), item, item],
  ['the log', 'getOfficeLogs', () => settings.useDaemonLog(), { lines: ['a'], cursor: '0' }, ['a']],
  // To change these, their version goes along
  ['the CEO', 'getCeo', () => settings.useCeoModel(), item, { ceo: item, etag: 'v1' }],
  ['the names', 'getSettingsNames', () => settings.useNames(), names, { ...names, etag: 'v1' }],
  ['the settings', 'getSettings', () => settings.useSettings(), item, { view: item, etag: 'v1' }],
  [
    'a position',
    'getPositionsById',
    () => settings.usePositionDetail('x'),
    item,
    { position: item, etag: 'v1' },
  ],
  [
    'a message template',
    'getMessageTemplatesById',
    () => settings.useMessageTemplate('x'),
    item,
    { template: item, etag: 'v1' },
  ],
])('reads %s, and can be cancelled', async (_what, method, query, answer, expected) => {
  answers[method] = answer;
  const { data } = use(query);
  await vi.waitFor(() => expect(data.value).toEqual(expected));
  expect(calls.map(c => c.method)).toEqual([method]);
  expect(calls[0]!.options.signal).toBeInstanceOf(AbortSignal);
});

it.each([
  ['a playbook', 'getPlaybooksById', settings.usePlaybook],
  ['a position', 'getPositionsById', settings.usePositionDetail],
  ['a message template', 'getMessageTemplatesById', settings.useMessageTemplate],
  ['the models of a backend', 'getBackendsByIdModels', settings.useModels],
])('asks for %s only once one is chosen', async (_what, method, query) => {
  answers[method] = { items: [item] };
  const chosen = ref<string>();
  const { data } = use(() => query(chosen));
  await new Promise(resolve => setTimeout(resolve, 5));
  expect(calls).toEqual([]);
  chosen.value = 'x';
  await vi.waitFor(() => expect(data.value).toBeDefined());
  expect(calls[0]).toMatchObject({ method, args: expect.arrayContaining(['x']) });
});

it('examines the office only when asked, and gives it time', async () => {
  const checks = [{ name: 'disk', status: 'ok', message: 'Fine' }];
  answers['getOfficeDoctor'] = { checks };
  const { data, refetch } = use(() => settings.useDoctor());
  await new Promise(resolve => setTimeout(resolve, 5));
  expect(calls).toEqual([]);
  await refetch();
  expect(data.value).toEqual(checks);
  expect(calls[0]!.options.timeoutMs).toBe(300_000);
});

it('takes the shape of the forms from the daemon it talks to', async () => {
  const shape = { type: 'object', properties: { web: { type: 'object' } } };
  const schemas = {
    Settings: { properties: { settings: shape } },
    PositionTemplate: { type: 'object' },
  };
  answers['getOpenapiJson'] = { components: { schemas } };
  const { data } = use(() => settings.useSettingsSchema());
  await vi.waitFor(() =>
    expect(data.value).toEqual({
      settings: shape,
      position: schemas.PositionTemplate,
      definitions: schemas,
    })
  );
  unmount();

  // An older one describes less
  answers['getOpenapiJson'] = {};
  const old = use(() => settings.useSettingsSchema());
  await vi.waitFor(() =>
    expect(old.data.value).toEqual({
      settings: { type: 'object' },
      position: undefined,
      definitions: {},
    })
  );
});

it('asks for the credit again when the daemon says so, and only while it is shown', async () => {
  answers['getBackendsByIdCredit'] = { state: 'unread', next_seconds: 0.02 };
  use(() => settings.useCredit('x'));
  await vi.waitFor(() => expect(calls.length).toBeGreaterThan(2));
  expect(calls[0]).toMatchObject({ method: 'getBackendsByIdCredit', args: ['x'] });
  unmount();
  const asked = calls.length;
  await new Promise(resolve => setTimeout(resolve, 80));
  expect(calls).toHaveLength(asked);

  // Nothing that will change
  answers['getBackendsByIdCredit'] = { state: 'not_told' };
  use(() => settings.useCredit('y'));
  await new Promise(resolve => setTimeout(resolve, 80));
  expect(calls).toHaveLength(asked + 1);
});
