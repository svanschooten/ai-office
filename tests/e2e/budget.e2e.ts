import { matching, TestOffice } from './harness';

describe('a project that runs out of budget', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['expensive.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('pauses with a notice, and goes on once it is raised', async () => {
    const { id } = await office.createProject();
    await office.cli('approve', 'team', id, '--budget-tokens', '50000');
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);

    await office.event('budget.exceeded', { projectId: id });
    await office.status(id, 'paused');
    await office.inboxItem('budget');
    const paused = await office.events();
    expect(matching(paused, 'project.completed')).toEqual([]);
    // Nothing goes on by itself: waiting for the end gives up at once
    await expect(office.status(id, 'completed')).rejects.toThrow(
      'is paused: out of budget'
    );

    await office.cli('project', 'budget', id, '--tokens', '500000');
    await office.cli('project', 'resume', id);
    await office.status(id, 'completed');
    expect(
      matching(await office.events(), 'budget.exceeded', { projectId: id })
    ).toHaveLength(1);
  });
});
