import { matching, TestOffice } from './harness';

describe('a manager that decides nothing on a blocked task', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['undecided-manager.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('is left alone after a few turns, and decides when the user says how', async () => {
    const { id } = await office.startProject();
    await office.event('task.updated', { taskId: 'T1', to: 'blocked' });
    await office.inboxItem('T1 waits for a decision');

    const pm = await office.worker('project-manager');
    const turns = async () =>
      matching(await office.events(), 'turn.started', { workerId: pm.id })
        .length;
    // The waits between turns are at most 100 ms here
    await new Promise(resolve => setTimeout(resolve, 500));
    const before = await turns();
    await new Promise(resolve => setTimeout(resolve, 2_000));
    expect(await turns()).toBe(before);
    const notices = async () =>
      (await office.cli<{ text: string }[]>('inbox', 'list')).filter(item =>
        item.text.includes('waits for a decision')
      );
    expect(await notices()).toHaveLength(1);

    // The news comes along with the user's message: the rule that answers
    // it reads the task from the news
    await office.cli(
      ...['message', 'send', `worker:${pm.id}`, 'Call off the stuck task.'],
      ...['--project', id]
    );
    await office.event('task.updated', { taskId: 'T1', to: 'cancelled' });
  });
});
