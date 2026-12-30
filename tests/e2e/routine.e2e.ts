import * as fs from 'fs';
import * as path from 'path';
import { matching, TestOffice } from './harness';

describe('a routine from its first run to the next', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['job.yaml'] });
  });
  afterAll(() => office?.destroy());

  it('has a small job done, and keeps how it went', async () => {
    const root = path.join(office.work, 'notes');
    fs.mkdirSync(root);
    const { id } = await office.cli<{ id: string }>(
      'routine',
      'add',
      'Summarize the notes',
      '--name',
      'Weekly',
      '--every',
      'month=31',
      '--at',
      '08:00',
      '--dir',
      root
    );
    const first = await office.cli<{ projectId: string }>('routine', 'run', id);
    const asked = await office.inboxItem('Do the drafts count?');
    expect(asked.projectId).toBe(first.projectId);
    await office.cli(
      'job',
      'continue',
      first.projectId,
      'Leave out the drafts'
    );
    await office.status(first.projectId, 'completed');

    // Seen without waiting for the next time
    await vi.waitFor(
      async () =>
        expect(await office.cli('routine', 'show', id)).toMatchObject({
          name: 'Weekly',
          runs: [{ number: 1, outcome: 'completed' }],
        }),
      { timeout: 10_000, interval: 500 }
    );
    const second = await office.cli<{ projectId: string }>(
      'routine',
      'run',
      id
    );
    await office.status(first.projectId, 'archived');
    await office.cli('project', 'cancel', second.projectId);
    const events = await office.events();
    expect(matching(events, 'routine.changed').map(e => e.data)).toEqual([
      { routine: id, name: 'Weekly', what: 'added' },
    ]);
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
  });
});
