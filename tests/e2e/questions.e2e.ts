import { matching, TestOffice } from './harness';

describe('a question to the user', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['user-question.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('reaches the inbox, and the answer reaches the asker', async () => {
    const { id } = await office.createProject();
    await office.cli('approve', 'team', id);
    const question = await office.inboxItem('Which tone');
    expect(question.projectId).toBe(id);

    await office.cli('inbox', 'reply', question.id, 'Make it cheerful.');
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);
    await office.status(id, 'completed');

    const pm = await office.event('worker.hired', {
      position: 'project-manager',
    });
    expect(
      matching(await office.events(), 'message.delivered', {
        to: `worker:${pm.workerId}`,
        intent: 'response',
      })
    ).not.toHaveLength(0);
  });
});

describe('a worker asking a peer', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['peer-question.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('ends its turn, and carries on with the answer', async () => {
    const { id } = await office.startProject();
    await office.status(id, 'completed');
    const events = await office.events();
    const hired = (position: string) =>
      `worker:${matching(events, 'worker.hired', { position })[0]!.workerId}`;
    const writer = hired('writer');
    const manager = hired('project-manager');

    const question = matching(events, 'message.sent', {
      from: writer,
      to: manager,
      intent: 'request',
    });
    const answer = matching(events, 'message.sent', {
      from: manager,
      to: writer,
      intent: 'response',
    });
    expect(question).toHaveLength(1);
    expect(answer).toHaveLength(1);
    // The writer waited for it rather than working on
    const waited = matching(events, 'worker.status_changed', {
      workerId: writer.slice('worker:'.length),
      to: 'waiting',
    });
    expect(
      waited.some(e => e.seq > question[0]!.seq && e.seq < answer[0]!.seq)
    ).toBe(true);
    expect(matching(events, 'tool.call', { ok: false })).toEqual([]);
  });
});

describe('a question to the CEO', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['ceo-question.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('is answered, and so is what follows, in one conversation', async () => {
    await office.cli('message', 'send', 'ceo', 'How far are we?');
    const { id } = await office.inboxItem('half way');
    await office.cli('message', 'reply', id, 'And tomorrow?');
    const followed = await office.inboxItem('Tomorrow it is finished');

    const [first, second] = await Promise.all(
      [id, followed.id].map(m => office.api().getMessagesById(m))
    );
    expect(second!.threadId).toBe(first!.threadId);
    expect(second!.subject).toBe(first!.subject);

    await office.cli('inbox', 'reply', followed.id, 'Who works on it?');
    const last = await office.inboxItem('The writer does');
    expect((await office.api().getMessagesById(last.id)).threadId).toBe(
      first!.threadId
    );
  });
});
