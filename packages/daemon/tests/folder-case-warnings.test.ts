/** Who is told of a project on a case-insensitive drive, and when. */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { diagnose } from '../src/doctor';
import { OfficeDatabase } from '../src/store/office-database';
import { createTestCEO, createTestOffice } from '../../../tests/helpers/office';

// The check itself is tested in runtime/folder-case.test.ts
vi.mock('../src/runtime/folder-case', async importOriginal => ({
  ...(await importOriginal<object>()),
  isCaseInsensitive: (folder: string) => folder.includes('windows-drive'),
}));

describe('a project on a case-insensitive drive', () => {
  let base: string;
  const closers: Array<() => Promise<unknown>> = [];

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-drive-'));
  });

  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  const folder = (name: string) => {
    const full = path.join(base, name);
    fs.mkdirSync(full);
    return full;
  };

  const start = async () => {
    const office = createTestOffice();
    const ceo = createTestCEO(office);
    closers.push(
      () => office.close(),
      () => ceo.stop()
    );
    await ceo.start();
    const notices = async () =>
      (await office.getDatabase().messages.mailbox('user')).filter(
        m => m.metadata?.['caseInsensitiveProject'] !== undefined
      );
    const submit = async (name: string) =>
      (
        await ceo.projects.submitProject({
          name,
          description: 'A website',
          rootDirectory: folder(name),
        })
      ).projectId;
    // Its analysis may have failed by now, which is at rest too
    const hold = (id: string) =>
      ceo.projects.pauseProject(id).catch(() => undefined);
    return { ceo, notices, submit, hold };
  };

  it('is told of in the inbox when it is created there, once', async () => {
    const { ceo, notices, submit, hold } = await start();
    await submit('linux');
    expect(await notices()).toEqual([]);

    const id = await submit('windows-drive');
    expect(await notices()).toHaveLength(1);
    await hold(id);
    await ceo.projects.updateProject(id, {
      rootDirectory: folder('windows-drive-2'),
    });

    const [notice, ...rest] = await notices();
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ projectId: id });
    expect(notice!.markdown).toContain(path.join(base, 'windows-drive'));
    expect(notice!.markdown).toContain('ai-office office doctor');
  });

  it('is told of when it is moved there', async () => {
    const { ceo, notices, submit, hold } = await start();
    const id = await submit('linux');
    await ceo.projects.updateProject(id, { name: 'Renamed' });
    expect(await notices()).toEqual([]);

    await hold(id);
    await ceo.projects.updateProject(id, {
      rootDirectory: folder('windows-drive'),
    });
    expect(await notices()).toHaveLength(1);
  });

  it('is no longer pointed out once it is moved to a safe drive', async () => {
    const { ceo, notices, submit, hold } = await start();
    const id = await submit('windows-drive');
    const other = await submit('windows-drive-other');
    await hold(id);
    await ceo.projects.updateProject(id, { rootDirectory: folder('linux') });

    const state = Object.fromEntries(
      (await notices()).map(n => [n.projectId, n.status])
    );
    expect(state[id]).toBe('completed');
    expect(state[other]).not.toBe('completed');
  });

  it('is warned of by doctor, with its workers, unless archived', async () => {
    const database = new OfficeDatabase(path.join(base, 'office.db'));
    closers.push(() => database.close());
    await database.initializeSchema();
    const now = new Date().toISOString();
    const add = (id: string, name: string, status: 'executing' | 'archived') =>
      database.projects.save({
        id,
        name,
        description: '',
        status,
        rootDirectory: path.join(base, id),
        createdAt: now,
        updatedAt: now,
      });
    await add('windows-drive', 'there', 'executing');
    await add('linux', 'here', 'executing');
    await add('windows-drive-old', 'archived', 'archived');
    await add('moved', 'moved', 'executing');
    const left = path.join(base, 'windows-drive-left');
    vi.spyOn(database.workers, 'listActive').mockResolvedValue([
      { config: { current_project: 'moved', root_directory: left } },
    ] as never);

    const found = (
      await diagnose({ home: path.join(base, 'home'), env: {}, database })
    ).filter(c => c.name.startsWith('folder of '));

    expect(found.map(c => c.name).sort()).toEqual([
      'folder of moved',
      'folder of there',
    ]);
    const told = Object.fromEntries(found.map(c => [c.name, c.message]));
    expect(told['folder of there']).toContain(path.join(base, 'windows-drive'));
    expect(told['folder of there']).toContain('keep no secrets');
    expect(told['folder of moved']).toContain(`Workers still work in ${left}`);
    expect(told['folder of moved']).toContain('Restart the daemon');
    expect(told['folder of there']).not.toContain('Restart the daemon');
  });
});
