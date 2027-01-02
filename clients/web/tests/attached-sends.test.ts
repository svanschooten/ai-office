/** Every form that takes files names them in what it sends, and clears them once sent. */
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const api = vi.hoisted(() => ({
  postInboxByIdRespond: vi.fn(),
  postProjectsByIdAnswers: vi.fn(),
  postProjectsByIdChange: vi.fn(),
  postJobsByIdContinue: vi.fn(),
  postMessages: vi.fn(),
  getUploadsModels: vi.fn(),
}));
vi.mock('@/api/client', () => ({ describeError: String, api, may: () => true }));
const none = () => ({ data: ref(undefined), error: ref(null) });
vi.mock('@/api/queries', () => ({
  useAnswers: () => ({ data: ref({ questions: [{ question: 'How fast?', kind: 'question' }], notes: '' }), error: ref(null) }),
  useTasks: none,
  useUsage: none,
  useThread: none,
  useThreads: () => ({ data: ref([]), error: ref(null) }),
  useTeam: () => ref([]),
  THREAD_CAP: 200,
  CHAT_CAP: 200,
  addressOf: (id: string) => `worker:${id}`,
  useChat: () => ({ data: ref({ sent: [], received: [], toCeo: [], fromCeo: [] }), error: ref(null) }),
}));

const { default: InboxMessage } = await import('@/components/InboxMessage.vue');
const { default: ProjectQuestions } = await import('@/components/project/ProjectQuestions.vue');
const { default: ChangeForm } = await import('@/components/project/ChangeForm.vue');
const { default: JobHelp } = await import('@/components/project/JobHelp.vue');
const { default: ProjectMessages } = await import('@/components/project/ProjectMessages.vue');
const { default: ChatPanel } = await import('@/office/panels/ChatPanel.vue');
const { trayOf } = await import('@/lib/attachments');
const { answers, draftOf, forgetDrafts, letterTo } = await import('@/lib/drafts');

const chosen = (key: string, status: 'done' | 'uploading' = 'done') =>
  trayOf(key).items.push({
    key: 1, file: new File(['x'], 'a.txt'), name: 'a.txt', image: false, status, progress: 1,
    id: status === 'done' ? 'f1' : undefined, error: undefined, retry: false, warnings: [], thumb: undefined,
  });

const global = { plugins: [VueQueryPlugin], stubs: ['RouterLink', 'ActionDialog', 'MarkdownText', 'LimitFields'] };
const JOB = { id: 'p1', kind: 'job', status: 'paused' };

const FORMS = [
  {
    name: 'an answer in the inbox', key: 'answer i1', call: api.postInboxByIdRespond,
    open: () => mount(InboxMessage, { global, props: { item: { id: 'i1', type: 'message', projectId: 'p1', text: 'Which?', senderId: 'w1', createdAt: '2027-01-01T00:00:00Z', action: undefined } as never, project: 'Atlas' } }),
    write: () => (answers['i1'] = 'That one'),
  },
  {
    name: 'an answer to a question of the project', key: 'question p1 How fast?', call: api.postProjectsByIdAnswers,
    open: () => mount(ProjectQuestions, { global, props: { project: { id: 'p1', status: 'executing' } } }),
    write: () => (answers['p1 How fast?'] = 'Very'),
  },
  {
    name: 'a change', key: 'change p1', call: api.postProjectsByIdChange,
    open: () => mount(ChangeForm, { global, props: { project: { id: 'p1' }, text: 'Blue' } }),
    write: () => undefined,
  },
  {
    name: 'help for a small job', key: 'job p1', call: api.postJobsByIdContinue,
    open: () => mount(JobHelp, { global, props: { project: JOB as never } }),
    write: () => (answers['job p1'] = 'Go on'),
  },
  {
    name: 'a message about a project', key: 'message p1', call: api.postMessages,
    open: () => mount(ProjectMessages, { global, props: { projectId: 'p1' } }),
    write: () => (draftOf('p1').markdown = 'See this'),
  },
  {
    name: 'a message to a worker', key: 'chat w1', call: api.postMessages,
    open: () => mount(ChatPanel, { global, props: { who: { id: 'w1', name: 'Ada', projectId: 'p1' } } }),
    write: () => (letterTo('w1').markdown = 'See this'),
  },
];

beforeEach(() => {
  forgetDrafts();
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({ items: [], threadId: 't' }));
});

it('leaves files out of a message that is about no project, and sends it', async () => {
  letterTo('w2').markdown = 'Hello';
  chosen('chat w2', 'uploading');
  const view = mount(ChatPanel, { global, props: { who: { id: 'w2', name: 'Bo' } } });
  expect(view.text()).toContain('The files you chose stay here');
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(api.postMessages).toHaveBeenCalledOnce();
  expect(api.postMessages.mock.calls[0]![0]).not.toHaveProperty('files');
  expect(trayOf('chat w2').items).toHaveLength(1);
});

for (const form of FORMS) {
  it(`sends the files with ${form.name}, once they are in`, async () => {
    form.write();
    chosen(form.key, 'uploading');
    const view = form.open();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(form.call).not.toHaveBeenCalled();
    trayOf(form.key).items.length = 0;
    chosen(form.key);
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(form.call).toHaveBeenCalledOnce();
    expect(form.call.mock.calls[0]!.at(-1)).toMatchObject({ files: ['f1'] });
    expect(trayOf(form.key).items).toEqual([]);
  });
}

it('asks who gets the files of a message by whom it is to', async () => {
  const asked = async (open: () => unknown) => {
    api.getUploadsModels.mockClear();
    open();
    await flushPromises();
    return api.getUploadsModels.mock.calls.at(-1)![0];
  };
  chosen('message p1');
  expect(await asked(() => mount(ProjectMessages, { global, props: { projectId: 'p1' } }))).toMatchObject({ to: 'pm:p1', intent: 'inform' });
  chosen('chat w1');
  expect(await asked(() => mount(ChatPanel, { global, props: { who: { id: 'w1', name: 'Ada', projectId: 'p1' } } }))).toMatchObject({ to: 'worker:w1', intent: 'request' });
});
