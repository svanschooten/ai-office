import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { validateRootDirectory } from '../../src/daemon/guards';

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
    const { hostHeaderName } = await import('../../src/daemon/guards');
    expect(hostHeaderName('192.168.1.10')).toBe('192.168.1.10');
    expect(hostHeaderName('::1')).toBe('[::1]');
    expect(hostHeaderName('0.0.0.0')).toBeUndefined();
    expect(hostHeaderName('::')).toBeUndefined();
  });
});
