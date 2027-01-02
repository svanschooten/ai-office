import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from '../../../tests/helpers/cli';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-empty-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

describe('an id or a name that is empty, such as from an unset variable', () => {
  it.each([
    [['connection', 'show', ''], 'name'],
    [['connection', 'remove', ''], 'name'],
    [['project', 'show', ''], 'id'],
    [['worker', 'show', ''], 'name'],
    [['connection', 'give', 'a-project', ''], 'name'],
    [['message', 'show', '  '], 'id'],
    [['project', 'move', '', 'a-project'], 'folder'],
    [['backup', 'folder', ''], 'folder'],
    [['folder', 'create', '  '], 'path'],
  ])('is said plainly: %j', async (args, what) => {
    const run = await runCli([...args, '--json'], { home });
    expect(run.code).toBe(1);
    expect(JSON.parse(run.err)).toMatchObject({
      error: { message: expect.stringContaining(`The ${what} is empty`) },
    });
  });

  it('is refused for an option that points at one thing too', async () => {
    const run = await runCli(
      ['connection', 'give', 'a-project', 'desk', '--position', ''],
      { home }
    );
    expect(run.err).toContain('--position is empty');
  });

  it('is refused for a folder, which would else be the current one', async () => {
    for (const command of [
      ['project', 'create', 'x'],
      ['job', 'start', 'x'],
    ]) {
      const run = await runCli([...command, '--dir', ''], { home });
      expect(run.err).toContain('--dir is empty');
    }
  });
});
