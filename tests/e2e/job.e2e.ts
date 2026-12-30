import * as fs from 'fs';
import * as path from 'path';
import { matching, TestOffice } from './harness';

describe('a small job from start to finish', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['job.yaml'] });
  });
  afterAll(() => office?.destroy());

  it('is done by one worker, who asks the user once', async () => {
    const root = path.join(office.work, 'notes');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'a.md'), 'A note\n');
    const { id } = await office.cli<{ id: string }>(
      'job',
      'start',
      'Summarize the notes',
      '--dir',
      root
    );
    const asked = await office.inboxItem('Do the drafts count?');
    expect(asked.projectId).toBe(id);

    await office.cli('job', 'continue', id, 'Leave out the drafts');
    await office.status(id, 'completed');
    expect(fs.readFileSync(path.join(root, 'summary.md'), 'utf8')).toContain(
      'Two notes.'
    );
    const events = await office.events();
    expect(matching(events, 'worker.hired').map(e => e.data)).toEqual([
      expect.objectContaining({ position: 'assistant' }),
    ]);
    expect(matching(events, 'tool.call', { ok: false })).toEqual([]);
    expect(matching(events, 'message.failed')).toEqual([]);

    const accepted = await office.cli('project', 'accept', id);
    expect(accepted).toMatchObject({ kind: 'job', status: 'completed' });
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
  });
});
