/** An office put back from a backup, by the CLI on its own computer. */
import * as fs from 'fs';
import * as path from 'path';
import { TestOffice } from './harness';

describe('restoring a backup', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['happy.yaml'] });
  });
  afterAll(() => office?.destroy());

  const facts = async () =>
    (
      await office.cli<{ items: { text: string }[] }>('memory', 'list')
    ).items.map(({ text }) => text);

  it('goes back to the day of the backup, and to now again', async () => {
    const folder = path.join(office.work, 'backups');
    fs.mkdirSync(folder);
    await office.cli('memory', 'add', 'Before the backup');
    await office.cli('backup', 'folder', folder, '--yes');
    const { name } = await office.cli<{ name: string }>('backup', 'make');
    await office.cli('memory', 'add', 'After the backup');

    const running = await office.runCli(['backup', 'restore', name, '--yes']);
    expect(running.code).toBe(1);
    expect(running.err).toContain('Stop it first');

    await office.cli('office', 'stop');
    const file = path.join(folder, name);
    await office.cli('backup', 'restore', file, '--yes');
    expect(await facts()).toEqual(['Before the backup']);

    await office.cli('office', 'stop');
    await office.cli('backup', 'restore', '--undo', '--yes');
    await office.cli('office', 'start');
    expect(await facts()).toEqual(['Before the backup', 'After the backup']);
  });
});
