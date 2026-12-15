import type { OfficeStatus, Snapshot, Task, Thread } from '@ai-office/contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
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
  destroy: ReturnType<typeof vi.fn>;
}
const games: FakeGame[] = [];
vi.mock('@/office/game', () => ({
  startGame: (parent: HTMLElement, options: GameOptions) => {
    const game: FakeGame = { parent, options, shown: options.view, destroy: vi.fn() };
    games.push(game);
    return { ...game, show: (view: View) => (game.shown = view), setTheme: vi.fn(), setStill: vi.fn() };
  },
}));

const office = ref<Snapshot | undefined>();
const status = ref<OfficeStatus | undefined>();
const tasks = ref<Task[] | undefined>([]);
const threads = ref<Thread[] | undefined>([]);
const none = () => ({ data: ref([]), error: ref(null) });
vi.mock('@/api/queries', () => ({
  LIST_CAP: 1000,
  THREAD_CAP: 500,
  useSnapshot: () => ({ data: office, error: ref(null) }),
  useInbox: none,
  usePendingStaff: none,
  useStatus: () => ({ data: status, error: ref(null) }),
  useTasks: () => ({ data: tasks, error: ref(null) }),
  useProject: () => ({ data: ref({ project: office.value?.projects[0], etag: '1' }), error: ref(null) }),
  usePlan: () => ({ data: ref({ plan: 'First the port.' }), error: ref(null) }),
  useThreads: () => ({ data: threads, error: ref(null) }),
  useThread: none,
}));
vi.mock('@/api/client', () => ({ may: () => true, describeError: String, api: {} }));

const { default: OfficeView } = await import('@/views/OfficeView.vue');
const { forgetDrafts } = await import('@/lib/drafts');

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
  forgetDrafts();
  localStorage.clear();
});

describe('OfficeView', () => {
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
    expect(at()).toBe('lounge');
    await press('Escape');
    expect(at()).toBeUndefined();
    expect(game!.shown.kind).toBe('building');
    game!.options.onFloor('penthouse');
    await flushPromises();
    expect(at()).toBe('penthouse');
    expect(game!.shown).toMatchObject({ kind: 'floor', map: 'room' });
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
    for (const id of ['project-gone', 'library']) {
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
    expect(at()).toBe('lounge');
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
});
