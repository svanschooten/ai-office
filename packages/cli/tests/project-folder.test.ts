import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { stat } from 'fs/promises';
import { compareFolder, projectFolders } from '../src/project-folder';

vi.mock('fs/promises', async original => {
  const actual = await original<typeof import('fs/promises')>();
  return { ...actual, stat: vi.fn(actual.stat) };
});

/** The nearest manifest upwards: what a remote daemon's user gets. */
async function nearest(start: string) {
  for await (const found of projectFolders(start)) return found;
  return undefined;
}

describe('projectFolders', () => {
  let root: string;
  const manifest = (folder: string, id: string) => {
    fs.mkdirSync(path.join(folder, '.ai-office'), { recursive: true });
    fs.writeFileSync(
      path.join(folder, '.ai-office', 'project.json'),
      JSON.stringify({ id, name: 'X', created: 'now' })
    );
  };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('walks up to the folder with project.json', async () => {
    manifest(root, 'p1');
    const sub = path.join(root, 'a', 'b');
    fs.mkdirSync(sub, { recursive: true });
    expect(await nearest(sub)).toEqual({ id: 'p1', root });
  });

  it('walks past the empty manifest the sandbox leaves', async () => {
    manifest(root, 'p3');
    const sub = path.join(root, 'nested');
    fs.mkdirSync(path.join(sub, '.ai-office'), { recursive: true });
    fs.writeFileSync(path.join(sub, '.ai-office', 'project.json'), '');
    expect(await nearest(sub)).toEqual({ id: 'p3', root });
  });

  it('skips an .ai-office folder without a manifest', async () => {
    manifest(root, 'p2');
    // Like the office home ~/.ai-office, or a project.md on its own
    const sub = path.join(root, 'nested');
    fs.mkdirSync(path.join(sub, '.ai-office'), { recursive: true });
    fs.writeFileSync(path.join(sub, '.ai-office', 'project.md'), 'ID: no\n');
    expect(await nearest(sub)).toEqual({ id: 'p2', root });
  });

  it.skipIf(process.platform === 'win32')(
    'walks past a named pipe instead of waiting on it',
    async () => {
      manifest(root, 'p4');
      const sub = path.join(root, 'nested');
      fs.mkdirSync(path.join(sub, '.ai-office'), { recursive: true });
      execFileSync('mkfifo', [path.join(sub, '.ai-office', 'project.json')]);
      expect(await nearest(sub)).toEqual({ id: 'p4', root });
    }
  );

  it('knows one folder under two spellings, as with a bind mount', async () => {
    const one = { dev: 1n, ino: 2n } as never;
    vi.mocked(stat).mockResolvedValueOnce(one).mockResolvedValueOnce(one);
    expect(await compareFolder('/mnt/c/Users', '/mnt/c/users')).toBe('same');

    const here = path.join(root, 'here');
    fs.mkdirSync(here);
    expect(await compareFolder(root, here)).toBe('other');
    // Not even a folder that is missing too
    const gone = path.join(root, 'gone');
    expect(await compareFolder(gone, gone)).toBe('missing');
  });
});
