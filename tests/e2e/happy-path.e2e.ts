import * as fs from 'fs';
import * as path from 'path';
import { matching, TestOffice } from './harness';

describe('a project from start to finish', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['flaky-analysis.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('is analysed, staffed, planned, worked and completed', async () => {
    const { id, root } = await office.startProject();
    await office.status(id, 'completed');
    const events = await office.events();

    expect(fs.readFileSync(path.join(root, 'post.md'), 'utf8')).toContain(
      'They have desks.'
    );
    expect(matching(events, 'worker.hired').map(e => e.data)).toEqual([
      expect.objectContaining({ position: 'project-manager' }),
      expect.objectContaining({ position: 'writer' }),
    ]);
    expect(
      matching(events, 'task.updated', { taskId: 'T1' }).map(
        e => (e.data as { to: string }).to
      )
    ).toEqual(expect.arrayContaining(['in_progress', 'review', 'done']));
    expect(matching(events, 'project.plan_approved')).toHaveLength(1);
    expect(matching(events, 'project.completed')).toHaveLength(1);
    expect(matching(events, 'tool.call', { ok: false })).toEqual([]);
    expect(matching(events, 'message.failed')).toEqual([]);

    // The analysis got through a 429, a 503 and an answer that did not fit
    expect(
      matching(events, 'llm.call', { projectId: id })
        .slice(0, 4)
        .map(e => (e.data as { ok: boolean }).ok)
    ).toEqual([false, false, false, true]);
    expect(
      office
        .calls()
        .map(c => c.rule)
        .slice(0, 4)
    ).toEqual([
      'analysis rate limited',
      'analysis server error',
      'analysis invalid',
      'analysis',
    ]);

    // The whole run is in an unbroken audit log
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
  });
});
