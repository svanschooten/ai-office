import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isCaseInsensitive } from '../../src/runtime/folder-case';

/** What `lstat` answers, set by a test to stand in for another file system. */
const stat = vi.hoisted(() => ({
  lstat: undefined as
    ((file: string, real: typeof import('fs')) => unknown) | undefined,
}));

vi.mock('fs', async importOriginal => {
  const real = await importOriginal<typeof import('fs')>();
  return {
    ...real,
    lstatSync: (file: string, options: never) =>
      stat.lstat === undefined
        ? real.lstatSync(file, options)
        : stat.lstat(file, real),
  };
});

/** As a Windows drive: any spelling of a name finds the entry. */
const insensitive = (file: string, real: typeof import('fs')) => {
  const name = path.basename(file).toLowerCase();
  const entry = real
    .readdirSync(path.dirname(file))
    .find(e => e.toLowerCase() === name);
  return entry === undefined
    ? undefined
    : real.lstatSync(path.join(path.dirname(file), entry), { bigint: true });
};

/** The disk of a Mac is not, unless made so; nor is Windows'. */
const onLinux = process.platform === 'linux';

describe('whether a folder is case-insensitive', () => {
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-case-'));
  });

  afterEach(() => {
    stat.lstat = undefined;
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const within = (name: string) => path.join(folder, name);

  it.runIf(onLinux)(
    'tells a case-sensitive folder, and leaves it as it was',
    () => {
      fs.mkdirSync(within('.ai-office'));
      const before = fs.statSync(folder).mtimeMs;
      expect(isCaseInsensitive(folder)).toBe(false);
      expect(fs.readdirSync(folder)).toEqual(['.ai-office']);
      expect(fs.statSync(folder).mtimeMs).toBe(before);
    }
  );

  it('tells a case-insensitive one', () => {
    fs.mkdirSync(within('.ai-office'));
    stat.lstat = insensitive;
    expect(isCaseInsensitive(folder)).toBe(true);
  });

  it.runIf(onLinux)(
    'takes two listed spellings for two files, also as hard links',
    () => {
      fs.writeFileSync(within('readme'), '');
      fs.linkSync(within('readme'), within('README'));
      expect(isCaseInsensitive(folder)).toBe(false);
    }
  );

  it.runIf(process.platform === 'darwin')("tells a Mac's own disk", () => {
    fs.mkdirSync(within('.ai-office'));
    expect(isCaseInsensitive(folder)).toBe(true);
  });

  it('asks about an empty folder by its own name', () => {
    if (onLinux) expect(isCaseInsensitive(folder)).toBe(false);
    stat.lstat = insensitive;
    expect(isCaseInsensitive(folder)).toBe(true);
  });

  it("can't tell when there is nothing to go by", () => {
    fs.writeFileSync(within('123'), '');
    expect(isCaseInsensitive(within('gone'))).toBeUndefined();
    expect(isCaseInsensitive(within('123'))).toBeUndefined();
    fs.writeFileSync(within('notes'), '');
    stat.lstat = () => {
      throw new Error('EACCES');
    };
    expect(isCaseInsensitive(folder)).toBeUndefined();
    stat.lstat = () => ({ dev: 1n, ino: 0n });
    expect(isCaseInsensitive(folder)).toBeUndefined();
    // Another file under the other spelling, which the listing didn't show
    let ino = 0n;
    stat.lstat = () => ({ dev: 1n, ino: ++ino });
    expect(isCaseInsensitive(folder)).toBeUndefined();
  });
});
