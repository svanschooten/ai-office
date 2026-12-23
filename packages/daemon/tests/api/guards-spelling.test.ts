/** A file system that takes two spellings for one folder, as /mnt/c does. */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dataFolderClash } from '../../src/api/guards';

vi.mock('fs', async importOriginal => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    // Linux can't show it, so `users` is made the same folder as `Users`
    statSync: (p: string, options: object) =>
      actual.statSync(p.replace('/users', '/Users'), options),
  };
});

describe('dataFolderClash with a folder spelled two ways', () => {
  let base: string;
  let denied: string[];

  beforeAll(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-spelling-'))
    );
    const home = path.join(base, 'Users', 'me', '.ai-office');
    fs.mkdirSync(home, { recursive: true });
    denied = [home];
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

  it('finds a project around the data folder', () => {
    expect(dataFolderClash(path.join(base, 'users'), denied)).toBe('around');
  });

  it('finds a project inside the data folder', () => {
    const folder = path.join(base, 'users', 'me', '.ai-office', 'new');
    expect(dataFolderClash(folder, denied)).toBe('inside');
  });

  it('leaves other folders alone', () => {
    const folder = path.join(base, 'users', 'you');
    expect(dataFolderClash(folder, denied)).toBeUndefined();
  });
});
