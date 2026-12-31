import type { ApiEvent, Backend, Checkpoint, InboxItem, LessonProposal, MemoryProposal, Message, Notes, OfficeStatus, Position, Routine, Snapshot, StaffRequest, Task, Thread, Usage, WebSearch } from '@svanschooten/ai-office-contract';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, reactive, ref, toValue } from 'vue';
import { withPast } from '@/lib/team';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { Sources } from '@/lib/chat';
import type { Reaction } from '@/office/behaviour';
import type { GameOptions, View } from '@/office/game';

/** The window's width, as the view's media query sees it. */
const width = { wide: true, changed: new Set<() => void>() };
vi.stubGlobal('matchMedia', (query: string) => ({
  get matches() {
    return query.includes('min-width') && width.wide;
  },
  addEventListener: (_: string, f: () => void) => query.includes('min-width') && width.changed.add(f),
  removeEventListener: (_: string, f: () => void) => width.changed.delete(f),
}));

interface FakeGame {
  parent: HTMLElement;
  options: GameOptions;
  shown: View;
  reactions: Reaction[];
  setDrawLess: ReturnType<typeof vi.fn>;
  overview: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}
const games: FakeGame[] = [];
vi.mock('@/office/game', () => ({
  startGame: (parent: HTMLElement, options: GameOptions) => {
    const game: FakeGame = { parent, options, shown: options.view, reactions: [], setDrawLess: vi.fn(), overview: vi.fn(), destroy: vi.fn() };
    games.push(game);
    return { ...game, show: (view: View) => (game.shown = view), react: (r: Reaction) => game.reactions.push(r), setTheme: vi.fn() };
  },
}));

const office = ref<Snapshot | undefined>();
const status = ref<OfficeStatus | undefined>();
const tasks = ref<Task[] | undefined>([]);
/** Why no tasks or notes can be read, if they can't. */
const unread = ref<string | undefined>();
const threads = ref<Thread[] | undefined>([]);
const inbox = ref<InboxItem[]>([]);
const checkpoints = ref<Checkpoint[]>([]);
const chat = ref<Sources>({ sent: [], received: [], toCeo: [], fromCeo: [] });
const api = vi.hoisted(() => ({
  postMessages: vi.fn(),
  postInboxByIdRespond: vi.fn(),
  postInboxByIdDismiss: vi.fn(),
  postWorkersByIdReload: vi.fn(),
  getMessagesById: vi.fn(),
  getMessages: vi.fn(),
  getEvents: vi.fn(),
  postProjects: vi.fn(),
  postProjectsByIdPause: vi.fn(),
  postProjectsByIdCheckpointsByCheckpointApprove: vi.fn().mockResolvedValue({}),
  postProjectsByIdAccept: vi.fn(),
  postProjectsByIdCancel: vi.fn(),
  postProjectsByIdResume: vi.fn(),
  putProjectsByIdBudget: vi.fn(),
  getEventsVerify: vi.fn(),
  getEventsLog: vi.fn(),
  getOfficeDoctor: vi.fn(),
  getOfficeLogs: vi.fn(),
  postOfficeRestart: vi.fn(),
  patchSettings: vi.fn(),
}));
const stream = vi.hoisted(() => ({ heard: new Set<(event: unknown) => void>(), recentEvents: { value: [] as unknown[] } }));
const live = reactive<{ known: boolean; status: string; seq?: number }>({ known: true, status: 'live' });
vi.mock('@/api/live', () => ({
  live,
  recentEvents: stream.recentEvents,
  restartAsked: vi.fn(),
  onEvent: (f: (event: unknown) => void) => {
    stream.heard.add(f);
    return () => stream.heard.delete(f);
  },
}));
const happens = async (event: Partial<ApiEvent>) => {
  stream.heard.forEach(f => f(event));
  await flushPromises();
};
const staff = ref<StaffRequest[]>([]);
const positions = ref(new Map<string, Position>());
const usages = ref(new Map<string, Usage>());
const backends = ref<Backend[]>([]);
const notes = ref<Notes[]>([]);
const drafts = ref<LessonProposal[]>([]);
const suggested = ref<MemoryProposal[]>([]);
const webSearch = ref<WebSearch | undefined>();
const settings = ref<{ view: unknown; etag: string } | undefined>();
const settingsSchema = ref<unknown>();
const mail = { all: ref<Message[]>([]), open: ref<Message[]>([]), dead: ref<Message[]>([]), ceo: ref<Message[]>([]) };
const arrivals = ref<ApiEvent[]>([]);
const routines = ref<Routine[]>([]);
const none = () => ({ data: ref([]), error: ref(null) });
vi.mock('@/api/queries', () => ({
  useExecution: () => ({ data: ref(undefined), error: ref(null), isFetching: ref(false), refetch: vi.fn() }),
  LIST_CAP: 1000,
  THREAD_CAP: 500,
  useOutside: () => ({ data: ref({ connections: [], web: true, backends: [] }), error: ref(null) }),
  useConnections: () => ({ data: ref([]), error: ref(null) }),
  useOutgoing: () => ({ data: ref([]), error: ref(null) }),
  useConnectionCalls: () => ({ data: ref([]), isPending: ref(false), error: ref(null) }),
  useSnapshot: () => ({ data: office, error: ref(null) }),
  useTeam: (id: () => string) => computed(() => withPast(office.value?.workers.filter(w => w.projectId === id()) ?? [], [])),
  CHAT_CAP: 100,
  HISTORY_CAP: 500,
  useInbox: () => ({ data: inbox, error: ref(null) }),
  useChat: () => ({ data: chat, error: ref(null) }),
  useHistory: () => ({
    data: ref([
      { seq: 1, threadId: 't', role: 'user', content: 'Move it', createdAt: '2026-01-01' },
      { seq: 2, threadId: 't', role: 'assistant', content: 'Moved.', actions: ['write_file a'], createdAt: '2026-01-02' },
    ]),
    error: ref(null),
    isFetching: ref(false),
  }),
  useCheckpoints: () => ({ data: checkpoints, error: ref(null) }),
  useDesktop: () => ({ data: ref({ available: true, here: true, editor: 'zed', editors: [{ id: 'zed', name: 'Zed' }] }), error: ref(null) }),
  useSavePoints: () => ({ data: ref([]), error: ref(null) }),
  useFiles: () => ({ data: ref({ folder: '', entries: [{ path: 'shop.js', type: 'file', size: 5 }], count: 1, leftOut: [] }), error: ref(null), isLoading: ref(false) }),
  useFileText: () => ({ data: ref(undefined), error: ref(null), isLoading: ref(false) }),
  usePendingStaff: () => ({ data: staff, error: ref(null) }),
  useProjects: () => ({ data: ref(office.value?.projects), error: ref(null) }),
  MAIL_CAP: 100,
  useMail: (which: keyof typeof mail) => ({ data: mail[which], error: ref(null) }),
  useMessage: (id: () => string) => ({ data: computed(() => mail.all.value.find(m => m.id === id())), error: ref(null) }),
  useArrivals: () => ({ data: arrivals, error: ref(null) }),
  addressOf: (id: string) => (id === 'ceo' ? id : `worker:${id}`),
  useRoutines: () => ({ data: routines, error: ref(null) }),
  useRoutineRuns: none,
  useStatus: () => ({ data: status, error: ref(null) }),
  useTasks: () => ({ data: tasks, error: ref(null) }),
  useProject: () => ({ data: ref({ project: office.value?.projects[0], etag: '1' }), error: ref(null) }),
  useAnswers: () => ({ data: ref({ questions: [{ question: 'Which port?', kind: 'question' }], notes: '' }), error: ref(null) }),
  usePlan: () => ({ data: ref({ plan: 'First the port.' }), error: ref(null) }),
  useTasksOf: (ids: () => string[]) => ({
    tasks: computed(() => new Map(ids().flatMap(id => (tasks.value && !unread.value ? [[id, tasks.value.filter(t => t.projectId === id)]] : [])))),
    errors: computed(() => new Map(unread.value ? ids().map(id => [id, unread.value]) : [])),
  }),
  useBenchmarkRuns: () => ({ data: ref({ items: [], starting: false }), isLoading: ref(false) }),
  useBenchmarkVerdicts: () => ({ data: ref({ models: [], tests: [], judged: [] }), error: ref(null) }),
  useBenchmarks: () => ({ data: ref({ results: [], invalid: [] }), error: ref(null) }),
  useNotesOf: (ids: () => string[]) => ({
    notes: computed(() => new Map(unread.value ? [] : ids().map(id => [id, notes.value.filter(() => id === 'p1')]))),
    errors: computed(() => new Map(unread.value ? ids().map(id => [id, unread.value]) : [])),
  }),
  useNotes: (_project: () => string | undefined, id: { value: string | undefined }) => ({
    data: computed(() => (id.value === undefined ? undefined : { ...notes.value.find(n => n.id === id.value), markdown: '## 2026-01-02T10:00:00.000Z\n\nThe port is 8080.', truncated: false })),
    error: ref(null),
    isLoading: ref(false),
  }),
  useMemory: () => ({ data: ref({ items: [{ id: 'M1', text: 'I write British English', createdAt: '2026-01-01', updatedAt: '2026-01-01' }], max: 20 }), error: ref(null) }),
  useMemoryProposals: (enabled: { value: boolean } = { value: true }) => ({ data: computed(() => (enabled.value ? { items: suggested.value, enabled: true } : undefined)), error: ref(null) }),
  useLessonProposals: (enabled: { value: boolean } = { value: true }) => ({ data: computed(() => (enabled.value ? drafts.value : undefined)), error: ref(null) }),
  useLessons: () => ({ data: ref({ lessons: [{ id: 'l1', position: 'coder', text: 'Sort a copy.', level: 'user', file: 'lessons.md', used: true }], maxPerPosition: 5 }), error: ref(null) }),
  useThreads: () => ({ data: threads, error: ref(null) }),
  useThread: none,
  useUsage: (id: () => string) => ({ data: computed(() => usages.value.get(id())), error: ref(null) }),
  usePositions: () => ({ data: positions, error: ref(null) }),
  // Only what is asked for
  useUsages: (ids: () => string[]) => computed(() => new Map([...usages.value].filter(([id]) => ids().includes(id)))),
}));
const lacks = vi.hoisted(() => new Set<string>());
vi.mock('@/api/client', () => ({ may: (scope: string) => !lacks.has(scope), describeError: String, api }));
vi.mock('@/api/settings', async original => ({
  ...(await original<object>()),
  usePositionDetail: (id: () => string | undefined) => ({
    data: computed(() => {
      const position = positions.value.get(id() ?? '');
      return position && { position: { ...position, yaml: `id: ${position.id}\nname: ${position.name}\n` }, etag: '1' };
    }),
    error: ref(null),
    isLoading: ref(false),
  }),
  usePlaybooks: (enabled: () => boolean = () => true) => ({
    data: computed(() => (toValue(enabled) ? [{ id: 'tests', title: 'Write tests', when: 'when you write code', level: 'builtin', version: 1, file: 'tests.md' }] : undefined)),
    error: ref(null),
    isLoading: ref(false),
  }),
  usePlaybook: (id: { value: string | undefined }) => ({ data: computed(() => (id.value === undefined ? undefined : { body: 'See it **fail** first.' })), error: ref(null), isLoading: ref(false) }),
  useSettingsSchema: () => ({ data: settingsSchema, error: ref(null), isLoading: ref(false) }),
  useSettings: () => ({ data: settings, error: ref(null), isLoading: ref(false) }),
  // Only when it is asked for
  useBackends: (enabled: () => boolean = () => true) => ({ data: computed(() => (toValue(enabled) ? backends.value : undefined)), error: ref(null), isLoading: ref(false) }),
  useWebSearch: (enabled: () => boolean = () => true) => ({ data: computed(() => (toValue(enabled) ? webSearch.value : undefined)), error: ref(null) }),
  useCredit: () => ({ data: ref({ state: 'told', amounts: [{ amount: 5, unit: 'USD' }], read_at: new Date().toISOString() }), error: ref(null), isFetching: ref(false) }),
  useCeoModel: () => ({ data: ref(undefined), error: ref(null) }),
  useModels: () => ({ data: ref(undefined), error: ref(null), isLoading: ref(false) }),
  useProviders: () => ({ data: ref([]), error: ref(null) }),
}));

const { default: OfficeView } = await import('@/views/OfficeView.vue');
const { forgetDrafts } = await import('@/lib/drafts');
const { room, shell } = await import('@/office/view-options');

const snapshot = () =>
  ({
    seq: 1,
    projects: [{ id: 'p1', name: 'Atlas', status: 'executing', createdAt: '2026-01-01' }],
    workers: [
      { id: 'w1', name: 'Ada', position: 'coder', role: 'worker', status: 'working', waitReason: null, projectId: 'p1' },
    ],
  }) as unknown as Snapshot;

async function open(address = '/office') {
  const page = { template: '<i />' };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/office', component: page }, { path: '/:rest(.*)', component: page }],
  });
  await router.push(address);
  const view = mount(OfficeView, { global: { plugins: [router, VueQueryPlugin] }, attachTo: document.body });
  await flushPromises();
  return { view, router };
}
async function resize(wide: boolean) {
  width.wide = wide;
  width.changed.forEach(f => f());
  await flushPromises();
}
async function press(key: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  await flushPromises();
}
const running = () => games.filter(g => g.destroy.mock.calls.length === 0);

beforeEach(() => {
  document.body.innerHTML = '';
  games.length = 0;
  width.wide = true;
  width.changed.clear();
  office.value = snapshot();
  status.value = undefined;
  tasks.value = [];
  threads.value = [];
  inbox.value = [];
  staff.value = [];
  Object.values(mail).forEach(m => (m.value = []));
  arrivals.value = [];
  Object.assign(live, { known: true, status: 'live', seq: undefined });
  chat.value = { sent: [], received: [], toCeo: [], fromCeo: [] };
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  forgetDrafts();
  localStorage.clear();
});

describe('OfficeView', () => {
  it('applies Draw less immediately in the building and on a floor without restarting', async () => {
    const { view, router } = await open();
    const game = running()[0]!;
    expect(game.options.drawLess).toBe(false);
    const button = () => view.findAll('button').find(own => own.text() === 'Draw less')!;
    expect(button().attributes('aria-pressed')).toBe('false');
    await button().trigger('click');
    expect(game.setDrawLess).toHaveBeenLastCalledWith(true);
    expect(localStorage.getItem('aio.office.draw-less')).toBe('on');
    await router.push('/office?floor=project-p1');
    await flushPromises();
    await button().trigger('click');
    expect(game.setDrawLess).toHaveBeenLastCalledWith(false);
    expect(running()).toEqual([game]);
    view.unmount();
  });

  it('starts the game again when the window is wide again', async () => {
    const { view } = await open();
    expect(running()).toHaveLength(1);
    await resize(false);
    expect(running()).toHaveLength(0);
    expect(view.text()).toContain('1024 pixels');
    await resize(true);
    expect(running()).toHaveLength(1);
    expect(running()[0]!.parent).toBe(view.get('.stage').element);
    view.unmount();
    expect(running()).toHaveLength(0);
  });

  it('starts when a narrow window becomes wide', async () => {
    width.wide = false;
    const { view } = await open();
    expect(games).toHaveLength(0);
    await resize(true);
    expect(running()).toHaveLength(1);
    view.unmount();
  });

  it('starts nothing when left while the game loads', async () => {
    const view = mount(OfficeView, {
      global: { plugins: [createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: {} }] })] },
    });
    view.unmount();
    await flushPromises();
    expect(games).toHaveLength(0);
  });

  it('waits for the office before drawing it', async () => {
    office.value = undefined;
    const { view } = await open();
    expect(games).toHaveLength(0);
    office.value = snapshot();
    await flushPromises();
    expect(running()[0]!.shown).toMatchObject({ kind: 'building' });
    view.unmount();
  });

  it("cancels a project from its floor, once that is confirmed", async () => {
    const { view } = await open('/office?floor=project-p1');
    const button = () => view.findAll('.side button').find(b => b.text() === 'Cancel project');
    expect(view.findAll('.side button').some(b => b.text() === 'Change folder')).toBe(true);
    await button()!.trigger('click');
    await flushPromises();
    const dialog = document.querySelector('.dialog')!;
    expect(dialog.textContent).toContain('Cancel Atlas?');
    expect(dialog.textContent).toContain('Keep it');
    expect(api.postProjectsByIdCancel).not.toHaveBeenCalled();
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(api.postProjectsByIdCancel).toHaveBeenCalledWith('p1');

    office.value = { ...snapshot(), projects: [{ ...snapshot().projects[0]!, status: 'cancelled' }] };
    await flushPromises();
    expect(button()).toBeUndefined();
    view.unmount();
  });

  it('goes to a floor by its button, a click in the building, and the keys', async () => {
    const { view, router } = await open();
    const at = () => router.currentRoute.value.query['floor'];
    const [game] = running();
    await view.findAll('button.floor').find(b => b.text().includes('Atlas'))!.trigger('click');
    await flushPromises();
    expect(at()).toBe('project-p1');
    expect(game!.shown).toMatchObject({ kind: 'floor', map: 'project', people: [{ id: 'w1' }] });
    expect(view.get('.side').text()).toContain('Ada');
    expect(view.get('[aria-current]').text()).toContain('Atlas');

    await press('PageDown');
    expect(at()).toBe('lab');
    await press('Escape');
    expect(at()).toBeUndefined();
    expect(game!.shown.kind).toBe('building');
    game!.options.onFloor('penthouse');
    await flushPromises();
    expect(at()).toBe('penthouse');
    expect(game!.shown).toMatchObject({ kind: 'floor', map: 'penthouse' });
    view.unmount();
  });

  it('has "Whole building" go out to it, and fit it to the view once there', async () => {
    const { view, router } = await open('/office?floor=project-p1');
    const [game] = running();
    const button = view.findAll('button').find(b => b.text() === 'Whole building')!;
    expect(button.attributes('aria-current')).toBeUndefined();
    await button.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query['floor']).toBeUndefined();
    expect(button.attributes('aria-current')).toBe('location');
    expect(game!.overview).not.toHaveBeenCalled();
    await button.trigger('click');
    expect(game!.overview).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('marks the same person on the floor and in the list', async () => {
    const { view } = await open('/office?floor=project-p1');
    const [game] = running();
    game!.options.onPerson('w1');
    await flushPromises();
    expect(view.get('.person').attributes('aria-pressed')).toBe('true');
    expect(game!.shown).toMatchObject({ marked: 'w1' });
    await view.get('.person').trigger('click');
    expect(game!.shown).toMatchObject({ marked: undefined });
    view.unmount();
  });

  it('opens someone beside the floor, until they are let go', async () => {
    const task = { id: 't', title: 'Move the port', owner: 'w1', status: 'in_progress', updatedAt: '2026-01-01' } as Task;
    tasks.value = [task, { ...task, id: 'u', title: 'Not its own', owner: 'w2' }];
    const { view } = await open('/office?floor=project-p1');
    const [game] = running();
    game!.options.onPerson('w1');
    await flushPromises();
    const panel = view.get('.opened');
    expect(panel.attributes('aria-label')).toBe('Ada');
    expect(panel.text()).toContain('Pause');
    expect(panel.text()).toContain('Move the port');
    expect(panel.text()).not.toContain('Not its own');
    expect(document.activeElement).toBe(panel.get('.content').element);
    office.value = { ...snapshot(), workers: [] };
    await flushPromises();
    expect(view.find('.opened').exists()).toBe(false);
    view.unmount();
  });

  it.each([
    ['whiteboard', 'Whiteboard', 'Move the port'],
    ['plan', 'Meeting table', 'First the port.'],
    ['postbox', 'Post box', 'No messages yet'],
    ['boxes', 'Finished work', 'Nothing is finished yet'],
    ['sign', 'Floor sign', 'Project page'],
  ])('opens the %s from the floor and from the list', async (opens, name, text) => {
    tasks.value = [{ id: 't', title: 'Move the port', status: 'todo', updatedAt: '2026-01-01' } as Task];
    const { view } = await open('/office?floor=project-p1');
    running()[0]!.options.onOpen(opens);
    await flushPromises();
    expect(view.get('.opened').attributes('aria-label')).toBe(name);
    expect(view.get('.opened').text()).toContain(text);
    const button = view.findAll('.things button').find(b => b.text() === name)!;
    expect(button.attributes('aria-pressed')).toBe('true');
    await button.trigger('click');
    expect(view.find('.opened').exists()).toBe(false);
    view.unmount();
  });

  it('has the files of the project with its finished work', async () => {
    const { view } = await open('/office?floor=project-p1');
    running()[0]!.options.onOpen('boxes');
    await flushPromises();
    await view.findAll('.opened [role="tab"]').find(t => t.text() === 'Files')!.trigger('mousedown', { button: 0 });
    await flushPromises();
    expect(view.get('.opened').text()).toContain('shop.js');
    expect(view.get('.opened').text()).toContain('Open the folder');
    view.unmount();
  });

  it('opens nothing for an object it does not know', async () => {
    const { view } = await open('/office?floor=project-p1');
    for (const id of ['jukebox', 'toString']) running()[0]!.options.onOpen(id);
    await flushPromises();
    expect(view.find('.opened').exists()).toBe(false);
    view.unmount();
  });

  it('leaves with Esc one step at a time: the text, the panel, the floor', async () => {
    const { view, router } = await open('/office?floor=project-p1');
    const at = () => router.currentRoute.value.query['floor'];
    running()[0]!.options.onOpen('postbox');
    await flushPromises();
    const escape = async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flushPromises();
    };
    view.get<HTMLTextAreaElement>('.opened textarea').element.focus();
    await escape();
    expect(document.activeElement).toBe(view.get('.opened > .content').element);
    await escape();
    expect(view.find('.opened').exists()).toBe(false);
    expect(at()).toBe('project-p1');
    await escape();
    expect(at()).toBeUndefined();
    view.unmount();
  });

  it('keeps the keys in the panel when another one is opened from the list', async () => {
    const { view, router } = await open('/office?floor=project-p1');
    for (const name of ['Post box', 'Meeting table']) {
      const button = view.findAll<HTMLButtonElement>('.things button').find(b => b.text() === name)!;
      button.element.focus();
      await button.trigger('click');
      await flushPromises();
      expect(view.get('.opened').attributes('aria-label')).toBe(name);
      expect(document.activeElement).toBe(view.get('.opened > .content').element);
    }
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }));
    await flushPromises();
    expect(router.currentRoute.value.query['floor']).toBe('project-p1');
    expect(view.find('.opened').exists()).toBe(true);
    view.unmount();
  });

  it('keeps a message being written, and its conversation, when the panel goes', async () => {
    const thread = (threadId: string, lastAt: string) => ({ threadId, subject: threadId, messages: 1, open: 0, lastAt }) as Thread;
    threads.value = [thread('new', '2026-01-02'), thread('old', '2026-01-01')];
    const { view } = await open('/office?floor=project-p1');
    const { options } = running()[0]!;
    const postbox = async () => {
      options.onOpen('postbox');
      await flushPromises();
    };
    const current = () => view.get('.thread[aria-current="true"]').text();
    await postbox();
    expect(current()).toContain('new');
    await view.findAll('.thread')[1]!.trigger('click');
    await view.get('.opened textarea').setValue('Half a message');
    options.onPerson('w1');
    await flushPromises();
    expect(view.find('.opened textarea').exists()).toBe(false);
    // Opened again before the conversations are known
    const known = threads.value;
    threads.value = undefined;
    await postbox();
    threads.value = known;
    await flushPromises();
    expect(view.get<HTMLTextAreaElement>('.opened textarea').element.value).toBe('Half a message');
    expect(current()).toContain('old');
    // With nothing written it starts at the latest again
    await view.get('.opened textarea').setValue('');
    options.onPerson('w1');
    await flushPromises();
    await postbox();
    expect(current()).toContain('new');
    view.unmount();
  });

  it('keeps what is typed in the post box while a message is on its way', async () => {
    const thread = (threadId: string, lastAt: string) => ({ threadId, subject: threadId, messages: 1, open: 0, lastAt }) as Thread;
    threads.value = [thread('new', '2026-01-02'), thread('old', '2026-01-01')];
    const { view } = await open('/office?floor=project-p1');
    running()[0]!.options.onOpen('postbox');
    await flushPromises();
    const field = (name: string) => view.get<HTMLInputElement>(`.opened [aria-label="${name}"]`);
    /** Sends a message, and does something before it has arrived. */
    const during = async (meanwhile: () => Promise<unknown>) => {
      let sent: (value: unknown) => void = () => {};
      api.postMessages.mockReturnValue(new Promise(resolve => (sent = resolve)));
      await field('Subject').setValue('Port');
      await field('Message').setValue('First.');
      await view.get('.opened form').trigger('submit');
      await meanwhile();
      sent({ id: 'm', threadId: 'new' });
      await flushPromises();
      return [field('Subject').element.value, field('Message').element.value, view.get('.thread[aria-current="true"] b').text()];
    };
    expect(await during(() => Promise.resolve())).toEqual(['', '', 'new']);
    expect(await during(() => field('Message').setValue('First. Second.'))).toEqual(['', 'Second.', 'new']);
    // The next one, in another conversation
    expect(
      await during(async () => {
        await view.findAll('.thread')[1]!.trigger('click');
        await field('Subject').setValue('Host');
        await field('Message').setValue('Other');
      })
    ).toEqual(['Host', 'Other', 'old']);
    view.unmount();
  });

  describe('at a worker\'s desk', () => {
    const message = (id: string, more: Partial<Message>) =>
      ({ id, seq: 1, subject: 'S', markdown: id, intent: 'request', status: 'completed', createdAt: '2026-01-01', ...more }) as Message;
    const desk = async (tab?: string) => {
      const { view } = await open('/office?floor=project-p1');
      running()[0]!.options.onPerson('w1');
      await flushPromises();
      if (tab !== undefined) await choose(view, tab);
      return view;
    };
    const choose = async (view: Awaited<ReturnType<typeof open>>['view'], name: string) => {
      await view.findAll('.opened [role="tab"]').find(t => t.text().startsWith(name))!.trigger('mousedown');
      await flushPromises();
    };
    const kinds = (view: Awaited<ReturnType<typeof desk>>) => view.findAll('.write .segmented button').map(b => b.text());

    it('asks, or only tells, within its project', async () => {
      const view = await desk('Chat');
      expect(kinds(view)).toEqual(['Ask', 'Note']);
      await view.get('.write textarea').setValue('Which port?\nAnd why?');
      await view.get('.write').trigger('submit');
      await flushPromises();
      expect(api.postMessages).toHaveBeenCalledWith({
        to: 'worker:w1', projectId: 'p1', subject: 'Which port?', markdown: 'Which port?\nAnd why?', intent: 'request',
      });
      expect(view.get<HTMLTextAreaElement>('.write textarea').element.value).toBe('');
      await view.findAll('.write .segmented button')[1]!.trigger('click');
      await view.get('.write textarea').setValue('Well done');
      await view.get('.write textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
      await flushPromises();
      expect(api.postMessages).toHaveBeenLastCalledWith(expect.objectContaining({ intent: 'inform', markdown: 'Well done' }));
      view.unmount();
    });

    it('keeps the text when it could not be sent, and when the panel goes', async () => {
      api.postMessages.mockRejectedValue(new Error('offline'));
      const view = await desk('Chat');
      await view.get('.write textarea').setValue('Which port?');
      await view.get('.write').trigger('submit');
      await flushPromises();
      expect(view.get('.write').text()).toContain('offline');
      running()[0]!.options.onOpen('boxes');
      await flushPromises();
      running()[0]!.options.onPerson('w1');
      await flushPromises();
      // On the tab it was left at
      expect(view.get<HTMLTextAreaElement>('.write textarea').element.value).toBe('Which port?');
      await choose(view, 'About');
      view.unmount();
    });

    it('opens at the question it waits with, and answers that', async () => {
      inbox.value = [{ id: 'q', senderId: 'worker:w1', senderName: 'Ada', text: 'Port?', projectId: 'p1', createdAt: '' }];
      chat.value.toCeo = [message('q', { subject: 'Question', status: 'awaiting_user', from: 'worker:w1', to: 'ceo' })];
      const { view } = await open('/office?floor=project-p1');
      // From what waits for the user, beside the floor
      await view.get('.side .writer').trigger('click');
      await flushPromises();
      expect(view.get('.bubble.asks').text()).toContain('Waits for your answer');
      expect(kinds(view)).toEqual(['Answer', 'Ask', 'Note']);
      await view.get('.write textarea').setValue('5310');
      await view.get('.write').trigger('submit');
      await flushPromises();
      expect(api.postInboxByIdRespond).toHaveBeenCalledWith('q', { response: '5310' });
      expect(api.postMessages).not.toHaveBeenCalled();
      view.unmount();
    });

    it('clears what was read from the inbox when asked to', async () => {
      chat.value.received = [message('a', { intent: 'response', status: 'pending' }), message('b', { intent: 'response', seq: 2 })];
      const view = await desk('Chat');
      expect(api.postInboxByIdDismiss).not.toHaveBeenCalled();
      await view.get('.inbox button').trigger('click');
      await flushPromises();
      expect(api.postInboxByIdDismiss.mock.calls).toEqual([['a']]);
      await choose(view, 'About');
      view.unmount();
    });

    const asks = (id: string, status: Message['status'] = 'awaiting_user') => {
      chat.value = { ...chat.value, toCeo: [message(id, { subject: 'Question', status })] };
      return flushPromises();
    };
    const pressed = (view: Awaited<ReturnType<typeof desk>>) =>
      view.findAll('.write .segmented [aria-pressed="true"]').map(b => b.text());

    it('sends what was begun as that, when a question arrives meanwhile', async () => {
      const view = await desk('Chat');
      await view.get('.write textarea').setValue('Also rename the module');
      await asks('q');
      expect(kinds(view)).toContain('Answer');
      expect(pressed(view)).toEqual(['Ask']);
      await view.get('.write').trigger('submit');
      await flushPromises();
      expect(api.postInboxByIdRespond).not.toHaveBeenCalled();
      expect(api.postMessages).toHaveBeenCalledWith(expect.objectContaining({ intent: 'request' }));
      // Nothing is being written now, so the question comes first
      expect(pressed(view)).toEqual(['Answer']);
      await choose(view, 'About');
      view.unmount();
    });

    it('asks what an answer is when its question is gone, also when there is another', async () => {
      await asks('q');
      const view = await desk('Chat');
      await view.get('.write textarea').setValue('5310');
      for (const [id, status] of [['q', 'completed'], ['q2', 'awaiting_user']] as const) {
        await asks(id, status);
        expect(pressed(view)).toEqual([]);
        expect(view.get('.hint').text()).toContain('no longer waits');
        await view.get('.write').trigger('submit');
        await flushPromises();
      }
      expect(api.postMessages).not.toHaveBeenCalled();
      expect(api.postInboxByIdRespond).not.toHaveBeenCalled();
      await view.findAll('.write .segmented button').find(b => b.text() === 'Answer')!.trigger('click');
      await view.get('.write').trigger('submit');
      await flushPromises();
      expect(api.postInboxByIdRespond).toHaveBeenCalledWith('q2', { response: '5310' });
      await choose(view, 'About');
      view.unmount();
    });

    it('keeps what is typed while a message is on its way', async () => {
      let sent: (value: unknown) => void = () => {};
      api.postMessages.mockReturnValue(new Promise(resolve => (sent = resolve)));
      const view = await desk('Chat');
      await view.get('.write textarea').setValue('First.');
      await view.get('.write').trigger('submit');
      await view.get('.write textarea').setValue('First.\nSecond.');
      sent({});
      await flushPromises();
      expect(view.get<HTMLTextAreaElement>('.write textarea').element.value).toBe('Second.');
      await choose(view, 'About');
      view.unmount();
    });

    it('clears the rest when one was dismissed elsewhere, and says so when one could not be', async () => {
      chat.value.received = ['a', 'b'].map(id => message(id, { intent: 'response', status: 'pending' }));
      api.postInboxByIdDismiss.mockImplementation((id: string) =>
        id === 'a' ? Promise.reject(new ApiRequestError('gone', 404)) : Promise.resolve({})
      );
      const view = await desk('Chat');
      await view.get('.inbox button').trigger('click');
      await flushPromises();
      expect(api.postInboxByIdDismiss.mock.calls).toEqual([['a'], ['b']]);
      expect(view.get('.chat').text()).not.toContain('gone');
      api.postInboxByIdDismiss.mockRejectedValue(new Error('offline'));
      await view.get('.inbox button').trigger('click');
      await flushPromises();
      expect(view.get('.chat').text()).toContain('offline');
      await choose(view, 'About');
      view.unmount();
    });

    it('goes to the chat from what waits for the user when its panel is open already', async () => {
      const view = await desk('About');
      inbox.value = [{ id: 'q', senderId: 'worker:w1', senderName: 'Ada', text: 'Port?', projectId: 'p1', createdAt: '' }];
      await flushPromises();
      for (let i = 0; i < 2; i++) {
        await choose(view, 'About');
        await view.get('.side .writer').trigger('click');
        await flushPromises();
        expect(view.get('.opened [role="tab"][aria-selected="true"]').text()).toContain('Chat');
      }
      view.unmount();
    });

    it('shows its turns, the latest first', async () => {
      const view = await desk('History');
      expect(view.findAll('.entry').map(e => e.text())).toEqual([expect.stringContaining('Moved.'), expect.stringContaining('Move it')]);
      expect(view.get('.history').text()).toContain('1 action');
      await choose(view, 'About');
      view.unmount();
    });

    it('reloads it, and says what came of that', async () => {
      api.postWorkersByIdReload.mockResolvedValue({ id: 'w1', from: '1', to: '1', moved: false });
      const view = await desk();
      await view.findAll('.opened button').find(b => b.text() === 'Reload')!.trigger('click');
      await flushPromises();
      const dialog = document.querySelector('.dialog')!;
      expect(dialog.textContent).toContain('Reload Ada?');
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await flushPromises();
      expect(api.postWorkersByIdReload).toHaveBeenCalledWith('w1');
      expect(view.get('.opened [role="status"]').text()).toContain('already has the latest');
      view.unmount();
    });
  });

  it('waits to know who is on a break before it draws anyone, unless the daemon is away', async () => {
    Object.assign(live, { known: false, status: 'connecting' });
    const idle = { ...snapshot().workers[0]!, status: 'idle' };
    office.value = { ...snapshot(), workers: [idle] } as Snapshot;
    const { view } = await open('/office?floor=project-p1');
    expect(games).toHaveLength(0);
    stream.recentEvents.value = [{ type: 'turn.finished', worker_id: 'w1', ts: new Date().toISOString() }];
    live.known = true;
    await flushPromises();
    expect(running()[0]!.shown).toMatchObject({ people: [{ id: 'w1' }], away: [] });
    view.unmount();
    Object.assign(live, { known: false, status: 'offline' });
    const again = await open('/office?floor=project-p1');
    expect(running()).toHaveLength(1);
    again.view.unmount();
    Object.assign(live, { known: true, status: 'live' });
    stream.recentEvents.value = [];
  });

  describe('what happens on a floor', () => {
    const sent = (from: string, to: string, subject: string) =>
      ({ type: 'message.sent', data: { messageId: 'm', from, to, subject } }) as Partial<ApiEvent>;
    const both = () => {
      const office = snapshot();
      return { ...office, workers: [office.workers[0]!, { ...office.workers[0]!, id: 'w2', name: 'Bo' }] };
    };

    it('has someone walk over, and shows what they say once they are there', async () => {
      office.value = both();
      const { view } = await open('/office?floor=project-p1');
      const [game] = running();
      await happens(sent('worker:w1', 'worker:w2', 'Task 3: Move the port'));
      expect(game!.reactions).toMatchObject([{ kind: 'visit', from: 'w1', to: 'w2', text: 'Task 3: Move the port' }]);
      expect(api.getMessagesById).not.toHaveBeenCalled();
      expect(view.find('.say').exists()).toBe(false);
      game!.options.onLabels([{ id: 'w1', x: 10, y: 10 }]);
      game!.options.onSay('w1', 'Task 3: Move the port', undefined);
      await flushPromises();
      expect(view.get('.say').text()).toBe('Task 3: Move the port');
      view.unmount();
      expect(stream.heard.size).toBe(0);
    });

    it('says the first words of a message whose subject tells nothing', async () => {
      office.value = both();
      const { view } = await open('/office?floor=project-p1');
      api.getMessagesById.mockResolvedValueOnce({ markdown: '**The port** is 5310.\nBye' }).mockRejectedValueOnce(new Error('gone'));
      await happens(sent('worker:w1', 'worker:w2', 'Note'));
      await happens(sent('worker:w1', 'worker:w2', 'Note'));
      expect(running()[0]!.reactions.map(r => r.kind === 'visit' && r.text)).toEqual(['The port is 5310.', 'Note']);
      view.unmount();
    });

    it('shows the tool someone uses, and that it failed', async () => {
      const { view } = await open('/office?floor=project-p1');
      running()[0]!.options.onLabels([{ id: 'w1', x: 10, y: 10 }]);
      await happens({ type: 'tool.call', worker_id: 'w1', data: { tool: 'execute_code', ok: false } });
      expect(view.get('.tool').classes()).toContain('tone-danger');
      expect(view.find('.tag.name').exists()).toBe(false);
      view.unmount();
    });

    it('lets who is idle for a minute go on a break, with their panel still open', async () => {
      const idle = (ts: string) => [{ type: 'turn.finished', worker_id: 'w1', ts }];
      const ada = { ...snapshot().workers[0]!, status: 'idle' };
      office.value = { ...snapshot(), workers: [ada] };
      stream.recentEvents.value = idle(new Date(Date.now() - 58_000).toISOString());
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
      const { view } = await open('/office?floor=project-p1');
      const [game] = running();
      game!.options.onPerson('w1');
      await flushPromises();
      expect(game!.shown).toMatchObject({ people: [{ id: 'w1' }], away: [] });
      vi.advanceTimersByTime(5000);
      await flushPromises();
      expect(game!.shown).toMatchObject({ people: [], away: [{ id: 'w1' }] });
      expect(view.get('.side').text()).toMatch(/In the lounge|On the roof/);
      expect(view.get('.opened').attributes('aria-label')).toBe('Ada');
      // Work brings them back at once
      office.value = snapshot();
      await flushPromises();
      expect(game!.shown).toMatchObject({ people: [{ id: 'w1' }], away: [] });
      view.unmount();
      vi.useRealTimers();
      stream.recentEvents.value = [];
    });
  });

  describe('the view options', () => {
    const full = { element: null as Element | null };
    const change = (to: Element | null) => {
      full.element = to;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
    const lock = vi.fn(() => Promise.resolve());
    const exit = vi.fn(() => change(null));
    beforeEach(() => {
      full.element = null;
      Object.defineProperties(document, {
        fullscreenEnabled: { value: true, configurable: true },
        fullscreenElement: { get: () => full.element, configurable: true },
        exitFullscreen: { value: exit, configurable: true },
      });
      document.documentElement.requestFullscreen = () => change(document.documentElement);
      Object.defineProperty(navigator, 'keyboard', { value: { lock, unlock: vi.fn() }, configurable: true });
      [lock, exit].forEach(f => f.mockClear());
    });
    const choose = async (view: Awaited<ReturnType<typeof open>>['view'], name: string) => {
      await view.findAll('[aria-label="View"] button').find(b => b.text() === name)!.trigger('click');
      await flushPromises();
    };

    it('remember theatre, and hold only while the building is shown', async () => {
      const { view } = await open();
      expect(room.value).toBe('normal');
      await choose(view, 'Theatre');
      expect([room.value, localStorage.getItem('aio.office.view')]).toEqual(['theatre', 'theatre']);
      // Too narrow for the building: the menu is needed
      await resize(false);
      expect(room.value).toBe('normal');
      await resize(true);
      expect(room.value).toBe('theatre');
      shell.menu = true;
      await press('Escape');
      expect(shell.menu).toBe(false);
      view.unmount();
      expect(room.value).toBe('normal');
      const again = await open();
      expect(room.value).toBe('theatre');
      await choose(again.view, 'Normal');
      expect([room.value, localStorage.getItem('aio.office.view')]).toEqual(['normal', null]);
      again.view.unmount();
    });

    it('go to fullscreen, where Esc closes what is open first', async () => {
      const { view, router } = await open('/office?floor=project-p1');
      await choose(view, 'Theatre');
      await choose(view, 'Fullscreen');
      expect(room.value).toBe('fullscreen');
      expect(lock).toHaveBeenCalledWith(['Escape']);
      expect(localStorage.getItem('aio.office.view')).toBe('theatre');
      running()[0]!.options.onPerson('w1');
      await flushPromises();
      await press('Escape');
      expect(view.find('.opened').exists()).toBe(false);
      await press('Escape');
      expect(router.currentRoute.value.query['floor']).toBeUndefined();
      expect(room.value).toBe('fullscreen');
      await press('Escape');
      // Back to the view before it
      expect(room.value).toBe('theatre');
      await choose(view, 'Normal');
      view.unmount();
    });

    it('leave fullscreen with the page, and do without where there is none', async () => {
      const { view } = await open();
      await choose(view, 'Fullscreen');
      view.unmount();
      expect(exit).toHaveBeenCalledOnce();
      document.documentElement.requestFullscreen = () => Promise.reject(new Error('no'));
      const second = await open();
      await choose(second.view, 'Fullscreen');
      expect(room.value).toBe('normal');
      second.view.unmount();
      Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true });
      const third = await open();
      expect(third.view.findAll('[aria-label="View"] button').map(b => b.text())).toEqual(['Normal', 'Theatre']);
      third.view.unmount();
    });
  });

  it('leaves the keys to a dialog that asks something', async () => {
    const { view, router } = await open('/office?floor=project-p1');
    running()[0]!.options.onPerson('w1');
    await flushPromises();
    await view.findAll('.opened button').find(b => b.text() === 'Terminate')!.trigger('click');
    await flushPromises();
    expect(document.querySelector('.overlay')).not.toBeNull();
    await press('PageDown');
    expect(router.currentRoute.value.query['floor']).toBe('project-p1');
    // Closes the dialog alone
    await press('Escape');
    expect(document.querySelector('.overlay')).toBeNull();
    expect(view.find('.opened').exists()).toBe(true);
    view.unmount();
  });

  it('puts the tasks on the whiteboard once they are known', async () => {
    tasks.value = undefined;
    const { view } = await open('/office?floor=project-p1');
    expect(running()[0]!.shown).toMatchObject({ work: undefined });
    tasks.value = [{ id: 't', status: 'done' } as Task];
    await flushPromises();
    expect(running()[0]!.shown).toMatchObject({ work: { todo: 0, doing: 0, done: 1 } });
    view.unmount();
  });

  it('names the one pointed at, on the floor and in the list', async () => {
    const { view } = await open('/office?floor=project-p1');
    const { options } = running()[0]!;
    options.onLabels([{ id: 'w1', x: 5, y: 6 }]);
    await flushPromises();
    expect(view.find('.tag.name').exists()).toBe(false);
    options.onPoint('w1');
    await flushPromises();
    expect(view.get('.tag.name').text()).toContain('Ada');
    options.onPoint(undefined);
    await view.get('.person').trigger('pointerenter');
    expect(view.get('.tag.name').text()).toContain('Ada');
    view.unmount();
  });

  it('remembers who sits where, on the floors there are', async () => {
    const { view } = await open('/office?floor=project-p1');
    running()[0]!.options.onSeats(new Map([['project-p1', new Map([['w1', 4]])], ['project-old', new Map([['x', 1]])]]));
    view.unmount();
    const again = await open('/office?floor=project-p1');
    expect(running()[0]!.options.seats).toEqual(new Map([['project-p1', new Map([['w1', 4]])]]));
    again.view.unmount();
  });

  it('shows the building for a floor that is gone or not built', async () => {
    for (const id of ['project-gone', 'cellar']) {
      const { view } = await open(`/office?floor=${id}`);
      expect(running()[0]!.shown.kind).toBe('building');
      view.unmount();
    }
    const { view } = await open('/office?floor=project-p1');
    expect(running()[0]!.shown.kind).toBe('floor');
    office.value = { ...snapshot(), projects: [] };
    await flushPromises();
    expect(running()[0]!.shown.kind).toBe('building');
    view.unmount();
  });

  it('leaves PgUp and PgDn to a list of people that scrolls', async () => {
    const { view, router } = await open('/office?floor=project-p1');
    const at = () => router.currentRoute.value.query['floor'];
    const side = view.get('.side').element;
    const page = async () => {
      const event = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true });
      view.get('.person').element.dispatchEvent(event);
      await flushPromises();
      return event.defaultPrevented;
    };
    Object.defineProperty(side, 'clientHeight', { value: 100 });
    Object.defineProperty(side, 'scrollHeight', { value: 300, configurable: true });
    expect(await page()).toBe(false);
    expect(at()).toBe('project-p1');
    Object.defineProperty(side, 'scrollHeight', { value: 100 });
    expect(await page()).toBe(true);
    expect(at()).toBe('lab');
    view.unmount();
  });

  it('passes the wheel over a label on to the drawing', async () => {
    const { view } = await open();
    const [game] = running();
    const canvas = game!.parent.appendChild(document.createElement('canvas'));
    const got: WheelEvent[] = [];
    canvas.addEventListener('wheel', e => got.push(e));
    game!.options.onLabels([{ id: 'lobby', x: 10, y: 10 }]);
    await flushPromises();
    const event = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
    view.get('.tag').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(got).toMatchObject([{ deltaY: -120 }]);
    view.unmount();
  });

  it('takes the CEO from the status of a daemon that has it nowhere else', async () => {
    status.value = { ceo: { name: 'Chief', backend: 'b', model: 'm', status: 'idle', queueDepth: 0 } } as OfficeStatus;
    const { view } = await open('/office?floor=penthouse');
    expect(running()[0]!.shown).toMatchObject({ people: [{ id: 'ceo' }] });
    expect(view.get('.side').text()).not.toContain('token');
    view.unmount();
  });

  it('brings the floor up to date with the office', async () => {
    const { view } = await open('/office?floor=project-p1');
    const now = snapshot();
    now.workers[0]!.status = 'paused';
    office.value = now;
    await flushPromises();
    expect(running()[0]!.shown).toMatchObject({ people: [{ id: 'w1', status: 'paused' }] });
    expect(view.get('.person').text()).toContain('Paused');
    view.unmount();
  });

  describe('the lobby', () => {
    const things = (view: Awaited<ReturnType<typeof open>>['view']) => view.findAll('.things button').map(b => b.text());
    const show = async (id: string) => {
      running()[0]!.options.onOpen(id);
      await flushPromises();
    };

    it('lists the floors, and who came and went', async () => {
      status.value = { isActive: true, scheduler: { running: ['w1', 'w2'], standing: ['w2'], waiting: [], faults: [] }, sandboxes: { running: 1, waiting: 1, lacks: 'number' } } as unknown as OfficeStatus;
      arrivals.value = [
        { seq: 1, ts: '2026-01-01', type: 'worker.hired', worker_id: 'w1', project_id: 'p1', data: { name: 'Ada', position: 'coder' } },
        { seq: 2, ts: '2026-01-02', type: 'worker.terminated', worker_id: 'w0', project_id: 'gone', data: { name: 'Bo' } },
      ] as ApiEvent[];
      const { view, router } = await open('/office?floor=lobby');
      expect(running()[0]!.shown).toMatchObject({ map: 'lobby', dark: false });
      expect(things(view)).toEqual(['Reception', 'Directory', 'Mail room', 'Plaques', 'Calendar', 'Delivery table', 'Front door']);
      await show('directory');
      const panel = view.get('.opened');
      expect(panel.get('.note').text()).toContain('1 at work, 0 waiting for a turn. 1 waiting for room on this PC: 1 sandbox runs.');
      expect(panel.findAll('.passed').map(p => p.text().split(' · ')[0]!.trim())).toEqual(['Bo left', 'Ada was hired as coder, Atlas']);
      await panel.findAll('.line').find(l => l.text().includes('Atlas'))!.trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      view.unmount();
    });

    it('says what is waited for, and since when', async () => {
      status.value = { isActive: true, scheduler: { running: [], standing: [], waiting: [], faults: [], unreachable: [{ backend: 'lmstudio', since: '2026-12-30T10:00:00.000Z', error: 'refused' }] } } as unknown as OfficeStatus;
      const { view } = await open('/office?floor=lobby');
      await show('directory');
      expect(view.get('.opened .note').text()).toContain('waiting for lmstudio, which can’t be reached since');
      view.unmount();
    });

    it('opens only its own things', async () => {
      const { view } = await open('/office?floor=lobby');
      await show('tray');
      expect(view.find('.opened').exists()).toBe(false);
      view.unmount();
    });

    it('shows who walks through, with their name', async () => {
      const { view } = await open('/office?floor=lobby');
      const [game] = running();
      await happens({ type: 'worker.hired', worker_id: 'w9', project_id: 'p1', data: { name: 'Cy', position: 'tester' } });
      expect(game!.reactions).toMatchObject([{ kind: 'pass', who: 'w9', way: 'in' }]);
      expect(view.find('.tag.name').exists()).toBe(false);
      game!.options.onLabels([{ id: 'w9', x: 1, y: 2 }]);
      await flushPromises();
      expect(view.get('.tag.name').text()).toBe('Cytester, Atlas');
      await happens({ type: 'worker.terminated', worker_id: 'w9', project_id: 'p1', data: { name: 'Cy' } });
      expect(view.get('.tag.name').text()).toBe('Cyleaves Atlas');
      view.unmount();
      // Elsewhere nobody comes by
      const again = await open('/office?floor=lounge');
      await happens({ type: 'worker.hired', worker_id: 'w9', data: { name: 'Cy' } });
      expect(running()[0]!.reactions).toEqual([]);
      again.view.unmount();
    });

    it('goes dark with the daemon, and shows undeliverable mail and completed projects', async () => {
      office.value = { ...snapshot(), projects: [{ ...snapshot().projects[0]!, status: 'completed', description: 'A site', updatedAt: '2026-01-02' }] };
      mail.dead.value = [{ id: 'm', seq: 1, from: 'worker:w1', to: 'worker:gone', subject: 'Port', markdown: '5310', createdAt: '2026-01-01' } as Message];
      const { view } = await open('/office?floor=lobby');
      const [game] = running();
      expect(game!.shown).toMatchObject({ signs: { undeliverable: 1, plaques: 1, note: false } });
      expect(things(view)[2]).toMatch(/^Mail room\s*1 undeliverable$/);
      await show('mail');
      await view.findAll('.opened [role="tab"]')[2]!.trigger('mousedown');
      await flushPromises();
      expect(view.get('.opened .mail').text()).toContain('Ada → gone');
      // Looked at, the bin is empty, until something else lands in it
      expect(game!.shown).toMatchObject({ signs: { undeliverable: 0 } });
      expect(things(view)[2]).toBe('Mail room');
      await show('directory');
      mail.dead.value = [...mail.dead.value!, { ...mail.dead.value![0]!, id: 'm2', seq: 2 }];
      await flushPromises();
      expect(game!.shown).toMatchObject({ signs: { undeliverable: 1 } });
      expect(JSON.parse(localStorage.getItem('aio.office.undeliverable')!)).toEqual(['m']);
      await show('plaques');
      expect(view.get('.plaque').text()).toContain('A site');
      live.status = 'offline';
      await flushPromises();
      expect(game!.shown).toMatchObject({ dark: true });
      view.unmount();
    });

    it('has the routines on the calendar, and says when one stopped', async () => {
      office.value = snapshot();
      routines.value = [{ id: 'R1', name: 'Weekly', kind: 'job', description: 'Sum up', rootDirectory: '/w', schedule: { at: ['08:00'] }, status: 'on', failures: 0, nextAt: '2099-01-05T08:00:00Z', createdAt: '2026-01-01' }];
      const { view } = await open('/office?floor=lobby');
      const [game] = running();
      expect(game!.shown).toMatchObject({ signs: { routines: 'on' } });
      expect(things(view)[4]).toBe('Calendar');
      await show('calendar');
      expect(view.get('.opened').text()).toContain('Every day at 08:00');
      routines.value = [{ ...routines.value[0]!, status: 'stopped', failures: 3, nextAt: undefined }];
      await flushPromises();
      expect(game!.shown).toMatchObject({ signs: { routines: 'stopped' } });
      expect(things(view)[4]).toMatch(/^Calendar\s*1 for you$/);
      expect(view.get('.opened').text()).toContain('3 runs in a row went wrong');
      routines.value = [];
      await flushPromises();
      expect(game!.shown).toMatchObject({ signs: { routines: 'none' } });
      view.unmount();
    });

    it('has the memory in the notebook, with a slip while a suggestion waits', async () => {
      office.value = snapshot();
      const { view } = await open('/office?floor=penthouse');
      const [game] = running();
      expect(game!.shown).toMatchObject({ signs: { facts: 0 } });
      expect(things(view)).toContain('Notebook');
      await show('memory');
      expect(view.get('.opened').text()).toContain('I write British English');
      suggested.value = [{ id: 'P1', text: 'Prefers short answers.', said: 'Keep it short', projectId: 'p1', createdAt: '2026-01-02' }];
      await flushPromises();
      expect(game!.shown).toMatchObject({ signs: { facts: 1 } });
      expect(things(view).find(t => t.startsWith('Notebook'))).toMatch(/^Notebook\s*1 for you$/);
      expect(view.get('.opened').text()).toContain('Keep it short');
      suggested.value = [];
      await flushPromises();
      view.unmount();
    });

    it('has a parcel per completed project until its result is accepted', async () => {
      const completed = { ...snapshot().projects[0]!, status: 'completed' as const, description: 'A site', updatedAt: '2026-01-02' };
      office.value = { ...snapshot(), projects: [completed] };
      const { view, router } = await open('/office?floor=lobby');
      const [game] = running();
      expect(game!.shown).toMatchObject({ signs: { delivered: 1 } });
      expect(things(view)[5]).toMatch(/^Delivery table\s*1 for you$/);
      await show('delivery');
      expect(view.get('.delivery').text()).toContain('A site');
      const press = async (name: string) => {
        await view.findAll('.delivery button').find(b => b.text() === name)!.trigger('click');
        await flushPromises();
      };
      await press('Accept');
      expect(api.postProjectsByIdAccept).toHaveBeenCalledWith('p1');
      office.value = { ...snapshot(), projects: [{ ...completed, acceptedAt: '2026-01-03T00:00:00Z' }] };
      await flushPromises();
      expect(game!.shown).toMatchObject({ signs: { delivered: 0, plaques: 1 } });
      expect(view.get('.delivery').text()).toContain('You accepted the result');
      await press('What it made');
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      expect(view.get('.opened').attributes('aria-label')).toBe('Finished work');
      expect(view.get('.opened').text()).toContain('Ask for a change');
      view.unmount();
    });

    describe('its mail', () => {
      const note = { id: 'n', seq: 2, from: 'ceo', to: 'user', intent: 'notification', subject: 'Project Completed', markdown: 'All **done**.', status: 'pending', projectId: 'p1', createdAt: '2026-01-01' } as Message;
      const old = { ...note, id: 'o', seq: 1, subject: 'No backend', status: 'completed' } as Message;
      const item = { id: 'n', senderId: 'ceo', senderName: 'ceo', text: '[notification] Project Completed\n\nAll done.', projectId: 'p1', createdAt: '2026-01-01' } as InboxItem;
      afterEach(() => {
        mail.all.value = [];
        mail.open.value = [];
      });

      it('says how far each has come, and settles what is open', async () => {
        mail.all.value = [old, note];
        mail.open.value = [note];
        inbox.value = [item];
        const { view } = await open('/office?floor=lobby');
        await show('mail');
        expect(view.findAll('.mail .badge').map(b => b.text())).toEqual(['Open', 'Done']);
        const buttons = () => view.findAll('.mail button').map(b => b.text());
        expect(buttons()).toEqual(['Open', 'Dismiss']);
        await view.findAll('.mail button')[1]!.trigger('click');
        await flushPromises();
        expect(api.postInboxByIdDismiss).toHaveBeenCalledWith('n');
        await view.findAll('.opened [role="tab"]')[1]!.trigger('mousedown');
        await flushPromises();
        expect(view.findAll('.mail')).toHaveLength(1);
        // In full, as in the tray, and as it became once it is settled
        await view.findAll('.mail button')[0]!.trigger('click');
        await flushPromises();
        expect(view.get('.opened').attributes('aria-label')).toBe('Message');
        expect(view.findAll('.opened .item')).toHaveLength(1);
        inbox.value = [];
        mail.all.value = [{ ...note, status: 'cancelled' }];
        await flushPromises();
        expect(view.get('.opened .badge').text()).toBe('Dismissed');
        expect(view.get('.opened').text()).toContain('To the floor of Atlas');
        view.unmount();
      });

      it('says what became of what waited, when no message is kept of it', async () => {
        const paused = { ...item, id: 'resume-p1', text: "Project 'Atlas' is paused." };
        inbox.value = [paused];
        const { view, router } = await open('/office?floor=lobby');
        await show('mail');
        const panel = view.findComponent({ name: 'OpenPanel' });
        panel.vm.$emit('goto', { floor: 'lobby', message: 'resume-p1' });
        await flushPromises();
        expect(view.get('.opened .item').text()).toContain('is paused');
        // Resumed: nothing is left to read
        inbox.value = [];
        await flushPromises();
        expect(view.get('.opened .content').text()).toBe('This doesn’t wait for you any more.');
        // Its plan waits now
        office.value!.projects[0]!.status = 'awaiting_plan_approval';
        office.value = { ...office.value! };
        inbox.value = [paused];
        await flushPromises();
        expect(view.get('.opened .content').text()).toContain('waits for your decision');
        await view.get('.opened .content button').trigger('click');
        await flushPromises();
        expect(router.currentRoute.value.query['floor']).toBe('project-p1');
        expect(view.get('.opened').attributes('aria-label')).toBe('Meeting table');
        view.unmount();
      });

      it('opens from what waits, and from what someone says', async () => {
        inbox.value = [item, { ...item, id: 'other' }];
        mail.all.value = [{ ...note, id: 'said', from: 'worker:w1', to: 'worker:w2', subject: 'Port', status: 'completed' }];
        const { view, router } = await open('/office?floor=project-p1');
        await view.get('.side .target').trigger('click');
        await flushPromises();
        expect(router.currentRoute.value.query['floor']).toBe('project-p1');
        expect(view.findAll('.opened .item')).toHaveLength(1);
        const [game] = running();
        game!.options.onSay('w1', 'Port', 'said');
        game!.options.onLabels([{ id: 'w1', x: 1, y: 2 }]);
        await flushPromises();
        await view.get('.say.reads').trigger('click');
        await flushPromises();
        expect(view.get('.opened h3').text()).toBe('Port');
        expect(view.get('.opened .badge').text()).toBe('Read');
        view.unmount();
      });
    });

    it('starts a project at the front door, keeps what is typed, and goes to its floor', async () => {
      const { view, router } = await open('/office?floor=lobby');
      await show('door');
      await view.get('.opened textarea').setValue('A site');
      await press('Escape');
      await show('door');
      expect(view.get<HTMLTextAreaElement>('.opened textarea').element.value).toBe('A site');
      await view.get('.opened .input.mono').setValue('/w/site');
      api.postProjects.mockImplementation(async () => {
        office.value = { ...snapshot(), projects: [...snapshot().projects, { id: 'p2', status: 'analyzing', createdAt: '2026-02-01' }] } as Snapshot;
        return { projectId: 'p2' };
      });
      await view.get('.opened form').trigger('submit');
      await flushPromises();
      expect(api.postProjects).toHaveBeenCalledWith({ description: 'A site', rootDirectory: '/w/site' });
      expect(router.currentRoute.value.query['floor']).toBe('project-p2');
      expect(running()[0]!.shown).toMatchObject({ id: 'project-p2' });
      expect(view.find('.opened').exists()).toBe(false);
      view.unmount();
    });
  });

  describe('while the user was away', () => {
    const SEEN = 'aio.office.seen';
    const mark = () => JSON.parse(localStorage.getItem(SEEN)!) as { seq: number; at: string };
    const leave = (seq: number, minutes: number) =>
      localStorage.setItem(SEEN, JSON.stringify({ seq, at: new Date(Date.now() - minutes * 60_000).toISOString() }));
    const done = { type: 'task.updated', project_id: 'p1', data: { taskId: 't', to: 'done' } };

    it('begins with the first visit, without a note', async () => {
      live.seq = 7;
      const { view } = await open();
      expect(mark().seq).toBe(7);
      live.seq = 8;
      expect(mark().seq).toBe(8);
      expect(api.getEvents).not.toHaveBeenCalled();
      expect(view.find('.away').exists()).toBe(false);
      view.unmount();
    });

    it('leaves a note until it is read, and leads to what it tells of', async () => {
      live.seq = 9;
      leave(3, 30);
      api.getEvents.mockResolvedValue({ items: [done] });
      const { view, router } = await open();
      expect(api.getEvents).toHaveBeenCalledWith(expect.objectContaining({ since: 3 }));
      live.seq = 10;
      // Not read: the next visit has it again
      expect(mark().seq).toBe(3);
      await view.get('.away').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('lobby');
      expect(view.get('.opened').text()).toContain('Atlas: 1 task done');
      expect(mark().seq).toBe(10);
      expect(running()[0]!.shown).toMatchObject({ signs: { note: false } });
      await view.get('.opened .line').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      expect(view.get('.opened').attributes('aria-label')).toBe('Finished work');
      view.unmount();
    });

    it('opens the summary of a project that is completed, or its floor without one', async () => {
      live.seq = 9;
      leave(3, 30);
      api.getEvents.mockResolvedValue({ items: [{ type: 'project.status_changed', project_id: 'p1', data: { to: 'completed' } }] });
      const { view, router } = await open('/office?floor=lobby');
      await view.get('.away').trigger('click');
      api.getMessages.mockResolvedValue({ items: [{ id: 's', subject: 'Project Completed' }, { id: 'x', subject: 'Budget' }] });
      await view.get('.opened .line').trigger('click');
      await flushPromises();
      expect(view.get('.opened').attributes('aria-label')).toBe('Message');
      expect(router.currentRoute.value.query['floor']).toBe('lobby');
      running()[0]!.options.onOpen('note');
      await flushPromises();
      api.getMessages.mockResolvedValue({ items: [] });
      await view.get('.opened .line').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      view.unmount();
    });

    it('says nothing after a moment, or when nothing worth it happened', async () => {
      live.seq = 9;
      leave(3, 0.5);
      (await open()).view.unmount();
      expect(api.getEvents).not.toHaveBeenCalled();
      leave(3, 30);
      api.getEvents.mockResolvedValue({ items: [{ ...done, data: { taskId: 't', to: 'in_progress' } }] });
      const { view } = await open();
      expect(api.getEvents).toHaveBeenCalled();
      expect(view.find('.away').exists()).toBe(false);
      expect(mark().seq).toBe(9);
      view.unmount();
    });

    it('looks back when the daemon is found again, before what it missed counts as seen', async () => {
      live.seq = 9;
      const { view } = await open();
      live.status = 'offline';
      leave(9, 30);
      let answer: (value: unknown) => void = () => {};
      api.getEvents.mockReturnValue(new Promise(resolve => (answer = resolve)));
      live.status = 'live';
      live.seq = 12;
      expect(mark().seq).toBe(9);
      answer({ items: [done] });
      await flushPromises();
      expect(view.find('.away').exists()).toBe(true);
      expect(mark().seq).toBe(9);
      view.unmount();
    });

    describe('and the computer slept', () => {
      beforeEach(() => vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-01-01T08:00:00Z') }));
      afterEach(() => vi.useRealTimers());
      const sleep = () => vi.setSystemTime(Date.now() + 8 * 3_600_000);
      const visit = async () => {
        live.seq = 9;
        const { view } = await open();
        vi.advanceTimersByTime(30_000);
        expect(mark()).toEqual({ seq: 9, at: '2026-01-01T08:00:30.000Z' });
        api.getEvents.mockResolvedValue({ items: [done] });
        return view;
      };

      it('looks back once the connection was lost', async () => {
        const view = await visit();
        sleep();
        live.status = 'offline';
        expect(mark()).toEqual({ seq: 9, at: '2026-01-01T08:00:30.000Z' });
        live.status = 'live';
        live.seq = 12;
        await flushPromises();
        expect(api.getEvents).toHaveBeenCalledWith(expect.objectContaining({ since: 9 }));
        expect(view.find('.away').exists()).toBe(true);
        view.unmount();
      });

      it('looks back when the connection seems to have lasted, and again while there is no answer', async () => {
        const view = await visit();
        api.getEvents.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        sleep();
        live.seq = 12;
        await flushPromises();
        expect(mark().seq).toBe(9);
        expect(view.find('.away').exists()).toBe(false);
        live.seq = 13;
        expect(mark().seq).toBe(9);
        vi.advanceTimersByTime(10_000);
        await flushPromises();
        expect(view.find('.away').exists()).toBe(true);
        view.unmount();
      });
    });

    it('begins anew with another office', async () => {
      live.seq = 2;
      leave(300, 30);
      api.getEvents.mockRejectedValue(new ApiRequestError('no such event', 409));
      const { view } = await open();
      expect(view.find('.away').exists()).toBe(false);
      expect(mark().seq).toBe(2);
      view.unmount();
    });
  });

  describe('HR', () => {
    const position = (id: string, name: string) =>
      ({ id, name, description: `Does ${id}`, role: 'worker', level: 'builtin', version: 'abcdefgh', file: 'f', warnings: [] }) as Position;
    beforeEach(() => {
      positions.value = new Map([['coder', position('coder', 'Developer')], ['tester', position('tester', 'QA Engineer')]]);
      staff.value = [
        { id: 's1', projectId: 'p1', positionId: 'tester', count: 2, reason: 'Nobody tests', requestedBy: 'Pat', lead: false, status: 'proposed', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      ];
    });
    afterEach(() => {
      positions.value = new Map();
      staff.value = [];
      forgetDrafts();
    });

    it('has a drawer per position, which names who holds it and leads to them', async () => {
      const { view, router } = await open('/office?floor=hr');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({ map: 'hr', signs: { requests: 1, drawers: [{ frame: 'drawer-held' }, { frame: 'drawer' }] } });
      game.options.onOpen('drawers:tester');
      await flushPromises();
      expect(view.get('.opened [aria-current="true"]').text()).toBe('QA Engineer');
      expect(view.get('.file').text()).toContain('Nobody now.');
      game.options.onOpen('drawers:coder');
      await flushPromises();
      await view.get('.holder').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      expect(view.get('.opened h2').text()).toBe('Ada');
      view.unmount();
    });

    it('keeps a template being edited when its drawer is closed', async () => {
      const { view } = await open('/office?floor=hr');
      const game = running()[0]!;
      const yaml = async () => {
        game.options.onOpen('drawers:coder');
        await flushPromises();
        await view.findAll('.opened .segmented button').find(b => b.text() === 'YAML')!.trigger('click');
        return view.get<HTMLTextAreaElement>('.opened textarea');
      };
      await (await yaml()).setValue('id: coder\nname: Hacker\n');
      await view.get('.opened .close').trigger('click');
      expect((await yaml()).element.value).toContain('Hacker');
      await view.findAll('.opened button').find(b => b.text() === 'Discard')!.trigger('click');
      await view.get('.opened .close').trigger('click');
      expect((await yaml()).element.value).toContain('Developer');
      view.unmount();
    });

    it('has the staff requests on the pinboard, also from what waits', async () => {
      const { view } = await open('/office?floor=hr');
      expect(view.get('.side').text()).toContain('On the pinboard');
      await view.findAll('.side button.target').find(b => b.text().includes('2 × tester'))!.trigger('click');
      await flushPromises();
      expect(view.get('.opened h2').text()).toBe('Pinboard');
      expect(view.get('.opened').text()).toContain('Nobody tests');
      view.unmount();
    });
  });

  describe('the library', () => {
    afterEach(() => {
      notes.value = [];
      drafts.value = [];
      unread.value = undefined;
      lacks.clear();
    });

    it("says when a project's notes can't be loaded", async () => {
      unread.value = 'The office is down';
      const { view } = await open('/office?floor=library');
      expect(running()[0]!.shown).toMatchObject({ signs: { notes: expect.arrayContaining([expect.objectContaining({ opens: 'notes:p1' })]) } });
      running()[0]!.options.onOpen('notes:p1');
      await flushPromises();
      expect(view.get('.opened [aria-expanded="true"]').text()).toContain("Can't be loaded");
      expect(view.get('.opened [role=alert]').text()).toBe('The office is down');
      expect(view.get('.opened').text()).not.toContain('Nobody on this project');
      view.unmount();
    });

    it('has a book per playbook, a binder with what workers wrote down, and the lessons', async () => {
      notes.value = [{ id: 'w1', worker: { id: 'w1', name: 'Ada', position: 'coder' }, updatedAt: '2026-01-02', bytes: 9 }];
      drafts.value = [
        { id: 'x1', projectId: 'p1', position: 'coder', text: 'Close it.', taskId: 'T1', review: 'It stays open.', status: 'proposed', createdAt: '2026-01-02', updatedAt: '2026-01-02' },
      ];
      const { view } = await open('/office?floor=library');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({
        map: 'library',
        signs: { playbooks: [{ opens: 'playbooks:tests', name: 'Write tests' }], notes: [{ opens: 'notes:p1', name: 'Atlas' }], proposals: 1 },
      });
      expect(view.findAll('.things button').map(b => b.text())).toEqual(['Playbooks', 'Project notes', 'Lessons 1 for you']);
      const shows = async (opens: string) => {
        game.options.onOpen(opens);
        await flushPromises();
        return view.get('.opened').text();
      };
      expect(await shows('playbooks:tests')).toContain('See it fail first.');
      // Of one writer, so it is open at once, and the time reads as elsewhere
      const read = await shows('notes:p1');
      expect(read).toContain('Ada');
      expect(read).toContain('The port is 8080.');
      expect(read).toContain(new Date('2026-01-02T10:00:00.000Z').toLocaleString());
      const lessons = await shows('lessons');
      expect(lessons).toContain('It stays open.');
      expect(lessons).toContain('Sort a copy.');
      view.unmount();
    });

    it('says how notes come about, and keeps the playbooks for an admin', async () => {
      lacks.add('admin');
      const { view } = await open('/office?floor=library');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({ signs: { playbooks: [], notes: [], proposals: 0 } });
      expect(view.findAll('.things button').map(b => b.text())).toEqual(['Project notes', 'Lessons']);
      game.options.onOpen('notes:p1');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('write_note');
      game.options.onOpen('playbooks');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('admin');
      view.unmount();
    });
  });

  describe('the test lab', () => {
    afterEach(() => {
      tasks.value = [];
      unread.value = undefined;
    });

    it("says when a project's tasks can't be loaded", async () => {
      unread.value = 'The office is down';
      const { view } = await open('/office?floor=lab');
      expect(running()[0]!.shown).toMatchObject({ signs: { benches: [{ frame: 'test-unsure' }] } });
      running()[0]!.options.onOpen('benches:p1');
      await flushPromises();
      expect(view.get('.opened [aria-expanded="true"]').text()).toContain("Can't be loaded");
      expect(view.get('.opened [role=alert]').text()).toBe('The office is down');
      expect(view.get('.opened').text()).not.toContain('No task of this project was checked');
      view.unmount();
    });

    it('has a bench per project, which opens what its checks found', async () => {
      tasks.value = [
        { id: 'T1', projectId: 'p1', title: 'Write the parser', owner: 'w1', status: 'in_progress', checkRun: { at: '2026-01-02', bounces: 1, results: [{ id: 'tests', command: 'npm test', required: true, outcome: 'failed', exitCode: 1, output: 'boom' }] } },
        { id: 'T2', projectId: 'p1', title: 'Unchecked', status: 'todo' },
      ] as unknown as Task[];
      const { view, router } = await open('/office?floor=lab');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({ map: 'lab', signs: { benches: [{ opens: 'benches:p1', frame: 'test-failed' }] } });
      game.options.onOpen('benches:p1');
      await flushPromises();
      const panel = view.get('.opened');
      expect(panel.get('[aria-expanded="true"]').text()).toContain('1 task fails');
      expect(panel.text()).toContain('Write the parser');
      expect(panel.text()).toContain('Checks: 1 failed');
      expect(panel.text()).not.toContain('Unchecked');
      await panel.findAll('button').find(b => b.text() === 'To its floor')!.trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      view.unmount();
    });

    it('says how to have work checked, and has the benchmarks on its board', async () => {
      const { view } = await open('/office?floor=lab');
      running()[0]!.options.onOpen('benches:p1');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('Nothing checked yet');
      expect(view.get('.opened').text()).toContain('.ai-office/checks.yaml');
      running()[0]!.options.onOpen('scoreboard');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('Test a model yourself');
      view.unmount();
    });
  });

  describe('the engine room', () => {
    const search = (service: 'brave' | null, key_source = 'none') => ({ service, key_source, services: [] }) as unknown as WebSearch;
    beforeEach(() => {
      backends.value = [{ id: 'claude', type: 'anthropic' }, { id: 'local', type: 'ollama' }] as Backend[];
      webSearch.value = search(null);
      status.value = {
        scheduler: { running: [], standing: [], backends: { claude: 1 }, faults: [{ backend: 'local', failure: { reason: 'does not answer', message: 'refused' }, since: '2026-01-01' }] },
      } as unknown as OfficeStatus;
      settings.value = { view: { settings: { language: 'en' }, fileOnly: [], restartOnly: [], restart: { needed: false, keys: [] } }, etag: '1' };
      settingsSchema.value = { settings: { type: 'object', properties: { language: { type: 'string' } } }, definitions: {} };
    });
    afterEach(() => {
      backends.value = [];
      webSearch.value = undefined;
      status.value = undefined;
      settings.value = settingsSchema.value = undefined;
      forgetDrafts();
    });

    it('has a rack per backend, which opens it among the others', async () => {
      const { view } = await open('/office?floor=engine');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({ map: 'engine', signs: { unready: true, racks: [{ frame: 'rack-busy' }, { frame: 'rack-down' }] } });
      game.options.onLabels([{ id: 'racks:local', x: 10, y: 10 }]);
      game.options.onPoint('racks:local');
      await flushPromises();
      expect(view.get('.labels').text()).toBe('local: does not answer');
      game.options.onOpen('racks:local');
      await flushPromises();
      expect(view.get('.opened tr[aria-current]').text()).toContain('local');
      expect(view.get('.opened tr[aria-current]').text()).toContain('Resume');
      expect(view.get('.opened .credits').text()).toContain('$5.00');
      // Its key is missing
      webSearch.value = search('brave');
      await flushPromises();
      expect(game.shown).toMatchObject({ signs: { unready: true } });
      webSearch.value = search('brave', 'secret');
      await flushPromises();
      expect(game.shown).toMatchObject({ signs: { unready: false } });
      view.unmount();
    });

    it('keeps settings being edited when the control panel is closed, on top of what changed elsewhere', async () => {
      const { view } = await open('/office?floor=engine');
      const language = async () => {
        running()[0]!.options.onOpen('control');
        await flushPromises();
        return view.get<HTMLInputElement>('.opened form input');
      };
      await (await language()).setValue('nl');
      await view.get('.opened .close').trigger('click');
      settings.value = { view: { ...(settings.value!.view as object), settings: { language: 'en', other: 1 } }, etag: '2' };
      expect((await language()).element.value).toBe('nl');
      api.patchSettings.mockReset().mockResolvedValue({});
      await view.get('.opened form').trigger('submit');
      await flushPromises();
      expect(api.patchSettings).toHaveBeenCalledWith({ language: 'nl' }, {}, { ifMatch: '2' });
      view.unmount();
    });

    it('keeps text that does not parse yet, until you discard it or sign out', async () => {
      settings.value = { view: { ...(settings.value!.view as object), settings: { extra: { a: 1 } } }, etag: '1' };
      settingsSchema.value = { settings: { type: 'object', properties: { extra: { type: 'array', items: { type: 'array' } } } }, definitions: {} };
      const { view } = await open('/office?floor=engine');
      const reopened = async () => {
        if (view.find('.opened').exists()) await view.get('.opened .close').trigger('click');
        running()[0]!.options.onOpen('control');
        await flushPromises();
        return view.get<HTMLTextAreaElement>('.opened form textarea');
      };
      await (await reopened()).setValue('{"a":');
      expect((await reopened()).element.value).toBe('{"a":');
      expect(view.get('.opened form').text()).toContain('Not valid yet: extra');
      expect(view.get('.opened form [type=submit]').attributes('disabled')).toBeDefined();
      await view.findAll('.opened form button').find(b => b.text() === 'Discard')!.trigger('click');
      expect(JSON.parse((await reopened()).element.value)).toEqual({ a: 1 });
      await view.get('.opened form textarea').setValue('{"a":');
      forgetDrafts();
      expect(JSON.parse((await reopened()).element.value)).toEqual({ a: 1 });
      view.unmount();
    });

    it('checks the office when asked, shows its log and restarts it', async () => {
      api.getOfficeDoctor.mockReset().mockResolvedValue({ checks: [{ name: 'sandbox', status: 'warn', message: 'No runner' }] });
      api.getOfficeLogs.mockReset().mockResolvedValue({ lines: ['one', 'two'], cursor: 'c' });
      api.postOfficeRestart.mockReset().mockResolvedValue({});
      const { view } = await open('/office?floor=engine');
      running()[0]!.options.onOpen('control');
      await flushPromises();
      const press = async (name: string) => {
        await view.findAll('.opened button').find(b => b.text() === name)!.trigger('click');
        await flushPromises();
      };
      await press('Health and log');
      expect(view.get('.opened .log').text()).toBe('one\ntwo');
      expect(api.getOfficeDoctor).not.toHaveBeenCalled();
      await press('Check the office');
      expect(view.get('.opened .summary').text()).toBe('1 thing to look at.');
      expect(view.get('.opened .checks').text()).toContain('Warningsandbox: No runner');
      await press('Restart when idle');
      expect(api.postOfficeRestart).toHaveBeenCalledWith({ when: 'quiet' });
      // This one breaks work off, so it asks
      await press('Restart now');
      expect(api.postOfficeRestart).toHaveBeenCalledTimes(1);
      const dialog = document.querySelector('.dialog')!;
      expect(dialog.textContent).toContain('Restart the office now?');
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await flushPromises();
      expect(api.postOfficeRestart).toHaveBeenLastCalledWith({ when: 'now' });
      view.unmount();
    });
  });

  describe('the archive', () => {
    beforeEach(() => {
      office.value = {
        ...snapshot(),
        projects: [
          { id: 'p1', name: 'Atlas', status: 'executing', createdAt: '2026-01-02' },
          { id: 'old', name: 'Beacon', description: 'Light it', status: 'archived', createdAt: '2026-01-01', updatedAt: '2026-01-03' },
          { id: 'older', name: 'Comet', description: 'Chase it', status: 'archived', createdAt: '2026-01-01', updatedAt: '2026-01-02' },
        ],
      } as unknown as Snapshot;
      api.getEventsVerify.mockReset().mockResolvedValue({ ok: true, count: 7, head: 'abcdef0123456789' });
      api.getEventsLog.mockReset().mockResolvedValue({
        items: [{ seq: 7, ts: '2026-01-03T00:00:00Z', type: 'project.archived', actor: 'user', projectId: 'old', data: {}, hash: 'abcdef0123456789' }],
      });
    });
    afterEach(() => lacks.clear());

    it('has a box per archived project, which opens what is kept of it', async () => {
      const { view } = await open('/office?floor=archive');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({ map: 'archive', signs: { crates: [{ opens: 'crates:old' }, { opens: 'crates:older' }] } });
      game.options.onLabels([{ id: 'crates:older', x: 10, y: 10 }]);
      game.options.onPoint('crates:older');
      await flushPromises();
      expect(view.get('.labels').text()).toBe('Comet');
      game.options.onOpen('crates:older');
      await flushPromises();
      expect(view.get('.opened [aria-expanded="true"]').text()).toContain('Comet');
      expect(view.get('.opened').text()).toContain('Chase it');
      expect(view.get('.opened a').attributes('href')).toBe('/projects/older');
      game.options.onOpen('crates:old');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('Light it');
      expect(view.get('.opened').text()).not.toContain('Chase it');
      view.unmount();
    });

    it('has the audit log in its cabinets, and checks it again with its events', async () => {
      const { view } = await open('/office?floor=archive');
      running()[0]!.options.onOpen('cabinets');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('The chain holds: 7 events');
      expect(view.findAll('.opened tbody tr')).toHaveLength(1);
      api.getEventsVerify.mockResolvedValue({ ok: false, count: 7, seq: 3, reason: 'its hash is another' });
      await view.findAll('.opened button').find(b => b.text() === 'Verify again')!.trigger('click');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('The chain is broken at event #3');
      expect(api.getEventsLog).toHaveBeenCalledTimes(2);
      view.unmount();
    });

    it('keeps the audit log from a token without the admin scope, not the boxes', async () => {
      lacks.add('admin');
      const { view } = await open('/office?floor=archive');
      expect(view.get('.things').text()).toBe('Boxes');
      running()[0]!.options.onOpen('cabinets');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('takes a token with the admin scope');
      expect(api.getEventsVerify).not.toHaveBeenCalled();
      view.unmount();
    });
  });

  describe('accounting', () => {
    const used = (n: number, limit?: number) =>
      ({
        totals: { calls: 1, requests: 1, inputTokens: n, outputTokens: 0, cachedTokens: 0, cost: 0.5 },
        groups: [],
        budget: { limit: { tokens: limit }, spent: limit === undefined ? [] : [{ scope: 'project tokens', limit, used: n }] },
      }) as unknown as Usage;
    const two = () => ({
      ...snapshot(),
      projects: [
        { id: 'p1', name: 'Atlas', status: 'paused', pauseReason: 'budget', budget: { tokens: 100 }, createdAt: '2026-01-02' },
        { id: 'p2', name: 'Beacon', status: 'executing', createdAt: '2026-01-01' },
      ],
    });
    beforeEach(() => {
      office.value = two() as unknown as Snapshot;
      usages.value = new Map([['p1', used(100, 100)], ['p2', used(5)]]);
    });
    afterEach(() => (usages.value = new Map()));

    it('hangs a meter per project, names the one pointed at, and opens it', async () => {
      const { view } = await open('/office?floor=accounting');
      const game = running()[0]!;
      expect(game.shown).toMatchObject({
        map: 'accounting',
        signs: { meters: [{ project: 'p1', frame: 'meter-full' }, { project: 'p2', frame: 'meter' }] },
      });
      game.options.onLabels([{ id: 'meters:p1', x: 10, y: 10 }, { id: 'meters:p2', x: 20, y: 10 }]);
      game.options.onPoint('meters:p2');
      await flushPromises();
      expect(view.get('.labels').text()).toBe('Beacon');

      game.options.onOpen('meters:p1');
      await flushPromises();
      expect(view.get('.opened [aria-expanded="true"]').text()).toContain('100% of 100 tokens');
      game.options.onOpen('meters:p2');
      await flushPromises();
      expect(view.get('.opened [aria-expanded="true"]').text()).toContain('5 tokens, no budget');
      view.unmount();
    });

    it('raises a budget that ran out, and resumes the project', async () => {
      const { view } = await open('/office?floor=accounting');
      running()[0]!.options.onOpen('meters:p1');
      await flushPromises();
      const tokens = view.findAll('.budget-form input')[1]!;
      const submit = () => view.get('.budget-form button[type=submit]');
      expect(submit().attributes('disabled')).toBeDefined();
      for (const [text, says] of [['', 'not taken away'], ['0', 'above 0'], ['1.5', 'whole number']] as const) {
        await tokens.setValue(text);
        expect(view.get('.budget-form [role=alert]').text()).toContain(says);
        expect(submit().attributes('disabled')).toBeDefined();
      }
      await tokens.setValue('200');
      await view.get('.budget-form').trigger('submit');
      await flushPromises();
      // Only what changed
      expect(api.putProjectsByIdBudget.mock.calls).toEqual([['p1', { tokens: 200 }]]);
      await view.findAll('.opened button').find(b => b.text() === 'Resume')!.trigger('click');
      await flushPromises();
      expect(api.postProjectsByIdResume).toHaveBeenCalledWith('p1');
      view.unmount();
    });

    it('says which limit a worker has from its template', async () => {
      const worker = (workerId: string, limit: number) => ({ scope: 'worker tokens', workerId, limit, used: 1 });
      const hint = async (...spent: object[]) => {
        usages.value = new Map([['p1', { ...used(1), budget: { limit: {}, spent } } as unknown as Usage]]);
        const { view } = await open('/office?floor=accounting');
        running()[0]!.options.onOpen('meters:p1');
        await flushPromises();
        const [, tokens, each] = view.findAll('.budget-form input').map(i => i.attributes('placeholder'));
        view.unmount();
        expect(tokens).toBe('No limit');
        return each;
      };
      expect(await hint()).toBe('By template, if any');
      expect(await hint(worker('w1', 50000), worker('w2', 50000))).toBe('50000 by template');
      expect(await hint(worker('w1', 50000), worker('w2', 9000))).toBe('9000 to 50000 by template');
    });

    it('opens the ledger, and asks for no usage on other floors', async () => {
      const { view, router } = await open('/office?floor=accounting');
      running()[0]!.options.onOpen('ledger');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('By model');
      await router.push('/office?floor=lobby');
      await flushPromises();
      expect(running()[0]!.shown).toMatchObject({ map: 'lobby', signs: { meters: [] } });
      view.unmount();
    });
  });

  describe('the floor sign', () => {
    const project = (more: object) =>
      (office.value = { ...snapshot(), projects: [{ id: 'p1', name: 'Atlas', status: 'executing', createdAt: '2026-01-01', ...more }] } as unknown as Snapshot);
    const used = (n: number) =>
      ({
        totals: { calls: 1, inputTokens: n, outputTokens: 0, cost: 0 },
        budget: { limit: { tokens: 100 }, spent: [{ scope: 'project tokens', limit: 100, used: n }] },
      }) as unknown as Usage;
    const show = async () => {
      const { view } = await open('/office?floor=project-p1');
      running()[0]!.options.onOpen('sign');
      await flushPromises();
      const button = (name: string) => view.findAll('.opened button').find(b => b.text() === name);
      return { view, button };
    };
    beforeEach(() => (usages.value = new Map([['p1', used(85)]])));
    afterEach(() => {
      usages.value = new Map();
      lacks.clear();
    });

    it('pauses and resumes the project, and changes its look', async () => {
      project({});
      const { view, button } = await show();
      const game = running()[0]!;
      expect(game.shown).toMatchObject({ map: 'project', signs: { sign: 'sign-go-near' } });
      expect(view.find('.opened .note').exists()).toBe(false);
      await button('Pause')!.trigger('click');
      await flushPromises();
      expect(api.postProjectsByIdPause).toHaveBeenCalledWith('p1');
      usages.value = new Map([['p1', used(100)]]);
      project({ status: 'paused', pauseReason: 'budget', budget: { tokens: 100 } });
      await flushPromises();
      expect(game.shown).toMatchObject({ signs: { sign: 'sign-paused-full' } });
      expect(view.get('.opened .note').text()).toContain('Paused because its budget ran out. Raise the limit');
      expect(view.find('.opened .budget-form').exists()).toBe(true);
      await button('Resume')!.trigger('click');
      await flushPromises();
      expect(api.postProjectsByIdResume).toHaveBeenCalledWith('p1');
      view.unmount();
    });

    it('says why it could not pause, until its status changes', async () => {
      project({});
      api.postProjectsByIdPause.mockRejectedValueOnce(new Error('Not now'));
      const { view, button } = await show();
      await button('Pause')!.trigger('click');
      await flushPromises();
      expect(view.get('.opened').text()).toContain('Not now');
      project({ status: 'paused' });
      await flushPromises();
      expect(view.get('.opened').text()).not.toContain('Not now');
      view.unmount();
    });

    it('only shows it to a token without the approve scope, and pauses nothing that ended', async () => {
      project({});
      lacks.add('approve');
      const first = await show();
      expect(first.button('Pause')).toBeUndefined();
      expect(first.view.find('.opened .budget-form').exists()).toBe(false);
      expect(first.view.get('.opened').text()).toContain('85');
      first.view.unmount();
      lacks.clear();
      project({ status: 'completed' });
      const { view, button } = await show();
      expect(running()[0]!.shown).toMatchObject({ signs: { sign: 'sign-off-near' } });
      expect(button('Pause') ?? button('Resume')).toBeUndefined();
      view.unmount();
    });
  });

  it('shows the first steps at the front door of an office without projects', async () => {
    office.value = { ...snapshot(), projects: [] };
    lacks.add('admin');
    const { view } = await open('/office?floor=lobby');
    running()[0]!.options.onOpen('door');
    await flushPromises();
    expect(view.findAll('.opened .steps > li')).toHaveLength(4);
    lacks.clear();
    view.unmount();
  });

  it.each([['lobby', 'door', 'Front door'], ['penthouse', 'blueprint', 'Blueprint']])('starts a project from the %s only with the approve scope', async (floor, opens, name) => {
    const show = async () => {
      const { view } = await open(`/office?floor=${floor}`);
      running()[0]!.options.onOpen(opens);
      await flushPromises();
      const seen = { listed: view.get('.things').text().includes(name), form: view.find('.opened form').exists(), text: view.get('.opened').text() };
      view.unmount();
      return seen;
    };
    expect(await show()).toMatchObject({ listed: true, form: true });
    lacks.add('approve');
    expect(await show()).toMatchObject({ listed: false, form: false, text: expect.stringContaining('approve') });
    lacks.clear();
  });

  describe('the penthouse', () => {
    const ceo = (status: string) => ({ name: 'Chief', backend: 'b', model: 'm', status, queueDepth: 0 });

    it('lights the lamp while the CEO thinks, and is dark without one', async () => {
      office.value = { ...snapshot(), ceo: ceo('working') } as Snapshot;
      const { view } = await open('/office?floor=penthouse');
      const [game] = running();
      expect(game!.shown).toMatchObject({ dark: false, signs: { thinking: true, tray: 0 } });
      office.value = { ...snapshot(), ceo: ceo('idle') } as Snapshot;
      await flushPromises();
      expect(game!.shown).toMatchObject({ signs: { thinking: false } });
      office.value = snapshot();
      await flushPromises();
      expect(game!.shown).toMatchObject({ dark: true });
      view.unmount();
    });

    it('has what waits in the tray once, and a plan at its meeting table', async () => {
      const item = (id: string, text: string) => ({ id, senderId: 'ceo', senderName: 'CEO', text, projectId: 'p1', createdAt: '2026-01-01' });
      office.value = { ...snapshot(), projects: [{ ...snapshot().projects[0]!, status: 'awaiting_plan_approval' }] };
      staff.value = [{ id: 'staff-1', projectId: 'p1', positionId: 'tester', count: 1, status: 'proposed', createdAt: '2026-01-01' } as StaffRequest];
      // The daemon lists those two as items as well
      inbox.value = [item('resume-p1', 'awaits approval'), item('staff-1', 'Staff request'), item('n', 'Connect a provider')];
      const { view, router } = await open('/office?floor=penthouse');
      expect(running()[0]!.shown).toMatchObject({ signs: { tray: 3 } });
      running()[0]!.options.onOpen('tray');
      await flushPromises();
      expect(view.findAll('.opened .item')).toHaveLength(1);
      // The CEO wouldn't read an answer to it
      expect(view.find('.opened textarea').exists()).toBe(false);
      expect(view.get('.opened .item').text()).toContain('Dismiss');
      await view.get('.opened .decision').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      expect(view.get('.opened').text()).toContain('First the port.');
      view.unmount();
    });

    it('has a checkpoint in the tray, and at the meeting table of its project', async () => {
      const text = "Project 'Site' reached checkpoint C1. Run 'ai-office checkpoint approve C1'.";
      inbox.value = [{ id: 'checkpoint-p1-C1', senderId: 'ceo', senderName: 'CEO', text, projectId: 'p1', createdAt: '2026-01-01' }];
      checkpoints.value = [{ id: 'C1', projectId: 'p1', kind: 'design', text: 'The design is ready', approval: true, status: 'waiting', after: ['T1'], meanwhile: [], holds: ['T2'], needs: [], reachedAt: '2026-01-02', cancelled: [], rounds: 1, createdAt: '2026-01-01' }];
      const { view, router } = await open('/office?floor=penthouse');
      running()[0]!.options.onOpen('tray');
      await flushPromises();
      // Answered here, and not by a command or with Dismiss
      expect(view.get('.opened .checkpoint').text()).toContain('T2 waits for your answer');
      expect(view.get('.opened').text()).not.toContain('ai-office');
      expect(view.get('.opened').text()).not.toContain('Dismiss');
      const line = view.findAll('.item.target').find(b => b.text().includes('checkpoint C1 to look at'))!;
      await line.trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query['floor']).toBe('project-p1');
      expect(view.get('.opened').attributes('aria-label')).toBe('Meeting table');
      await view.findAll('.opened .checkpoint button').find(b => b.text() === 'Approve')!.trigger('click');
      expect(api.postProjectsByIdCheckpointsByCheckpointApprove).toHaveBeenCalledWith('p1', 'C1', { reachedAt: '2026-01-02' });
      checkpoints.value = [];
      view.unmount();
    });

    it('asks the CEO, which takes no notes', async () => {
      office.value = { ...snapshot(), ceo: ceo('idle') } as Snapshot;
      status.value = { ceo: ceo('idle'), managedTeamsCount: 1 } as OfficeStatus;
      mail.ceo.value = [{ id: 'm', seq: 1, from: 'worker:w1', to: 'ceo', subject: 'Status', markdown: 'ok', createdAt: '2026-01-01' } as Message];
      const { view } = await open('/office?floor=penthouse');
      running()[0]!.options.onPerson('ceo');
      await flushPromises();
      expect(view.get('.opened .mail').text()).toContain('Status');
      await view.findAll('.opened [role="tab"]')[1]!.trigger('mousedown');
      await flushPromises();
      expect(view.find('.write .segmented').exists()).toBe(false);
      await view.get('.write textarea').setValue('How is it going?');
      await view.get('.write').trigger('submit');
      await flushPromises();
      expect(api.postMessages).toHaveBeenCalledWith({ to: 'ceo', subject: 'How is it going?', markdown: 'How is it going?', intent: 'request' });
      view.unmount();
    });
  });
});
