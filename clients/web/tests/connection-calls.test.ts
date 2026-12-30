import { ApiRequestError, type ConnectionCall, type InboxItem, type Message } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, toValue, type Component } from 'vue';

const calls = ref<ConnectionCall[]>([]);
/** All of them, settled ones too, by id. */
const all = ref<Record<string, ConnectionCall>>({});
const loading = ref(false);
const inbox = ref<InboxItem[]>([]);
const mail = ref<Message[]>([]);
vi.mock('@/api/queries', () => ({
  LIST_CAP: 1000,
  useConnectionCalls: () => ({ data: calls, isPending: loading, error: ref(null) }),
  useConnectionCall: (id: () => string) => ({ data: computed(() => all.value[toValue(id)]), error: ref(null) }),
  useInbox: () => ({ data: inbox, error: ref(null) }),
  useProjects: () => ({ data: ref([]), error: ref(null) }),
  usePendingStaff: () => ({ data: ref([]), error: ref(null) }),
  useSnapshot: () => ({ data: ref({ seq: 1, projects: [], workers: [] }), error: ref(null) }),
  useMessage: (id: () => string) => ({ data: computed(() => mail.value.find(m => m.id === id())), error: ref(null) }),
}));

const api = vi.hoisted(() => ({
  postConnectionCallsByIdAllow: vi.fn(),
  postConnectionCallsByIdRefuse: vi.fn(),
  postConnectionCallsByIdAnswer: vi.fn(),
  postInboxByIdDismiss: vi.fn(),
}));
const scopes = new Set<string>();
vi.mock('@/api/client', () => ({
  api,
  may: (scope: string) => scopes.has(scope),
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const { default: ConnectionCallCard } = await import('@/components/connections/ConnectionCallCard.vue');
const { default: InboxList } = await import('@/components/InboxList.vue');
const { default: MailList } = await import('@/office/panels/MailList.vue');
const { default: MessagePanel } = await import('@/office/panels/MessagePanel.vue');

const CALL: ConnectionCall = {
  id: 'c1',
  projectId: 'p1',
  projectName: 'Shop',
  workerId: 'w1',
  workerName: 'Ann',
  connection: 'github',
  url: 'https://api.githubcopilot.com/mcp/',
  tool: 'add_issue_comment',
  version: 'v1',
  arguments: { body: 'Done **now** <img src=x>\u202Eevil', issue: 4 },
  state: 'waiting',
  createdAt: '2026-12-30T10:00:00Z',
  updatedAt: '2026-12-30T10:00:00Z',
};
const ITEM: InboxItem = { id: 'c1', senderId: 'worker:w1', senderName: 'Ann', text: 'Ann wants to use a tool', projectId: 'p1', createdAt: CALL.createdAt };

/** The office has it so from now on. */
const becomes = (change: Partial<ConnectionCall>) => {
  const now = { ...all.value['c1']!, ...change };
  all.value = { c1: now };
  calls.value = ['waiting', 'sending', 'asks'].includes(now.state) ? [now] : [];
  if (calls.value.length === 0) inbox.value = [];
  return now;
};

const show = (component: Component, props: Record<string, unknown> = {}) =>
  mount(component, {
    props,
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]], stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  });
const card = () => show(ConnectionCallCard, { id: 'c1' });
type View = ReturnType<typeof card>;
const button = (view: View, name: string) => view.findAll('button').find(b => b.text() === name);
const click = async (view: View, name: string) => {
  await button(view, name)!.trigger('click');
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  localStorage.clear();
  scopes.clear();
  ['read', 'interact', 'approve', 'admin'].forEach(s => scopes.add(s));
  all.value = { c1: CALL };
  calls.value = [CALL];
  inbox.value = [ITEM];
  mail.value = [];
  loading.value = false;
  api.postConnectionCallsByIdAllow.mockReset().mockImplementation(async () => becomes({ state: 'sent' }));
  api.postConnectionCallsByIdAnswer.mockReset().mockImplementation(async () => becomes({ state: 'sent' }));
  api.postConnectionCallsByIdRefuse.mockReset().mockImplementation(async (_id: string, { why }: { why?: string }) => becomes({ state: 'refused', ...(why ? { note: why } : {}) }));
});

describe('a call that waits', () => {
  it('shows all that is sent as plain text, hidden characters and all', () => {
    const view = card();
    for (const text of ['Ann wants to use add_issue_comment', 'GitHub, connection github', 'Shop', 'Nothing has been sent']) {
      expect(view.text()).toContain(text);
    }
    expect(view.get('pre').text()).toContain('Done **now** <img src=x>\\u202eevil');
    expect(view.find('img').exists()).toBe(false);
    expect(view.text()).not.toContain('This is long');
    expect(view.find('input[type=text]').exists()).toBe(false);
    expect(view.find('textarea').exists()).toBe(false);
    expect(button(view, 'Dismiss')).toBeUndefined();
  });

  it('says how much there is when it is long', () => {
    all.value = { c1: { ...CALL, arguments: { body: 'x'.repeat(5000) } } };
    expect(card().text()).toContain('This is long: 3 lines, 5,016 characters');
  });

  it('allows it, and says how it went', async () => {
    const view = card();
    await click(view, 'Allow this call');
    expect(api.postConnectionCallsByIdAllow).toHaveBeenCalledWith('c1', {});
    expect(view.get('[role=status]').text()).toBe('Sent. The worker has the answer.');
    expect(view.text()).not.toContain('elsewhere');
    expect(button(view, 'Allow this call')).toBeUndefined();
  });

  it('refuses it with why, and can remember that', async () => {
    const view = card();
    await view.get('input[name=remember]').setValue(true);
    expect(view.text()).toContain('If you refuse: the tool is turned off');
    await click(view, 'Refuse');
    expect(api.postConnectionCallsByIdRefuse).not.toHaveBeenCalled();
    await view.get('textarea').setValue(' Not this week ');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(api.postConnectionCallsByIdRefuse).toHaveBeenCalledWith('c1', { why: 'Not this week', remember: true });
    expect(view.get('[role=status]').text()).toBe('Refused: nothing was sent. Reason given: Not this week The tool is off from now on.');
  });

  it('can remember an allow', async () => {
    const view = card();
    await view.get('input[name=remember]').setValue(true);
    expect(view.text()).toContain('unseen, in every project with this connection');
    await click(view, 'Allow this call');
    expect(api.postConnectionCallsByIdAllow).toHaveBeenCalledWith('c1', { remember: true });
  });

  it('turns the buttons off while it sends', async () => {
    api.postConnectionCallsByIdAllow.mockReturnValue(new Promise(() => {}));
    const view = card();
    await click(view, 'Allow this call');
    expect(button(view, 'Sending…')!.attributes('disabled')).toBeDefined();
    expect(button(view, 'Refuse')!.attributes('disabled')).toBeDefined();
  });

  it('says why it could not be sent, and goes on waiting', async () => {
    api.postConnectionCallsByIdAllow.mockRejectedValue(new Error('Nothing was sent: no answer. The call still waits.'));
    const view = card();
    await click(view, 'Allow this call');
    expect(view.get('[role=alert]').text()).toContain('The call still waits');
    expect(button(view, 'Allow this call')!.attributes('disabled')).toBeUndefined();
  });

  it('says when someone else answered it meanwhile', async () => {
    const view = card();
    becomes({ state: 'sent' });
    await flushPromises();
    expect(view.text()).toContain('answered elsewhere');
    expect(view.text()).toContain('Sent. The worker has the answer.');
  });

  it('says so also when the answer here came too late', async () => {
    api.postConnectionCallsByIdAllow.mockImplementation(async () => {
      becomes({ state: 'refused' });
      throw new ApiRequestError('This call was answered already', 409, 'conflict');
    });
    const view = card();
    await click(view, 'Allow this call');
    expect(view.text()).toContain('answered elsewhere');
    expect(view.text()).toContain('Refused: nothing was sent.');
  });

  it.each([
    ['failed', 'the service says that it failed'],
    ['unknown', 'It may have been done; look at the service'],
    ['closed', 'Closed: nothing was sent, because the project has ended.'],
  ] as const)('says how a %s one went', (state, text) => {
    all.value = { c1: { ...CALL, state, note: 'the project has ended' } };
    const view = card();
    expect(view.text()).toContain(text);
    expect(view.text()).not.toContain('elsewhere');
  });

  it('needs the approve scope to answer, and admin to remember', () => {
    scopes.delete('admin');
    let view = card();
    expect(view.find('input').exists()).toBe(false);
    expect(button(view, 'Allow this call')).toBeDefined();
    scopes.delete('approve');
    view = card();
    expect(view.findAll('button')).toHaveLength(0);
  });
});

describe('a question of the service', () => {
  type Question = NonNullable<ConnectionCall['question']>;
  const PLAIN: Question = { id: 'q1', text: 'Change **Dentist**?\n<a href="https://x.example">Yes</a>\u202E', fields: [], until: '2026-12-30T10:10:00Z' };
  const FIELDS: Question['fields'] = [
    { name: 'note', label: 'A note', kind: 'text', required: true },
    { name: 'minutes', label: 'Minutes', kind: 'number', required: false, usual: 30 },
    { name: 'guests', label: 'Tell the guests', kind: 'yes-no', required: true },
    { name: 'room', label: 'Room', kind: 'choice', options: [{ value: 'r1', label: 'Blue' }, { value: 'r2', label: 'Red' }], required: false },
    { name: 'days', label: 'Days', kind: 'choices', options: [{ value: 'mo', label: 'Monday' }, { value: 'tu', label: 'Tuesday' }], required: false, usual: ['mo'] },
  ];
  const asks = (question: Question = PLAIN) => becomes({ state: 'asks', question });

  it('comes in the same card once the call is allowed', async () => {
    api.postConnectionCallsByIdAllow.mockImplementation(async () => asks());
    const view = card();
    await click(view, 'Allow this call');
    expect(view.get('h3').text()).toBe('GitHub asks you something before it goes on with add_issue_comment');
    expect(view.text()).toContain('You can answer until');
    expect(view.text()).not.toContain('elsewhere');
    expect(button(view, 'Allow this call')).toBeUndefined();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(api.postConnectionCallsByIdAnswer).toHaveBeenCalledWith('c1', { question: 'q1', yes: true });
    expect(view.get('[role=status]').text()).toBe('Sent. The worker has the answer.');
    expect(view.text()).not.toContain('elsewhere');
  });

  it('shows the words of the service as plain text, with what was sent', () => {
    asks();
    const view = card();
    expect(view.get('.words').text()).toBe('Change **Dentist**?\n<a href="https://x.example">Yes</a>⟨U+202E⟩');
    expect(view.find('.words a').exists()).toBe(false);
    expect(view.get('pre').text()).toContain('Done **now**');
    expect(view.text()).not.toContain('password');
    expect(button(view, 'Put away')).toBeUndefined();
  });

  it('passes on a no, and does not call that sent', async () => {
    asks({ ...PLAIN, fields: FIELDS });
    api.postConnectionCallsByIdAnswer.mockImplementation(async () => becomes({ state: 'failed' }));
    const view = card();
    await click(view, 'No');
    expect(api.postConnectionCallsByIdAnswer).toHaveBeenCalledWith('c1', { question: 'q1', yes: false });
    expect(view.get('[role=status]').text()).toBe('You said no to GitHub. The worker has its answer.');
  });

  it('asks for what is needed, and sends each value as its kind', async () => {
    asks({ ...PLAIN, fields: FIELDS });
    const view = card();
    expect(view.text()).toContain('Never fill in a password, key or code here');
    await view.get('form').trigger('submit');
    expect(view.get('[role=alert]').text()).toBe('Fill in “A note”.');
    const [note, minutes] = view.findAll('input[type=text]');
    const [guests, room] = view.findAll('select');
    await note!.setValue('See you');
    // Nothing the service didn't suggest is chosen beforehand
    expect(guests!.element.value).toBe('');
    await guests!.setValue('no');
    await minutes!.setValue('soon');
    await view.get('form').trigger('submit');
    expect(view.get('[role=alert]').text()).toBe('“Minutes” takes a number.');
    await minutes!.setValue('45');
    await room!.setValue('r2');
    await view.findAll('input[type=checkbox]')[1]!.setValue(true);
    expect(api.postConnectionCallsByIdAnswer).not.toHaveBeenCalled();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(api.postConnectionCallsByIdAnswer).toHaveBeenCalledWith('c1', { question: 'q1', yes: true, values: { note: 'See you', minutes: 45, guests: false, room: 'r2', days: ['mo', 'tu'] } });
  });

  it('leaves out what is optional and empty', async () => {
    asks({ ...PLAIN, fields: FIELDS.slice(3, 4) });
    const view = card();
    await view.get('form').trigger('submit');
    expect(api.postConnectionCallsByIdAnswer).toHaveBeenCalledWith('c1', { question: 'q1', yes: true, values: {} });
  });

  it('keeps what was typed while the list is read again, and starts anew for a next question', async () => {
    asks({ ...PLAIN, fields: FIELDS.slice(0, 1) });
    const view = card();
    await view.get('input').setValue('See you');
    asks({ ...PLAIN, fields: FIELDS.slice(0, 1) });
    await flushPromises();
    expect(view.get('input').element.value).toBe('See you');
    api.postConnectionCallsByIdAnswer.mockImplementation(async () => asks({ id: 'q2', text: 'Really?', fields: FIELDS.slice(0, 1), until: '2026-12-30T10:12:00Z' }));
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(view.get('.words').text()).toBe('Really?');
    expect(view.get('input').element.value).toBe('');
  });

  it('says why an answer was not taken, and can be answered again', async () => {
    asks();
    api.postConnectionCallsByIdAnswer.mockRejectedValue(new Error('Too long'));
    const view = card();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(view.get('[role=alert]').text()).toContain('Too long');
    expect(button(view, 'Yes')!.attributes('disabled')).toBeUndefined();
  });

  it('says when it was answered elsewhere, also after this card allowed the call', async () => {
    api.postConnectionCallsByIdAllow.mockImplementation(async () => asks());
    const view = card();
    await click(view, 'Allow this call');
    becomes({ state: 'sent' });
    await flushPromises();
    expect(view.text()).toContain('answered elsewhere');
  });

  it('is in the inbox without having waited, and needs the approve scope', () => {
    scopes.delete('approve');
    asks({ ...PLAIN, fields: FIELDS });
    const view = show(InboxList);
    expect(view.get('[data-call]').text()).toContain('GitHub asks you something');
    expect(view.find('[data-call] input').exists()).toBe(false);
    expect(button(view as View, 'Yes')).toBeUndefined();
  });

  it('is in the building too', () => {
    asks();
    expect(show(MessagePanel, { id: 'c1', building: { floors: [] } }).text()).toContain('GitHub asks you something');
  });
});

describe('the inbox', () => {
  it('has the card in place of the message, with no reply or dismiss', () => {
    const view = show(InboxList);
    expect(view.findAll('[data-call]')).toHaveLength(1);
    expect(view.text()).toContain('Decisions');
    expect(view.text()).not.toContain('Nothing waits for you');
    expect(view.find('textarea').exists()).toBe(false);
    expect(button(view, 'Dismiss')).toBeUndefined();
  });

  it('has no reply field before it is known which are calls', () => {
    calls.value = [];
    loading.value = true;
    expect(show(InboxList).find('textarea').exists()).toBe(false);
  });

  it('keeps an answered one with how it went, until it is put away', async () => {
    const view = show(InboxList);
    await click(view, 'Allow this call');
    expect(view.text()).toContain('Sent. The worker has the answer.');
    await click(view, 'Put away');
    expect(view.find('[data-call]').exists()).toBe(false);
    expect(view.text()).toContain('Nothing waits for you');
  });
});

describe('in the building', () => {
  const message = { id: 'c1', seq: 1, from: 'worker:w1', to: 'user', intent: 'request', subject: 'A call waits', markdown: 'run `ai-office connection approve c1`', status: 'awaiting_user', createdAt: CALL.createdAt, metadata: { connectionCall: 'c1' } } as unknown as Message;

  it('opens a call as its card, also once it is answered', async () => {
    const view = show(MessagePanel, { id: 'c1', building: { floors: [] } });
    expect(view.find('[data-call]').exists()).toBe(true);
    becomes({ state: 'sent' });
    await flushPromises();
    expect(view.get('[data-call]').text()).toContain('Sent. The worker has the answer.');
  });

  it('opens a settled call from the mail as its card', () => {
    calls.value = [];
    inbox.value = [];
    mail.value = [{ ...message, status: 'completed' }];
    all.value = { c1: { ...CALL, state: 'refused' } };
    expect(show(MessagePanel, { id: 'c1', building: { floors: [] } }).find('[data-call]').exists()).toBe(true);
  });

  it('offers only to open one in the mail', () => {
    const view = show(MailList, { messages: [message], empty: '' });
    expect(view.text()).toContain('Open it to see all of it, and to answer');
    expect(view.text()).not.toContain('ai-office connection');
    expect(view.findAll('button').map(b => b.text())).toEqual(['Open']);
  });
});
