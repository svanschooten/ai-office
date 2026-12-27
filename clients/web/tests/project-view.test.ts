import type { Project, SnapshotWorker, StaffRequest, Usage } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const PROJECT = {
  id: 'p1',
  name: 'Shop',
  description: 'A **shop** for tea',
  rootDirectory: '/work/shop',
  status: 'executing',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
} as Project;

const project = ref<{ project: Project; etag: string | undefined }>();
const failed = ref<unknown>(null);
const staff = ref<StaffRequest[]>([]);
const usage = ref<Usage>();
const workers = ref<SnapshotWorker[]>([]);
const scopes = new Set<string>();
const api = vi.hoisted(() => ({ postProjectsByIdPause: vi.fn(), postProjectsByIdResume: vi.fn(), postProjectsByIdArchive: vi.fn() }));
const asked = vi.fn();
vi.mock('@/api/client', () => ({ may: (scope: string) => scopes.has(scope), describeError: String, api }));
vi.mock('@/api/queries', () => ({
  useProject: (id: () => string) => (asked('project', id()), { data: project, error: failed }),
  usePendingStaff: (id: () => string) => (asked('staff', id()), { data: staff }),
  useUsage: (id: () => string) => (asked('usage', id()), { data: usage, error: ref(null) }),
  useSnapshot: () => ({ data: ref({ seq: 1, projects: [], workers: workers.value }) }),
}));

const { default: ProjectView } = await import('@/views/ProjectView.vue');

const SPENT = [{ scope: 'project tokens', used: 1500, limit: 5000 }];
/** The parts with their own tests, by their names and what they are given. */
const PARTS = ['TeamProposalPanel', 'StaffRequestCard', 'PlanPanel', 'ProjectQuestions', 'BudgetForm', 'TaskBoard', 'ProjectMessages', 'WorkerCard'];
const open = (change: Partial<Project> | null = {}) => {
  project.value = change === null ? undefined : { project: { ...PROJECT, ...change }, etag: '"3"' };
  const view = mount(ProjectView, {
    props: { id: 'p1' },
    attachTo: document.body,
    global: {
      plugins: [VueQueryPlugin],
      stubs: { RouterLink: { template: '<a><slot /></a>' }, ...Object.fromEntries(PARTS.map(p => [p, true])) },
    },
  });
  const part = (name: string) => view.findAllComponents({ name });
  const button = (name: string) => view.findAll('button').find(b => b.text() === name);
  const tab = async (name: string) => {
    await view.findAll('[role="tab"]').find(t => t.text().startsWith(name))!.trigger('mousedown', { button: 0 });
    await flushPromises();
  };
  return { view, part, button, tab };
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  asked.mockClear();
  scopes.clear();
  ['read', 'interact', 'approve'].forEach(s => scopes.add(s));
  project.value = undefined;
  failed.value = null;
  staff.value = [];
  usage.value = undefined;
  workers.value = [];
});

describe('the head of a project page', () => {
  it('says which project it is, where and how it stands', () => {
    const { view } = open();
    expect(view.get('h1').text()).toBe('Shop');
    expect(view.get('.sub').text()).toBe('p1/work/shop');
    expect(view.get('.page-head').text()).toContain('Executing');
    expect(open({ name: undefined }).view.get('h1').text()).toBe('Unnamed project');
  });

  it('says why it could not be loaded, and shows nothing else', () => {
    failed.value = new Error('No such project');
    const { view } = open(null);
    expect(view.text()).toContain('No such project');
    expect(view.find('h1').exists()).toBe(false);
  });

  it('pauses it, and says why that did not work until it is tried again', async () => {
    api.postProjectsByIdPause.mockRejectedValueOnce(new Error('Not now'));
    const { view, button } = open();
    await button('Pause')!.trigger('click');
    await flushPromises();
    expect(view.text()).toContain('Not now');
    await button('Pause')!.trigger('click');
    await flushPromises();
    expect(view.text()).not.toContain('Not now');
  });

  it('says why it is paused', () => {
    expect(open({ status: 'paused', pauseReason: 'budget' }).view.get('.note').text()).toMatch(/^Paused because /);
    expect(open().view.find('.note').exists()).toBe(false);
  });

  it('archives only what has ended, with the approve scope, once that is confirmed', async () => {
    expect(open().button('Archive')).toBeUndefined();
    const { button } = open({ status: 'completed' });
    await button('Archive')!.trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Archive Shop?');
    expect(api.postProjectsByIdArchive).not.toHaveBeenCalled();
    [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button, [role="dialog"] button')].find(b => b.textContent.trim() === 'Archive')!.click();
    await flushPromises();
    expect(api.postProjectsByIdArchive).toHaveBeenCalledWith('p1');
    scopes.delete('approve');
    expect(open({ status: 'completed' }).button('Archive')).toBeUndefined();
  });
});

describe('the overview of a project', () => {
  it('has the brief, and what waits: the team, or the plan as it was shown', () => {
    staff.value = [{ id: 's1' }, { id: 's2' }] as StaffRequest[];
    const proposed = open({ status: 'proposed', details: 'With _cups_' });
    expect(proposed.view.text()).toContain('A shop for tea');
    expect(proposed.view.text()).toContain('With cups');
    expect(proposed.part('TeamProposalPanel')).toHaveLength(1);
    expect(proposed.part('StaffRequestCard')).toHaveLength(2);
    expect(proposed.part('PlanPanel')).toHaveLength(0);

    const planned = open({ status: 'awaiting_plan_approval' });
    expect(planned.part('TeamProposalPanel')).toHaveLength(0);
    expect(planned.part('PlanPanel')[0]!.props()).toMatchObject({ projectId: 'p1', awaiting: true, etag: '"3"' });
    expect(open().part('PlanPanel')[0]!.props()).toMatchObject({ awaiting: false });
    expect(asked).toHaveBeenCalledWith('staff', 'p1');
  });

  it('shows what it used, against its budget', async () => {
    const { view, part } = open();
    expect(view.text()).not.toContain('Tokens in');
    usage.value = {
      totals: { inputTokens: 1200, outputTokens: 300, cost: 0.5, calls: 4 },
      budget: { limit: { tokens: 5000 }, spent: SPENT },
    } as unknown as Usage;
    await flushPromises();
    expect(view.text()).toMatch(/Tokens in\s*1[.,]?2/);
    expect(part('SpendMeters')).toHaveLength(1);
    expect(part('BudgetForm')[0]!.props()).toMatchObject({ limit: { tokens: 5000 }, spent: SPENT });
    expect(asked).toHaveBeenCalledWith('usage', 'p1');
  });
});

describe('the tabs of a project', () => {
  it('have its board and its messages', async () => {
    const { part, tab } = open();
    expect(part('TaskBoard')).toHaveLength(0);
    await tab('Board');
    expect(part('TaskBoard')[0]!.props()).toMatchObject({ projectId: 'p1' });
    await tab('Messages');
    expect(part('ProjectMessages')[0]!.props()).toMatchObject({ projectId: 'p1' });
  });

  it('have its own team, or say that there is none', async () => {
    const none = open();
    await none.tab('Team');
    expect(none.view.text()).toContain('No one works on this project yet.');
    workers.value = [{ id: 'w1', name: 'Ada', projectId: 'p1' }, { id: 'w2', name: 'Bo', projectId: 'p2' }] as SnapshotWorker[];
    const { view, part, tab } = open();
    await tab('Team');
    expect(part('WorkerCard').map(c => c.props('worker').name)).toEqual(['Ada']);
    expect(view.text()).toMatch(/Team\s*1/);
  });
});
