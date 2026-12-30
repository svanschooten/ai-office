import type {
  InboxItem,
  OfficeStatus,
  Project,
  SnapshotWorker,
} from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, type Component } from 'vue';

/** What the mocked queries answer, set per test. */
const data = {
  inbox: ref<InboxItem[] | undefined>([]),
  projects: ref<Project[] | undefined>([]),
  staff: ref<unknown[] | undefined>([]),
  workers: ref<SnapshotWorker[] | undefined>([]),
  status: ref<OfficeStatus | undefined>(undefined),
};

const query = <T>(value: { value: T }) => ({ data: value, error: ref(null) });

// The real module's constants, with the queries replaced and a small cap
vi.mock('@/api/queries', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api/queries')>()),
  LIST_CAP: 3,
  useConnectionCalls: () => ({ data: ref([]), isPending: ref(false), error: ref(null) }),
  useInbox: () => query(data.inbox),
  useProjects: () => query(data.projects),
  usePendingStaff: () => query(data.staff),
  useSnapshot: () => ({
    data: {
      get value() {
        return (
          data.workers.value && {
            seq: 1,
            projects: [],
            workers: data.workers.value,
          }
        );
      },
    },
    error: ref(null),
  }),
  useStatus: () => query(data.status),
}));

const api = {
  postInboxByIdRespond: vi.fn(async () => ({ success: true })),
  postInboxByIdDismiss: vi.fn(async () => ({ success: true })),
};

vi.mock('@/api/client', () => ({
  api,
  may: () => true,
  describeError: (error: unknown) => String(error),
}));

const { forgetDrafts } = await import('@/lib/drafts');
const { default: InboxView } = await import('@/views/InboxView.vue');
const { default: WorkersView } = await import('@/views/WorkersView.vue');

/** A link that renders its content, without a router. */
const RouterLink = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h('a', slots.default?.()),
});

const render = (view: Component) =>
  mount(view, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]],
      stubs: { RouterLink },
    },
  });

const worker = (name: string, status: string): SnapshotWorker => ({
  id: name.toLowerCase(),
  name,
  position: 'coder',
  role: 'worker',
  backend: 'fake',
  model: 'm',
  status,
  waitReason: null,
  queueDepth: 0,
});

const item = (id: string, text: string): InboxItem =>
  ({
    id,
    senderName: 'Ada',
    text,
    createdAt: '2026-01-01T00:00:00.000Z',
  }) as InboxItem;

beforeEach(() => {
  data.inbox.value = [];
  data.projects.value = [];
  data.staff.value = [];
  data.workers.value = [];
  data.status.value = undefined;
  vi.clearAllMocks();
  forgetDrafts();
});

describe('the workers page', () => {
  it('shows who is working first, then by name', () => {
    data.workers.value = [
      worker('Cy', 'idle'),
      worker('Bo', 'working'),
      worker('Al', 'idle'),
    ];
    const names = render(WorkersView)
      .findAll('b.display')
      .map(b => b.text());
    expect(names).toEqual(['Bo', 'Al', 'Cy']);
  });

  it('hides terminated workers until asked', async () => {
    data.workers.value = [worker('Al', 'idle'), worker('Ex', 'terminated')];
    const page = render(WorkersView);
    const names = () => page.findAll('b.display').map(b => b.text());
    expect(names()).toEqual(['Al']);

    await page.find('input[type="checkbox"]').setValue(true);
    expect(names()).toEqual(['Al', 'Ex']);
  });

  it("shows a manager by its role, whatever its position is called", () => {
    data.workers.value = [
      { ...worker('Al', 'idle'), position: 'team-captain', role: 'project_manager' },
      worker('Bo', 'idle'),
    ];
    const [al, bo] = render(WorkersView).findAll('article.worker');
    expect(al!.text()).toContain('PM');
    expect(bo!.text()).not.toContain('PM');
  });

  it('shows workers of a daemon that sends no role yet', () => {
    const old: Partial<SnapshotWorker> = worker('Al', 'idle');
    delete old.role;
    data.workers.value = [old as SnapshotWorker];
    const [al] = render(WorkersView).findAll('article.worker');
    expect(al!.text()).toContain('coder');
  });

  it('shows the CEO first, with its state', () => {
    data.workers.value = [worker('Al', 'working')];
    data.status.value = {
      managedTeamsCount: 2,
      ceo: {
        name: 'Chief Executive Officer',
        backend: 'fake',
        model: 'm',
        status: 'waiting',
        queueDepth: 3,
      },
    } as OfficeStatus;
    const page = render(WorkersView);
    const names = page.findAll('b.display').map(b => b.text());
    expect(names).toEqual(['CEO', 'Al']);
    const ceo = page.find('.ceo');
    expect(ceo.text()).toContain('Waiting');
    expect(ceo.text()).toContain('3 queued');
    expect(ceo.text()).toContain('A free turn slot');
  });

  it('says so when nobody is hired yet', () => {
    expect(render(WorkersView).find('.empty').text()).toContain(
      'No workers yet'
    );
  });
});

describe('the inbox', () => {
  it('keeps an answer being written until it is sent, dismissed or the user signs out', async () => {
    data.inbox.value = [item('a', 'Which port?')];
    const typed = (page: ReturnType<typeof render>) => page.get<HTMLTextAreaElement>('textarea').element.value;
    let page = render(InboxView);
    await page.get('textarea').setValue('5310');
    page.unmount();
    page = render(InboxView);
    expect(typed(page)).toBe('5310');
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(api.postInboxByIdRespond).toHaveBeenCalledWith('a', { response: '5310' });
    expect(typed(page)).toBe('');
    await page.get('textarea').setValue('Never mind');
    await page.findAll('button').find(b => b.text() === 'Dismiss')!.trigger('click');
    await flushPromises();
    expect(typed(page)).toBe('');
    await page.get('textarea').setValue('Mine');
    forgetDrafts();
    await flushPromises();
    expect(typed(page)).toBe('');
    page.unmount();
  });

  it('leads to where what a message asks for is done, if it knows how', () => {
    const asks = (action: string) => ({ ...item(action, 'Help'), action }) as InboxItem;
    data.inbox.value = ['connect_provider', 'connect_search', 'restart', 'dance'].map(asks);
    const page = render(InboxView);
    expect(page.findAll('article').map(a => a.findAll('a.button').map(link => link.text()))).toEqual([
      ['Connect a provider'],
      ['Set up web search'],
      ['Restart from Settings'],
      [],
    ]);
  });

  it('says at the message itself why it could not be dismissed', async () => {
    data.inbox.value = [item('i1', 'One'), item('i2', 'Two')];
    const page = render(InboxView);
    api.postInboxByIdDismiss.mockRejectedValueOnce(new Error('It is gone'));
    const [first, second] = page.findAll('article');
    await second!.findAll('button').find(b => b.text() === 'Dismiss')!.trigger('click');
    await flushPromises();
    expect(second!.text()).toContain('It is gone');
    expect(first!.text()).not.toContain('It is gone');
  });

  it('says so when nothing waits', () => {
    expect(render(InboxView).find('.empty').text()).toContain(
      'Nothing waits for you'
    );
  });

  it('says so when the inbox is capped', () => {
    data.inbox.value = [item('i1', 'One'), item('i2', 'Two')];
    expect(render(InboxView).text()).not.toContain('Showing the oldest');

    data.inbox.value = [...data.inbox.value, item('i3', 'Three')];
    expect(render(InboxView).text()).toContain('Showing the oldest 3');
  });

  it('lists projects that wait for a decision', () => {
    data.projects.value = [
      { id: 'p1', name: 'Shop', status: 'proposed' },
      { id: 'p2', name: 'Blog', status: 'in_progress' },
    ] as Project[];
    const page = render(InboxView);
    expect(page.findAll('.decision h3').map(h3 => h3.text())).toEqual(['Shop']);
    expect(page.find('.empty').exists()).toBe(false);
  });

  it('sends an answer without the blanks around it, and only a real one', async () => {
    data.inbox.value = [item('i1', 'Which database?')];
    const page = render(InboxView);
    const answer = page.find('textarea');
    const send = page.find('button[type="submit"]');

    await answer.setValue('   ');
    expect(send.attributes('disabled')).toBeDefined();

    await answer.setValue('  Use SQLite \n');
    await page.find('form').trigger('submit');
    await flushPromises();
    expect(api.postInboxByIdRespond).toHaveBeenCalledWith('i1', {
      response: 'Use SQLite',
    });
    expect((answer.element as HTMLTextAreaElement).value).toBe('');
  });
});
