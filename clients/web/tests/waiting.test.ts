import type { Backend, InboxItem, OfficeStatus, Project } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';

const status = ref<OfficeStatus>();
const projects = ref<Project[]>([]);
const query = <T>(data: T) => ({ data, error: ref(null) });
vi.mock('@/api/queries', () => ({
  useStatus: () => query(status),
  useProjects: () => query(projects),
}));
vi.mock('@/api/settings', () => ({
  useBackends: () => query(ref([{ id: 'lmstudio', type: 'openai-compatible' }] as Backend[])),
  useCeoModel: () => query(ref(undefined)),
  useModels: () => query(ref([])),
}));
const api = { postProjectsByIdResume: vi.fn() };
const scopes = vi.hoisted(() => new Set<string>());
vi.mock('@/api/client', () => ({
  api,
  may: (scope: string) => scopes.has(scope),
  describeError: (error: Error) => error.message,
}));
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: vi.fn() }) }));

const { default: ResumeAll } = await import('@/components/project/ResumeAll.vue');
const { default: InboxMessage } = await import('@/components/InboxMessage.vue');
const { default: BackendsPanel } = await import('@/components/settings/BackendsPanel.vue');
const { racksOf } = await import('@/office/signs');

const project = (id: string, pauseReason?: string) =>
  ({ id, name: `Name ${id}`, status: 'paused', pauseReason }) as Project;
const RouterLink = defineComponent({
  props: ['to'],
  setup:
    (props, { slots }) =>
    () =>
      h('a', { href: props.to }, slots.default?.()),
});
/** Its content, and a button that does what confirming it would. */
const ActionDialog = defineComponent({
  props: ['label', 'action'],
  setup(props, { slots }) {
    const failed = ref('');
    const confirm = () => (props.action as () => Promise<void>)().catch((e: Error) => (failed.value = e.message));
    return () => h('div', [h('button', { onClick: confirm }, props.label), slots['default']?.(), h('p', failed.value)]);
  },
});
const global = (more: Record<string, unknown> = {}) => ({
  plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] as [typeof VueQueryPlugin, object][],
  stubs: { RouterLink, ActionDialog, ...more },
});
const unreachable = [{ backend: 'lmstudio', since: '2026-12-30T10:00:00.000Z', error: 'connect ECONNREFUSED' }];

beforeEach(() => {
  scopes.clear();
  ['read', 'approve'].forEach(s => scopes.add(s));
  projects.value = [];
  status.value = undefined;
  api.postProjectsByIdResume.mockReset().mockResolvedValue({});
});

describe('resume all', () => {
  it('resumes only what a stop of the office paused, and goes on past one that is refused', async () => {
    projects.value = [
      project('a', 'recovered_after_crash'),
      project('b', 'recovered_after_crash'),
      project('mine'),
      project('poor', 'budget'),
      project('old', 'restored'),
    ];
    api.postProjectsByIdResume.mockRejectedValueOnce(new Error('Over its budget'));
    const view = mount(ResumeAll, { global: global() });
    expect(view.text()).toContain('2 projects are paused');
    expect(view.text()).toContain('Name mine, because you paused it');
    expect(view.text()).toContain('Name poor, because its budget ran out');
    await view.get('button').trigger('click');
    await flushPromises();
    expect(api.postProjectsByIdResume.mock.calls).toEqual([['a'], ['b']]);
    expect(view.text()).toContain('Not resumed: Name a: Over its budget');
    view.unmount();
  });

  it('is not there without such a project, and offers nothing to who may not approve', () => {
    projects.value = [project('mine'), project('old', 'restored')];
    expect(mount(ResumeAll, { global: global() }).find('.note').exists()).toBe(false);
    projects.value = [project('a', 'recovered_after_crash')];
    scopes.delete('approve');
    const view = mount(ResumeAll, { global: global() });
    expect(view.text()).toContain('1 project is paused');
    expect(view.find('button').exists()).toBe(false);
  });
});

describe('an inbox message of a paused project', () => {
  const item = {
    id: 'resume-p',
    senderId: 'ceo',
    senderName: 'CEO',
    projectId: 'p',
    action: 'go_on_project',
    text: "Project 'Atlas': paused. Run 'ai-office project resume p'",
    createdAt: '2026-01-01T00:00:00.000Z',
  } as InboxItem;
  const shown = (stopped?: Project) =>
    mount(InboxMessage, { props: { item, project: 'Atlas', stopped }, global: global({ RelTime: true }) });

  it.each([
    ['budget', 'because its budget ran out. Raise the limit', 'Raise the budget or call it off'],
    ['recovered_after_crash', 'because the daemon restarted while it ran. Check its work', 'Resume or call it off'],
    [undefined, 'because you paused it.', 'Resume or call it off'],
  ])('says why (%s) and links to where to go on, without a command', (why, text, label) => {
    const view = shown(project('p', why));
    expect(view.text()).toContain(`Atlas is paused, ${text}`);
    expect(view.text()).not.toContain('ai-office');
    const link = view.findAll('a').find(a => a.text() === label)!;
    expect(link.attributes('href')).toBe('/projects/p');
  });

  it('keeps the words of the office while the project is not known', () => {
    expect(shown().text()).toContain('ai-office project resume p');
  });
});

describe('a backend that is waited for', () => {
  const waiting = () => ({ scheduler: { backends: {}, faults: [], unreachable } }) as unknown as OfficeStatus;

  it('has its rack down and says so, and nothing of a daemon before 0.8.0', () => {
    const backends = [{ id: 'lmstudio' }] as Backend[];
    expect(racksOf(backends, waiting())).toMatchObject([
      { name: 'lmstudio: can’t be reached, waiting for it', frame: 'rack-down' },
    ]);
    expect(racksOf(backends, { scheduler: { backends: {}, faults: [] } } as unknown as OfficeStatus)).toMatchObject([
      { name: 'lmstudio', frame: 'rack' },
    ]);
  });

  it('says in the settings since when, and why', async () => {
    status.value = waiting();
    const stubs = ['BackendCredit', 'BackendForm', 'ConnectProvider', 'RemoveBackend', 'SettingsDialog', 'BackendSelect', 'ModelSelect'];
    const view = mount(BackendsPanel, { global: global(Object.fromEntries(stubs.map(s => [s, true]))) });
    await flushPromises();
    expect(view.text()).toContain('away since');
    expect(view.text()).toContain('connect ECONNREFUSED. Its agents go on by themselves');
    view.unmount();
  });
});
