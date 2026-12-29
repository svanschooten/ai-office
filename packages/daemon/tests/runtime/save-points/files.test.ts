import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  MAX_PATCH_BYTES,
  SavedFolder,
} from '../../../src/runtime/save-points/files';

describe('the saved files of a project', () => {
  let base: string;
  let root: string;
  let folder: SavedFolder;

  const at = (name: string) => path.join(root, name);
  const write = (name: string, text: string | Buffer) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  };
  const read = (name: string) => fs.readFileSync(at(name), 'utf8');
  /** As the user's own git, with nothing of this machine's settings. */
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      env: {
        PATH: process.env['PATH'],
        HOME: base,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      encoding: 'utf8',
    });

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-save-'));
    root = path.join(base, 'project');
    fs.mkdirSync(root);
    folder = new SavedFolder(path.join(base, 'saved.git'), () => root);
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it('brings files back byte for byte, whatever .gitattributes says', async () => {
    const files: Record<string, Buffer> = {
      'crlf.txt': Buffer.from('a\r\nb\r\n'),
      'id.js': Buffer.from('x $Id$\n'),
      'wide.u16': Buffer.from('h\0i\0', 'latin1'),
      'raw.bin': Buffer.from([0, 255, 13, 10, 254]),
      'with space/é "q".txt': Buffer.from('name\n'),
    };
    write(
      '.gitattributes',
      '* text=auto eol=lf\n*.js filter=evil ident -diff\n*.u16 working-tree-encoding=UTF-16\n'
    );
    for (const [name, data] of Object.entries(files)) write(name, data);
    fs.symlinkSync('/etc/hostname', at('link'));
    const { tree: then } = await folder.save();

    for (const name of Object.keys(files)) write(name, 'other\n');
    fs.rmSync(at('link'));
    write('new/deep.txt', 'new\n');
    const { tree: now } = await folder.save();
    expect(await folder.changes(then, now, 'id.js')).toEqual([
      { path: 'id.js', change: 'changed', added: 1, removed: 1 },
    ]);
    await folder.restore(now, then);

    for (const [name, data] of Object.entries(files)) {
      expect(fs.readFileSync(at(name))).toEqual(data);
    }
    expect(fs.readlinkSync(at('link'))).toBe('/etc/hostname');
    expect(fs.existsSync(at('new'))).toBe(false);
    // The same files are the same save
    expect((await folder.save()).tree).toBe(then);
  });

  it('runs nothing the project or its git names, and leaves its git alone', async () => {
    const trap = path.join(base, 'trapped');
    git(root, 'init', '-q');
    git(root, 'config', 'core.fsmonitor', `touch ${trap}; false`);
    git(root, 'config', 'filter.evil.clean', `touch ${trap}; cat`);
    git(root, 'config', 'filter.evil.smudge', `touch ${trap}; cat`);
    git(root, 'config', 'diff.evil.command', `touch ${trap}`);
    write('.git/hooks/post-checkout', `#!/bin/sh\ntouch ${trap}\n`);
    write('.git/hooks/post-index-change', `#!/bin/sh\ntouch ${trap}\n`);
    fs.chmodSync(at('.git/hooks/post-checkout'), 0o755);
    fs.chmodSync(at('.git/hooks/post-index-change'), 0o755);
    write('.gitattributes', '* filter=evil diff=evil\n');
    write('a.txt', '1\n');
    const listing = () =>
      execFileSync('find', ['.git', '-type', 'f', '-printf', '%p %T@\n'], {
        cwd: root,
        encoding: 'utf8',
      });
    const before = listing();

    const { tree: then } = await folder.save();
    write('a.txt', '2\n');
    const { tree: now } = await folder.save();
    expect(await folder.patch(then, now)).toContain('+2');
    await folder.restore(now, then);

    expect(read('a.txt')).toBe('1\n');
    expect(fs.existsSync(trap)).toBe(false);
    expect(listing()).toBe(before);
    // It is a trap: git springs it in the project's own repository
    git(root, 'status');
    expect(fs.existsSync(trap)).toBe(true);
  });

  it('leaves out what it should, and says what', async () => {
    write('.gitignore', 'ignored.txt\n!.env\n!node_modules\n');
    write('ignored.txt', 'x');
    write('.env', 'KEY=1');
    write('sub/.env.local', 'KEY=1');
    write('node_modules/a/index.js', 'x');
    write('.ai-office/project.md', 'x');
    write('.ai-office/checks.yaml', 'x');
    write('.ai-office/notes/worker-1.md', 'x');
    write('.ai-office/wiki.md', 'x');
    write('big.bin', Buffer.alloc(2000));
    write('small.txt', 'x');
    fs.mkdirSync(at('inner'));
    git(at('inner'), 'init', '-q');
    write('inner/file', 'x');
    execFileSync('mkfifo', [at('pipe')]);
    folder = new SavedFolder(path.join(base, 'saved.git'), () => root, {
      fileBytes: 1000,
    });

    const saved = await folder.save();
    const empty = (await savedNothing()).tree;
    expect(
      (await folder.changes(empty, saved.tree)).map(c => c.path).sort()
    ).toEqual(['.ai-office/wiki.md', '.gitignore', 'small.txt']);
    expect(saved.files).toBe(3);
    expect(saved.leftOut.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: '.env', why: 'secret' },
      { path: 'big.bin', why: 'large' },
      { path: 'inner/', why: 'repository' },
      { path: 'sub/.env.local', why: 'secret' },
    ]);
  });

  /** An empty save, in the same repository. */
  async function savedNothing() {
    const empty = path.join(base, 'empty');
    fs.mkdirSync(empty);
    return new SavedFolder(path.join(base, 'saved.git'), () => empty).save();
  }

  it('keeps saving a file that a later .gitignore names', async () => {
    write('a.txt', '1\n');
    const { tree: then } = await folder.save();
    write('.gitignore', '*.txt\n');
    write('a.txt', '2\n');
    write('b.txt', 'hidden\n');
    const { tree: now } = await folder.save();
    expect((await folder.changes(then, now)).map(c => c.path)).toEqual([
      '.gitignore',
      'a.txt',
    ]);
  });

  it('follows a file that becomes a folder, and back', async () => {
    write('a', 'file\n');
    const { tree: then } = await folder.save();
    fs.rmSync(at('a'));
    write('a/b', 'inside\n');
    const { tree: now } = await folder.save();
    await folder.restore(now, then);
    expect(read('a')).toBe('file\n');
    await folder.restore(then, now);
    expect(read('a/b')).toBe('inside\n');
  });

  it('never writes through a link that leads outside', async () => {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(outside);
    write('d/f', 'saved\n');
    const { tree: then } = await folder.save();
    fs.rmSync(at('d'), { recursive: true });
    fs.symlinkSync(outside, at('d'));
    fs.writeFileSync(path.join(outside, 'f'), 'theirs\n');
    const { tree: now } = await folder.save();
    expect(await folder.blocked(now, then)).toEqual([]);
    await folder.restore(now, then);
    expect(fs.readFileSync(path.join(outside, 'f'), 'utf8')).toBe('theirs\n');
    expect(fs.lstatSync(at('d')).isDirectory()).toBe(true);
    expect(read('d/f')).toBe('saved\n');
  });

  it('names what is not saved and in the way', async () => {
    write('out/a.txt', 'saved\n');
    write('b', 'saved\n');
    write('c', 'saved\n');
    const { tree: then } = await folder.save();
    fs.rmSync(at('out'), { recursive: true });
    fs.rmSync(at('b'));
    fs.rmSync(at('c'));
    await folder.save();
    // An ignored file where a folder was, a folder and a file where files were
    write('.gitignore', 'out\nb/\nc\n');
    write('out', 'mine\n');
    write('b/inner.txt', 'mine\n');
    write('c', 'mine\n');
    const { tree: now } = await folder.save();
    expect(await folder.blocked(now, then)).toEqual([
      'b/inner.txt',
      'c',
      'out',
    ]);
  });

  it('touches nothing when a file changed since it was saved', async () => {
    write('a.txt', '1\n');
    write('b.txt', '1\n');
    const { tree: then } = await folder.save();
    write('a.txt', '2\n');
    write('b.txt', '2\n');
    const { tree: now } = await folder.save();
    write('b.txt', 'longer than before\n');
    await expect(folder.restore(now, then)).rejects.toThrow('b.txt');
    expect(read('a.txt')).toBe('2\n');
    expect(read('b.txt')).toBe('longer than before\n');
  });

  it('gives no text that is too long, but its numbers', async () => {
    write('a.txt', 'x\n');
    const { tree: then } = await folder.save();
    write('a.txt', 'line of text\n'.repeat(MAX_PATCH_BYTES / 10));
    const { tree: now } = await folder.save();
    expect(await folder.patch(then, now)).toBeUndefined();
    const [change] = await folder.changes(then, now);
    expect(change!.added).toBe(MAX_PATCH_BYTES / 10);
  });

  it('refuses a project that is too large', async () => {
    write('a.txt', 'x'.repeat(600));
    write('b.txt', 'x'.repeat(600));
    const limited = (limits: object) =>
      new SavedFolder(path.join(base, 'l.git'), () => root, limits).save();
    await expect(limited({ files: 1 })).rejects.toThrow('more than 1 files');
    await expect(limited({ totalBytes: 1000 })).rejects.toThrow('together');
  });
});
