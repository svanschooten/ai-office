import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dataFolderClash, validateRootDirectory } from '../../src/api/guards';

describe('validateRootDirectory', () => {
  let base: string;
  let home: string;
  let data: string;
  let outside: string;

  beforeAll(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-guards-'))
    );
    home = path.join(base, 'home');
    data = path.join(home, '.ai-office');
    outside = path.join(base, 'outside');
    fs.mkdirSync(path.join(home, 'work'), { recursive: true });
    fs.mkdirSync(data);
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(home, 'link'));
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

  const opts = () => ({ roots: [home], denied: [data] });

  it('accepts folders inside a root, also not-yet-existing ones', () => {
    expect(validateRootDirectory(path.join(home, 'work'), opts())).toBe(
      path.join(home, 'work')
    );
    expect(validateRootDirectory(path.join(home, 'work/new/dir'), opts())).toBe(
      path.join(home, 'work/new/dir')
    );
  });

  it('rejects folders outside the roots, including via .. and symlinks', () => {
    expect(() => validateRootDirectory(outside, opts())).toThrow(/outside/);
    expect(() =>
      validateRootDirectory(path.join(home, '..', 'outside'), opts())
    ).toThrow(/outside/);
    expect(() =>
      validateRootDirectory(path.join(home, 'link'), opts())
    ).toThrow(/outside/);
  });

  it('rejects the data folder, even inside a root', () => {
    expect(() => validateRootDirectory(data, opts())).toThrow(/data folder/);
    expect(() =>
      validateRootDirectory(path.join(data, 'config'), opts())
    ).toThrow(/data folder/);
  });

  it('rejects folders around the data folder', () => {
    expect(() => validateRootDirectory(home, opts())).toThrow(
      /may not contain the AI.Office data folder.*choose a folder/
    );
    expect(() =>
      validateRootDirectory(base, { roots: [base], denied: [data] })
    ).toThrow(/may not contain/);
  });

  // Root looks into any folder
  it.skipIf(process.getuid?.() === 0)(
    'rejects a folder it cannot look at, which a project from before may have',
    () => {
      const locked = path.join(home, 'locked');
      fs.mkdirSync(path.join(locked, 'project'), { recursive: true });
      fs.chmodSync(locked, 0o000);
      try {
        const folder = path.join(locked, 'project');
        expect(() => validateRootDirectory(folder, opts())).toThrow(/EACCES/);
        // Asked of an existing one, paths are all there is to go by
        expect(dataFolderClash(folder, [data])).toBeUndefined();
        expect(dataFolderClash(folder, [locked])).toBe('inside');
      } finally {
        fs.chmodSync(locked, 0o700);
      }
    }
  );

  it('rejects folders around a data folder that does not exist yet', () => {
    const denied = [path.join(home, 'work', 'later', '.ai-office')];
    expect(() =>
      validateRootDirectory(path.join(home, 'work'), { roots: [home], denied })
    ).toThrow(/may not contain/);
  });

  it('rejects folders around a linked data folder or around its link', () => {
    const target = path.join(outside, 'deep', 'office');
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(path.join(home, 'linked'));
    const link = path.join(home, 'linked', '.ai-office');
    fs.symlinkSync(target, link);
    const options = { roots: [base], denied: [link] };
    for (const folder of [
      path.join(outside, 'deep'),
      path.join(home, 'linked'),
    ]) {
      expect(() => validateRootDirectory(folder, options)).toThrow(
        /may not contain/
      );
    }
  });

  it('rejects folders around a data folder below a ..name', () => {
    const denied = [path.join(home, 'work', '..kept', '.ai-office')];
    expect(() =>
      validateRootDirectory(path.join(home, 'work'), { roots: [home], denied })
    ).toThrow(/may not contain/);
  });

  it('rejects non-strings and relative paths', () => {
    expect(() => validateRootDirectory(undefined, opts())).toThrow();
    expect(() => validateRootDirectory('rel', opts())).toThrow(/absolute/);
  });

  it('defaults to the home folder', () => {
    expect(() => validateRootDirectory('/etc', { denied: [] })).toThrow(
      /outside/
    );
    expect(
      validateRootDirectory(path.join(os.homedir(), 'x'), { denied: [] })
    ).toContain('x');
  });
});

describe('hostHeaderName', () => {
  it('maps bind addresses to Host names, wildcards to none', async () => {
    const { hostHeaderName } = await import('../../src/api/guards');
    expect(hostHeaderName('192.168.1.10')).toBe('192.168.1.10');
    expect(hostHeaderName('::1')).toBe('[::1]');
    expect(hostHeaderName('0.0.0.0')).toBeUndefined();
    expect(hostHeaderName('::')).toBeUndefined();
  });
});
