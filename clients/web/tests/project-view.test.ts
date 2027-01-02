import { ApiRequestError, type Project, type SnapshotWorker, type StaffRequest, type TeamMember, type Usage } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';
import { nameIn, withPast } from '@/lib/team';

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
const whole = ref<TeamMember[]>([]);
const scopes = new Set<string>();
const api = vi.hoisted(() => ({ postProjectsByIdPause: vi.fn(), postProjectsByIdResume: vi.fn(), postProjectsByIdArchive: vi.fn(), patchProjectsById: vi.fn(), getFolders: vi.fn() }));
const asked = vi.fn();
vi.mock('@/api/client', () => ({ may: (scope: string) => scopes.has(scope), describeError: String, api }));
vi.mock('@/api/queries', () => ({
  useProject: (id: () => string) => (asked('project', id()), { data: project, error: failed }),
  useCheckpoints: (id: () => string) => (asked('checkpoints', id()), { data: ref([]), error: ref(null) }),
  useSavePoints: () => ({ data: ref([]), error: ref(null), isLoading: ref(false) }),
  usePendingStaff: (id: () => string) => (asked('staff', id()), { data: staff }),
  useFolder: (at: { value: string | undefined }) => (asked('folder', at.value), { data: ref(), error: ref(null), isPlaceholderData: ref(false) }),
  useUsage: (id: () => string) => (asked('usage', id()), { data: usage, error: ref(null) }),
  useTeam: (id: () => string) => computed(() => withPast(workers.value.filter(w => w.projectId === id()), whole.value)),
  useOutside: () => ({ data: ref({ connections: [], web: true, backends: [] }), error: ref(null) }),
  useConnections: () => ({ data: ref([]), error: ref(null) }),
  usePositions: () => ({ data: ref(new Map()), error: ref(null) }),
  useOutgoing: () => ({ data: ref([]), error: ref(null) }),
  useConnectionCalls: () => ({ data: ref([]), isPending: ref(false), error: ref(null) }),
}));

const { default: ProjectView } = await import('@/views/ProjectView.vue');

const SPENT = [{ scope: 'project tokens', used: 1500, limit: 5000 }];
/** The parts with their own tests, by their names and what they are given. */
const PARTS = ['TeamProposalPanel', 'StaffRequestCard', 'PlanPanel', 'ProjectQuestions', 'BudgetForm', 'TaskBoard', 'ProjectFiles', 'ProjectMessages', 'SentFiles', 'WorkerCard'];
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

describe('changing the folder of a project', () => {
  const dialog = () => document.querySelector('.dialog')!;
  const press = async (name: string) => {
    [...dialog().querySelectorAll('button')].find(b => b.textContent?.trim() === name)!.click();
    await flushPromises();
  };
  const type = async (folder: string) => {
    const input = dialog().querySelector('input')!;
    input.value = folder;
    input.dispatchEvent(new Event('input'));
    await flushPromises();
  };
  const submit = () => dialog().querySelector<HTMLButtonElement>('button[type=submit]')!;
  const send = async () => {
    dialog().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
  };

  it('has it paused first', async () => {
    const { button } = open();
    await button('Change folder')!.trigger('click');
    await flushPromises();
    expect(dialog().textContent).toContain('The office moves no files');
    expect(dialog().querySelector('form')).toBeNull();
    await press('Pause');
    expect(api.postProjectsByIdPause).toHaveBeenCalledWith('p1');
    project.value = { project: { ...PROJECT, status: 'paused' }, etag: '"4"' };
    await flushPromises();
    expect(dialog().querySelector('form')).not.toBeNull();
  });

  it('sends the folder, and its office files only once they were shown', async () => {
    api.patchProjectsById.mockRejectedValueOnce(
      new ApiRequestError('It holds files', 409, 'confirmation_required', [
        { path: '.ai-office/checks.yaml', message: 'checks' },
      ])
    );
    api.getFolders.mockResolvedValue({ path: '/work/new', holds: 'p1' });
    const { button } = open({ status: 'paused' });
    await button('Change folder')!.trigger('click');
    await flushPromises();
    // Still the folder it has, which may be gone: looking around starts above
    expect(submit().disabled).toBe(true);
    await press('Choose a folder');
    expect(asked).toHaveBeenCalledWith('folder', '/work');
    await type('/work/new ');
    expect(submit().disabled).toBe(false);
    await send();
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { rootDirectory: '/work/new' });
    expect(dialog().textContent).toContain('.ai-office/checks.yaml');
    expect(submit().textContent).toContain('Use these files and change');
    await send();
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { rootDirectory: '/work/new', acceptOfficeFiles: true });
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it("warns of a folder without the project's .ai-office before it is taken", async () => {
    api.patchProjectsById.mockReset().mockResolvedValue({});
    api.getFolders.mockResolvedValue({ path: '/work/bare' });
    const { button } = open({ status: 'paused' });
    await button('Change folder')!.trigger('click');
    await flushPromises();
    await type('/work/bare');
    await send();
    expect(api.patchProjectsById).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain("doesn't hold this project's .ai-office");
    expect(submit().textContent).toContain('Change anyway');
    // Of another folder nothing is known yet
    await type('/work/other');
    expect(dialog().textContent).not.toContain("doesn't hold");
    // One that can't be looked at: the daemon says what is wrong with it
    api.getFolders.mockRejectedValueOnce(new Error('Not found'));
    api.patchProjectsById.mockRejectedValueOnce(new Error('is not a folder'));
    await send();
    expect(dialog().textContent).toContain('is not a folder');
    await type('/work/bare');
    await send();
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { rootDirectory: '/work/bare' });
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it('is not offered without the right to, or for an archived project', () => {
    expect(open({ status: 'archived' }).button('Change folder')).toBeUndefined();
    scopes.delete('approve');
    expect(open({ status: 'paused' }).button('Change folder')).toBeUndefined();
  });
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
  it('has the result once it is completed', () => {
    expect(open().part('ProjectResult')).toHaveLength(0);
    expect(open({ status: 'completed' }).view.text()).toContain('Is the result as you want it?');
  });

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

  it('still have the team when everybody left', async () => {
    workers.value = [];
    whole.value = [{ id: 'w1', name: 'Ada', status: 'terminated', earlierIds: [] }] as unknown as TeamMember[];
    const { view, part, tab } = open({ status: 'archived' });
    await tab('Team');
    expect(part('WorkerCard').map(c => c.props('worker').name)).toEqual(['Ada']);
    expect(view.text()).toContain('Worked on this project');
    expect(view.text()).toMatch(/Team\s*1/);
  });
});

describe('a team with those who left', () => {
  const now = [{ id: 'w2', name: 'Ada', status: 'working', queueDepth: 3 }, { id: 'w4', name: 'Cy', status: 'hired', queueDepth: 0 }] as SnapshotWorker[];
  const all = [
    { id: 'w2', name: 'Ada', status: 'idle', earlierIds: ['w1'] },
    { id: 'w3', name: 'Bo', status: 'terminated', earlierIds: [] },
  ] as unknown as TeamMember[];

  it('has everybody once, as they are now, and who left last', () => {
    expect(withPast(now, all).map(w => [w.name, w.status, w.queueDepth])).toEqual([
      ['Ada', 'working', 3],
      ['Cy', 'hired', 0],
      ['Bo', 'terminated', 0],
    ]);
  });

  it('knows who came back by the old id too', () => {
    expect(nameIn(withPast(now, all), 'w1')).toBe('Ada');
    expect(nameIn(withPast(now, all), 'w9')).toBeUndefined();
  });
});
