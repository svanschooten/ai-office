import { ApiRequestError, type InboxItem, type Position, type Project, type Task } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, toValue } from 'vue';

const api = vi.hoisted(() => ({ postJobs: vi.fn(), postJobsByIdContinue: vi.fn(), postJobsByIdToProject: vi.fn(), postProjectsByIdToJob: vi.fn(), getMessages: vi.fn() }));
const scopes = new Set<string>();
const tasks = ref<Task[]>([]);
const inbox = ref<InboxItem[]>([]);
const projects = ref<Project[]>([]);
const positions = ref(new Map<string, Position>());
const proposal = ref<unknown>();
const none = () => ({ data: ref(undefined), error: ref(null), isLoading: ref(false) });
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.has(scope), describeError: String }));
vi.mock('@/api/queries', () => ({
  LIST_CAP: 500,
  THREAD_CAP: 500,
  useTasks: () => ({ data: tasks, error: ref(null) }),
  useInbox: () => ({ data: inbox, error: ref(null) }),
  useProjects: () => ({ data: projects, error: ref(null) }),
  usePendingStaff: () => ({ data: ref([]) }),
  usePositions: (enabled: unknown) => ({ data: toValue(enabled as boolean) ? positions : ref(undefined), error: ref(null) }),
  useProject: () => ({ data: ref({ project: projects.value[0], etag: '"1"' }), error: ref(null) }),
  useProposal: () => ({ data: proposal, error: ref(null) }),
  useConnections: () => ({ data: ref([{ id: 'github', tools: [{ state: 'on' }] }]), error: ref(null) }),
  useOutside: () => ({ data: ref({ connections: [], web: true, backends: [] }), error: ref(null) }),
  useOutgoing: none,
  useConnectionCalls: () => ({ data: ref([]), isPending: ref(false), error: ref(null) }),
  useCheckpoints: none,
  usePlan: none,
  useAnswers: none,
  useSnapshot: none,
  useTeam: () => ref([]),
  useUsage: none,
  useThreads: none,
  useThread: none,
  useFolder: none,
}));
vi.mock('@/api/settings', () => ({
  useBackends: () => ({ data: ref([{ id: 'claude' }]), error: ref(null), isLoading: ref(false) }),
  useModels: () => ({ data: ref([{ id: 'haiku', name: 'haiku' }]), error: ref(null), isLoading: ref(false) }),
}));

const { default: NewJobForm } = await import('@/components/NewJobForm.vue');
const { default: JobHelp } = await import('@/components/project/JobHelp.vue');
const { default: ProjectOverview } = await import('@/components/project/ProjectOverview.vue');
const { default: ProjectResult } = await import('@/components/project/ProjectResult.vue');
const { default: ProjectMessages } = await import('@/components/project/ProjectMessages.vue');
const { default: InboxList } = await import('@/components/InboxList.vue');
const { default: ReceptionPanel } = await import('@/office/panels/ReceptionPanel.vue');
const { default: BoardPanel } = await import('@/office/panels/BoardPanel.vue');
const { forgetDrafts } = await import('@/lib/drafts');

const JOB = { id: 'j1', kind: 'job', name: 'Sum up', description: 'Sum it up', status: 'executing', updatedAt: '2026-01-02' } as Project;
const blocked = { id: 'T1', status: 'blocked', note: 'Which **year**?', updatedAt: '2026-01-02' } as Task;
const global = { plugins: [VueQueryPlugin], stubs: { RouterLink: { template: '<a><slot /></a>' }, TaskBoard: true } };
type View = ReturnType<typeof mount>;
const button = (view: View, name: string) => view.findAll('button').find(b => b.text() === name);
const send = async (view: View) => {
  await view.get('form').trigger('submit');
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  forgetDrafts();
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue(JOB));
  scopes.clear();
  ['read', 'interact', 'approve'].forEach(s => scopes.add(s));
  tasks.value = [];
  inbox.value = [];
  projects.value = [JOB];
  positions.value = new Map(
    [
      { id: 'assistant', name: 'Assistant', role: 'worker' },
      { id: 'writer', name: 'Writer', role: 'worker' },
      { id: 'pm', name: 'Manager', role: 'project_manager' },
    ].map(p => [p.id, p as Position])
  );
});

describe('a small job in place of a team', () => {
  const panel = async (smallJob?: true) => {
    const { default: TeamProposalPanel } = await import('@/components/project/TeamProposalPanel.vue');
    proposal.value = { etag: '"1"', proposal: { projectId: 'p1', teamId: 'team-p1', status: 'proposed', project_managers: 1, slots: [], smallJob } };
    return mount(TeamProposalPanel, { props: { projectId: 'p1' }, global, attachTo: document.body });
  };

  it('says so when the CEO thinks one worker can do it', async () => {
    expect((await panel(true)).get('[role="note"]').text()).toContain('One worker can do this');
    expect((await panel()).find('[role="note"]').exists()).toBe(false);
  });

  it('is there to choose either way, after a question', async () => {
    const view = await panel();
    await button(view, 'Do it as a small job')!.trigger('click');
    await flushPromises();
    expect(api.postProjectsByIdToJob).not.toHaveBeenCalled();
    const start = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Start');
    start!.click();
    await flushPromises();
    expect(api.postProjectsByIdToJob).toHaveBeenCalledWith('p1');
  });

  it('is not for who may not approve', async () => {
    scopes.delete('approve');
    expect(button(await panel(true), 'Do it as a small job')).toBeUndefined();
  });
});

describe('starting a small job', () => {
  const filled = async () => {
    const view = mount(NewJobForm, { global });
    await view.get('textarea').setValue(' Sum it up ');
    await view.get('input.mono').setValue('/work/notes');
    return view;
  };

  it('takes what to do and where', async () => {
    const view = await filled();
    // Who does it is the admin's to choose
    expect(view.findAll('select').map(s => s.attributes('name'))).toEqual(['text-rule']);
    await send(view);
    expect(api.postJobs).toHaveBeenCalledWith({ description: 'Sum it up', rootDirectory: '/work/notes' });
    expect(view.emitted('created')).toEqual([['j1']]);
    expect(view.get('textarea').element.value).toBe('');
  });

  it('takes a rule on which models may get its text', async () => {
    const view = await filled();
    await view.get('select[name="text-rule"]').setValue('local');
    await send(view);
    expect(api.postJobs).toHaveBeenCalledWith({ description: 'Sum it up', rootDirectory: '/work/notes', textRule: 'local' });
  });

  it('takes a worker, a model and limits of its own', async () => {
    scopes.add('admin');
    const view = await filled();
    const [position, backend] = view.findAll('select');
    expect(position!.findAll('option').map(o => o.text())).toEqual(['The assistant', 'Writer']);
    await position!.setValue('writer');
    await backend!.setValue('claude');
    // The office refuses one without the other
    await send(view);
    expect(api.postJobs).not.toHaveBeenCalled();
    expect(view.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await view.findAll('select')[2]!.setValue('haiku');
    const tokens = view.get('input[inputmode="numeric"]');
    await tokens.setValue('20.000');
    expect(view.get('[role="alert"]').text()).toContain('Tokens: give a whole number');
    await send(view);
    expect(api.postJobs).not.toHaveBeenCalled();
    await tokens.setValue('20000');
    await send(view);
    expect(api.postJobs).toHaveBeenCalledWith({
      description: 'Sum it up', rootDirectory: '/work/notes', position: 'writer', backend: 'claude', model: 'haiku', budget: { tokens: 20000 },
    });
  });

  it('takes a connection for its worker, and keeps it off the web', async () => {
    const view = mount(NewJobForm, { global });
    await view.get('textarea').setValue('Sum it up');
    await view.get('input[placeholder^="/home"]').setValue('/work/notes');
    const box = (label: string) => view.findAll('label').find(l => l.text().startsWith(label))!.get('input');
    await box('github').setValue(true);
    expect(view.text()).not.toContain('All workers');
    expect(view.get('[role="note"]').text()).toContain('web address');
    await box('Workers may use the web').setValue(false);
    expect(view.find('[role="note"]').exists()).toBe(false);
    await send(view);
    expect(api.postJobs).toHaveBeenCalledWith({ description: 'Sum it up', rootDirectory: '/work/notes', connections: [{ connection: 'github' }], web: false });
  });

  it('takes the office files of the folder once they were shown', async () => {
    api.postJobs.mockRejectedValueOnce(new ApiRequestError('It holds files', 409, 'confirmation_required', [{ path: '.ai-office/checks.yaml', message: 'checks' }]));
    const view = await filled();
    await send(view);
    expect(view.text()).toContain('.ai-office/checks.yaml');
    expect(view.emitted('created')).toBeUndefined();
    expect(view.get('button[type=submit]').text()).toBe('Use these files and start');
    await send(view);
    expect(api.postJobs).toHaveBeenLastCalledWith({ description: 'Sum it up', rootDirectory: '/work/notes', acceptOfficeFiles: true });
  });
});

describe('helping a small job on', () => {
  const help = (change: Partial<Project> = {}, props: object = { stopped: true }) =>
    mount(JobHelp, { props: { project: { ...JOB, ...change }, ...props }, attachTo: document.body, global });

  it('is there only while the job stands still', () => {
    expect(help().find('form').exists()).toBe(false);
    expect(help({ status: 'completed' }, {}).find('form').exists()).toBe(false);
    expect(help({ kind: undefined, status: 'paused' }).find('form').exists()).toBe(false);
    expect(help({ status: 'paused' }).text()).toContain('It is paused');
    tasks.value = [blocked];
    expect(help().find('form').exists()).toBe(true);
    scopes.delete('approve');
    expect(help().find('form').exists()).toBe(false);
  });

  it('answers its worker', async () => {
    tasks.value = [blocked];
    const view = help();
    expect(view.get('h2').text()).toBe('Its worker needs your help');
    expect(view.get('strong').text()).toBe('year');
    await view.get('textarea').setValue('2025 ');
    await send(view);
    expect(api.postJobsByIdContinue).toHaveBeenCalledWith('j1', { note: '2025' });
    expect(view.get('textarea').element.value).toBe('');
  });

  it('gives it more once its budget ran out', async () => {
    const view = help({ status: 'paused', pauseReason: 'budget' });
    expect(view.get('h2').text()).toBe('Its budget ran out');
    expect(view.get('details').attributes('open')).toBeDefined();
    await view.get('input[inputmode="decimal"]').setValue('0.5');
    await send(view);
    expect(api.postJobsByIdContinue).toHaveBeenCalledWith('j1', { more: { cost: 0.5 } });
  });

  it('keeps the answer when it could not be sent', async () => {
    tasks.value = [blocked];
    api.postJobsByIdContinue.mockRejectedValue(new Error('over its budget'));
    const view = help();
    await view.get('textarea').setValue('2025');
    await send(view);
    expect(view.text()).toContain('over its budget');
    expect(view.get('textarea').element.value).toBe('2025');
  });

  it('takes a word while it is at work, but nothing empty', async () => {
    const view = help({}, {});
    expect(button(view, 'Send')!.attributes('disabled')).toBeDefined();
    await send(view);
    expect(api.postJobsByIdContinue).not.toHaveBeenCalled();
    await view.get('textarea').setValue('In Dutch, please');
    await send(view);
    expect(api.postJobsByIdContinue).toHaveBeenCalledWith('j1', { note: 'In Dutch, please' });
  });

  it('makes it a project once that is confirmed', async () => {
    tasks.value = [blocked];
    await button(help(), 'Make it a project')!.trigger('click');
    await flushPromises();
    const dialog = document.querySelector('.dialog')!;
    expect(dialog.textContent).toContain('The CEO then proposes a team');
    expect(api.postJobsByIdToProject).not.toHaveBeenCalled();
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(api.postJobsByIdToProject).toHaveBeenCalledWith('j1');
  });
});

describe('a small job elsewhere', () => {
  const item = { id: 'n', senderId: 'ceo', senderName: 'ceo', text: '[notification] Job stalled', projectId: 'j1', createdAt: '2026-01-01' } as InboxItem;

  it('is helped on from its notice in the inbox', async () => {
    inbox.value = [{ ...item, action: 'continue_job' }, { ...item, id: 'other' }];
    const view = mount(InboxList, { global });
    expect(view.findAll('.help')).toHaveLength(1);
    // The notice says why it stopped
    expect(view.find('.help h2').exists()).toBe(false);
    projects.value = [{ ...JOB, status: 'completed' }];
    await flushPromises();
    expect(view.find('.help').exists()).toBe(false);
  });

  it('shows what its worker wrote last with the result', () => {
    tasks.value = [
      { ...blocked, id: 'T2', status: 'done', note: 'Now in Dutch', updatedAt: '2026-01-03' },
      { ...blocked, status: 'done', note: 'The first one' },
    ];
    const view = mount(ProjectResult, { props: { project: { ...JOB, status: 'completed' } }, global });
    expect(view.text()).toContain('Now in Dutch');
    expect(view.text()).not.toContain('The first one');
  });

  it('offers no plan, questions or checkpoints on its page', () => {
    const parts = ['PlanPanel', 'ProjectQuestions', 'ProjectCheckpoints'];
    const page = (kind?: 'job') =>
      mount(ProjectOverview, {
        props: { project: { ...JOB, kind }, etag: undefined, team: [] },
        global: { ...global, stubs: { ...global.stubs, BudgetForm: true, ...Object.fromEntries(parts.map(p => [p, true])) } },
      });
    const shown = (view: View) => parts.filter(name => view.findComponent({ name }).exists());
    expect(shown(page())).toEqual(parts);
    expect(shown(page('job'))).toEqual([]);
  });

  it('has no manager to write to, but its worker', () => {
    const view = mount(ProjectMessages, { props: { projectId: 'j1', job: JOB }, global });
    expect(view.text()).not.toContain('Project manager');
    expect(view.text()).toContain('Tell its worker something');
  });

  it('has no plan on its whiteboard', async () => {
    const view = mount(BoardPanel, { props: { projectId: 'j1', first: 'plan', job: true }, global });
    await flushPromises();
    expect(view.findAll('[role="tab"]').map(t => t.text())).toEqual(['Tasks', 'What to do']);
    expect(view.text()).toContain('Sum it up');
  });

  it('shows what to do once a project has become a job', async () => {
    const view = mount(BoardPanel, { props: { projectId: 'j1', first: 'plan' }, global });
    await flushPromises();
    await view.setProps({ job: true });
    await flushPromises();
    expect(view.get('[role="tab"][data-state="active"]').text()).toBe('What to do');
  });
});

describe('the reception', () => {
  const at = (happened: object[]) =>
    mount(ReceptionPanel, { props: { waiting: [], away: { since: '2026-01-01', more: false, happened } as never }, global });
  const selected = (view: View) => view.get('[role="tab"][data-state="active"]').text();

  it('has the note first when there is one, and else the form', async () => {
    expect(selected(at([{ kind: 'finished', text: 'Atlas is completed' }]))).toBe('While you were away');
    const view = at([]);
    expect(selected(view)).toBe('A small job');
    await view.get('textarea').setValue('Sum it up');
    await view.get('input.mono').setValue('/work/notes');
    await send(view);
    expect(view.emitted('goto')).toEqual([[{ floor: 'project-j1' }]]);
    scopes.delete('approve');
    expect(selected(at([]))).toBe('While you were away');
  });

  it('leads to what a small job made', async () => {
    api.getMessages.mockResolvedValue({ items: [{ id: 'm', subject: 'Job done' }] });
    const view = at([{ kind: 'finished', text: 'Sum up is completed', completed: 'j1' }]);
    await view.get('button.line').trigger('click');
    await flushPromises();
    expect(view.emitted('goto')).toEqual([[{ floor: 'lobby', message: 'm' }]]);
  });
});
