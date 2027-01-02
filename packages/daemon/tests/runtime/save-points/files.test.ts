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

  const held = async () => {
    const files = await folder.save();
    return folder.hold('S1', files);
  };
  const modeOf = (name: string) =>
    (fs.statSync(at(name)).mode & 0o777).toString(8);

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-save-'));
    root = path.join(base, 'project');
    fs.mkdirSync(root);
    folder = new SavedFolder(path.join(base, 'saved.git'), () => root);
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it('gives folders, content and a patch that git can apply', async () => {
    write('a.txt', 'one\n');
    write('src/deep/b.js', 'b\n');
    write('src/*.js', 'star\n');
    write('raw.bin', Buffer.from([0, 1, 2]));
    fs.symlinkSync('/etc/hostname', at('link'));
    const { tree: then } = await folder.save();
    const paths = async (where: string) =>
      (await folder.entries(then, where)).map(e => `${e.type} ${e.path}`);
    expect(await paths('')).toEqual([
      'file a.txt',
      'link link',
      'file raw.bin',
      'folder src',
    ]);
    expect(await paths('src/')).toEqual(['file src/*.js', 'folder src/deep']);
    // A name, never a pattern
    expect(await paths('src/*.js')).toEqual(['file src/*.js']);
    expect(await paths('*')).toEqual([]);
    const [raw] = await folder.entries(then, 'raw.bin');
    expect(raw).toMatchObject({ size: 3 });
    expect(await folder.content(raw!.id)).toEqual(Buffer.from([0, 1, 2]));

    write('raw.bin', Buffer.from([0, 9]));
    write('a.txt', Buffer.from('caf\xe9\n', 'latin1'));
    const { tree: now } = await folder.save();
    const patch = path.join(base, 'all.patch');
    fs.writeFileSync(patch, (await folder.wholePatch(then, now))!);
    const elsewhere = path.join(base, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(elsewhere, 'raw.bin'), Buffer.from([0, 1, 2]));
    git(elsewhere, 'init', '-q');
    git(elsewhere, 'apply', patch);
    for (const name of ['a.txt', 'raw.bin']) {
      expect(fs.readFileSync(path.join(elsewhere, name))).toEqual(
        fs.readFileSync(at(name))
      );
    }
  });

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
    const then = await held();

    for (const name of Object.keys(files)) write(name, 'other\n');
    fs.rmSync(at('link'));
    write('new/deep.txt', 'new\n');
    const { tree: now } = await folder.save();
    expect(await folder.changes(then.tree, now, 'id.js')).toEqual([
      { path: 'id.js', change: 'changed', added: 1, removed: 1 },
    ]);
    await folder.restore(now, then);

    for (const [name, data] of Object.entries(files)) {
      expect(fs.readFileSync(at(name))).toEqual(data);
    }
    expect(fs.readlinkSync(at('link'))).toBe('/etc/hostname');
    expect(fs.existsSync(at('new'))).toBe(false);
    // The same files are the same save
    expect((await folder.save()).tree).toBe(then.tree);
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
      fs
        .readdirSync(at('.git'), { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => path.join(entry.parentPath, entry.name))
        .map(file => `${file} ${fs.statSync(file).mtimeMs}`);
    const before = listing();

    const then = await held();
    write('a.txt', '2\n');
    const { tree: now } = await folder.save();
    expect(await folder.patch(then.tree, now)).toContain('+2');
    await folder.restore(now, then);

    expect(read('a.txt')).toBe('1\n');
    expect(fs.existsSync(trap)).toBe(false);
    expect(listing()).toEqual(before);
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
    write('.ai-office/project.md.58bb248f-bd40.tmp', 'x');
    write('.ai-office/checks.yaml.58bb248f-bd40.tmp', 'x');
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

  it('saves the files of a repository that came later, not its git', async () => {
    write('.gitignore', '*.log\n/app/build\n');
    const then = await held();
    fs.mkdirSync(at('app/inner'), { recursive: true });
    git(at('app'), 'init', '-q');
    git(at('app/inner'), 'init', '-q');
    write('app/main.js', 'work\n');
    git(at('app'), 'add', 'main.js');
    git(
      at('app'),
      ...['-c', 'user.name=a', '-c', 'user.email=a@localhost'],
      ...['commit', '-qm', 'made by a tool']
    );
    write('app/.gitignore', 'own\n');
    write('app/own', 'x');
    write('app/x.log', 'x');
    write('app/build/out.js', 'x');
    write('app/node_modules/a.js', 'x');
    write('app/.env', 'KEY=1');
    write('app/inner/deep.js', 'work\n');
    const now = await folder.save();
    expect(
      (await folder.changes(then.tree, now.tree)).map(c => c.path)
    ).toEqual(['app/.gitignore', 'app/inner/deep.js', 'app/main.js']);
    expect(now.leftOut).toEqual([{ path: 'app/.env', why: 'secret' }]);
    // A file made later is found as well
    write('app/more.js', 'work\n');
    const later = await folder.save();
    expect(
      (await folder.changes(now.tree, later.tree)).map(c => c.path)
    ).toEqual(['app/more.js']);

    await folder.restore(later.tree, then);
    expect(fs.existsSync(at('app/main.js'))).toBe(false);
    expect(fs.existsSync(at('app/.git/HEAD'))).toBe(true);
  });

  it('says what a changed .gitignore hides, and only that', async () => {
    write('.gitignore', '*.log\nbuild/*\n');
    write('saved.txt', 'x');
    write('old.log', 'x');
    write('build/o', 'x');
    write('tool/.gitignore', '*\n');
    write('tool/a', 'x');
    const first = await folder.save();
    const then = await folder.hold('S1', first);
    // Tools ignore a folder of their own from inside: it stays as it is
    expect(Object.keys(first.ownRules)).toEqual(['tool/.gitignore']);
    write('more.log', 'x');
    write('tool/b', 'x');
    expect(
      await folder.ignoreChanges(then, await folder.save())
    ).toBeUndefined();

    // Build was hidden, but for what is in a folder of it
    write('.gitignore', '*.log\nbuild/\ndist/\n*.tmp\nsaved.txt\n.env\n');
    write('dist/a.js', 'x');
    write('dist/deep/b.js', 'x');
    write('dist/node_modules/c.js', 'x');
    write('with space.tmp', 'x');
    write('.env', 'KEY=1');
    write('venv/.gitignore', '*\n');
    write('venv/lib/p.py', 'x');
    write('src/.gitignore', 'gen\n');
    write('src/gen/g.js', 'x');
    fs.mkdirSync(at('app'));
    git(at('app'), 'init', '-q');
    write('app/.gitignore', 'out/\n');
    write('app/out/x.js', 'x');
    write('app/x.tmp', 'x');
    const now = await folder.save();
    expect(await folder.ignoreChanges(then, now)).toEqual({
      changed: [
        '.gitignore',
        'app/.gitignore',
        'src/.gitignore',
        'venv/.gitignore',
      ],
      hidden: [
        { path: 'app/out/', files: 1 },
        { path: 'app/x.tmp', files: 1 },
        { path: 'dist/', files: 2 },
        { path: 'src/gen/', files: 1 },
        { path: 'venv/', files: 2 },
        { path: 'with space.tmp', files: 1 },
      ],
      count: 8,
    });
    const later = await folder.hold('S2', now);
    expect(await folder.changedRules(later, now)).toEqual([]);
    write('venv/.gitignore', '*\n# more\n');
    expect(await folder.changedRules(later, await folder.save())).toEqual([
      'venv/.gitignore',
    ]);
    expect(fs.existsSync(path.join(base, 'saved.git', 'ignore-rules'))).toBe(
      false
    );
  });

  it.each([
    ['200 KB', 200 * 1024, '*\n', 'evil/'],
    ['2 MB', 2 * 1024 * 1024, '*\n', 'evil/'],
    ['11 MB, not saved for its size', 11 * 1024 * 1024, 'e.js\n', 'evil/e.js'],
  ])(
    'names a .gitignore that hides files, however large: %s',
    async (_, bytes, rules, hidden) => {
      write('a', 'x');
      const then = await held();
      const large = `#${'x'.repeat(bytes)}\n${rules}`;
      write('evil/.gitignore', large);
      write('evil/e.js', 'x');
      const now = await folder.save();
      const found = await folder.ignoreChanges(then, now);
      expect(found?.changed).toEqual(['evil/.gitignore']);
      expect(found?.hidden.map(h => h.path)).toEqual([hidden]);

      const later = await folder.hold('S2', now);
      expect(await folder.changedRules(later, await folder.save())).toEqual([]);
      write('evil/.gitignore', `${large}# more\n`);
      expect(await folder.changedRules(later, await folder.save())).toEqual([
        'evil/.gitignore',
      ]);
    }
  );

  it('compares with a save point made before it kept rules', async () => {
    write('a', 'x');
    const files = await folder.save();
    const then = await folder.hold('S1', {
      ...files,
      ownRules: undefined as never,
    });
    write('.gitignore', 'b\n');
    write('b', 'x');
    write('c', 'x');
    const now = await folder.save();
    expect((await folder.ignoreChanges(then, now))?.count).toBe(1);
    expect(await folder.staying(now.tree, then)).toEqual([]);
  });

  it('leaves a folder that ignored itself, also when it no longer does', async () => {
    write('a', 'x');
    write('venv/.gitignore', '*\n');
    write('venv/p.py', 'x');
    const then = await held();
    fs.rmSync(at('venv/.gitignore'));
    write('new.txt', 'x');
    const { tree: now } = await folder.save();
    expect(await folder.staying(now, then)).toEqual(['venv/p.py']);
    await folder.restore(now, then);
    expect(fs.existsSync(at('venv/p.py'))).toBe(true);
    expect(fs.existsSync(at('new.txt'))).toBe(false);
  });

  it('writes no rules through a link of the project', async () => {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, at('.gitignore'));
    fs.symlinkSync(outside, at('sub'));
    const first = await folder.save();
    const then = await folder.hold('S1', first);
    fs.rmSync(at('.gitignore'));
    fs.rmSync(at('sub'));
    write('.gitignore', 'sub/x/\n');
    write('sub/x/y', 'x');
    const changes = await folder.ignoreChanges(then, await folder.save());
    expect(changes?.hidden).toEqual([{ path: 'sub/x/', files: 1 }]);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('brings back the permissions, and never opens a private file', async () => {
    write('secret/key.txt', 'private\n');
    write('shared.txt', 'open\n');
    write('run.sh', '#!/bin/sh\n');
    write('tool/x', 'x\n');
    fs.chmodSync(at('secret/key.txt'), 0o600);
    fs.chmodSync(at('shared.txt'), 0o664);
    fs.chmodSync(at('run.sh'), 0o755);
    fs.chmodSync(at('secret'), 0o700);
    fs.chmodSync(at('tool'), 0o775);
    const then = await held();
    fs.rmSync(at('secret'), { recursive: true });
    fs.rmSync(at('tool'), { recursive: true });
    fs.rmSync(at('run.sh'));
    write('shared.txt', 'other\n');
    const { tree: now } = await folder.save();
    await folder.restore(now, then);
    const modes = ['secret', 'secret/key.txt', 'tool', 'tool/x'];
    expect([...modes, 'shared.txt', 'run.sh'].map(modeOf)).toEqual([
      '700',
      '600',
      '775',
      '644',
      '664',
      '755',
    ]);

    // As a stop leaves them, before they had their permissions
    for (const file of ['shared.txt', 'run.sh']) {
      fs.chmodSync(at(file), file === 'run.sh' ? 0o700 : 0o600);
    }
    const { tree: same } = await folder.save();
    expect(same).toBe(then.tree);
    await folder.restore(same, then, true);
    expect(['shared.txt', 'run.sh'].map(modeOf)).toEqual(['664', '755']);
  });

  it('keeps saving a file that a later .gitignore names', async () => {
    write('a.txt', '1\n');
    const then = await held();
    write('.gitignore', '*.txt\n');
    write('a.txt', '2\n');
    write('b.txt', 'hidden\n');
    const { tree: now } = await folder.save();
    expect((await folder.changes(then.tree, now)).map(c => c.path)).toEqual([
      '.gitignore',
      'a.txt',
    ]);
  });

  it('follows a file that becomes a folder, and back', async () => {
    write('a', 'file\n');
    const then = await held();
    fs.rmSync(at('a'));
    write('a/b', 'inside\n');
    const inside = await folder.hold('S2', await folder.save());
    await folder.restore(inside.tree, then);
    expect(read('a')).toBe('file\n');
    // As the office does: it looks at the files again before each time
    const { tree: back } = await folder.save();
    await folder.restore(back, inside);
    expect(read('a/b')).toBe('inside\n');
  });

  it('never writes through a link that leads outside', async () => {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(outside);
    write('d/f', 'saved\n');
    const then = await held();
    fs.rmSync(at('d'), { recursive: true });
    fs.symlinkSync(outside, at('d'));
    fs.writeFileSync(path.join(outside, 'f'), 'theirs\n');
    const { tree: now } = await folder.save();
    expect(await folder.blocked(now, then.tree)).toEqual([]);
    await folder.restore(now, then);
    expect(fs.readFileSync(path.join(outside, 'f'), 'utf8')).toBe('theirs\n');
    expect(fs.lstatSync(at('d')).isDirectory()).toBe(true);
    expect(read('d/f')).toBe('saved\n');
  });

  it('names what is not saved and in the way', async () => {
    write('out/a.txt', 'saved\n');
    write('b', 'saved\n');
    write('c', 'saved\n');
    const then = await held();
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
    expect(await folder.blocked(now, then.tree)).toEqual([
      'b/inner.txt',
      'c',
      'out',
    ]);
  });

  it('leaves what a save point left out where it is', async () => {
    write('.gitignore', 'data/\n');
    write('src/.gitignore', 'local.*\n');
    write('src/a.js', '1\n');
    write('src/local.json', 'mine\n');
    write('data/mine.csv', 'years of work\n');
    write('photos.zip', Buffer.alloc(11 * 1024 * 1024));
    write('lib/l.js', 'theirs\n');
    git(at('lib'), 'init', '-q');
    const then = await held();

    write('.gitignore', '');
    fs.rmSync(at('src/.gitignore'));
    write('src/a.js', '2\n');
    write('src/new.js', 'made since\n');
    fs.truncateSync(at('photos.zip'), 1000);
    fs.rmSync(at('lib/.git'), { recursive: true });
    const now = await folder.hold('S2', await folder.save());
    const stay = ['data/mine.csv', 'lib/l.js', 'photos.zip', 'src/local.json'];
    expect((await folder.staying(now.tree, then)).sort()).toEqual(stay);

    await folder.restore(now.tree, then);
    expect(read('src/a.js')).toBe('1\n');
    expect(read('.gitignore')).toBe('data/\n');
    expect(fs.existsSync(at('src/new.js'))).toBe(false);
    expect(stay.filter(file => fs.existsSync(at(file)))).toEqual(stay);
    expect(read('data/mine.csv')).toBe('years of work\n');

    // And undone
    const { tree } = await folder.save();
    expect(await folder.blocked(tree, now.tree)).toEqual([]);
    await folder.restore(tree, now);
    expect((await folder.save()).tree).toBe(now.tree);
  });

  it('takes away what can not have been there', async () => {
    write('.gitignore', 'a/\n');
    write('a', 'a file\n');
    const then = await held();
    fs.rmSync(at('a'));
    write('.gitignore', '');
    write('a/b', 'inside\n');
    const { tree: now } = await folder.save();
    expect(await folder.staying(now, then)).toEqual([]);
    await folder.restore(now, then);
    expect(read('a')).toBe('a file\n');
  });

  // Nothing is closed to root
  it.skipIf(process.getuid?.() === 0)(
    'names a folder it can not write in, before it changes anything',
    async () => {
      write('closed/f', '1\n');
      const then = await held();
      write('closed/f', '2\n');
      write('closed/deep/g', 'new\n');
      fs.chmodSync(at('closed'), 0o555);
      try {
        const { tree: now } = await folder.save();
        await expect(folder.requireWritable(now, then)).rejects.toThrow(
          "can't write in: closed."
        );
        // Not for what stays the same there
        write('other', 'x\n');
        const { tree: more } = await folder.save();
        const same = await folder.hold('S2', await folder.save());
        await folder.requireWritable(more, same);
      } finally {
        fs.chmodSync(at('closed'), 0o755);
      }
    }
  );

  it('goes on after a stop that left locks and half a repository', async () => {
    write('a.txt', 'a');
    const { tree } = await held();
    const saved = path.join(base, 'saved.git');
    for (const name of [
      'index',
      'HEAD',
      'config',
      'packed-refs',
      'refs/save-points/S2',
    ]) {
      fs.writeFileSync(path.join(saved, `${name}.lock`), '');
    }
    const next = new SavedFolder(saved, () => root);
    const files = await next.save();
    expect(files.tree).toBe(tree);
    await next.hold('S2', files);
    await next.release('S2');

    // Stopped while it was made: git makes HEAD before the rest
    const half = path.join(base, 'half.git');
    fs.mkdirSync(half);
    fs.writeFileSync(path.join(half, 'HEAD'), 'ref: refs/heads/main\n');
    expect((await new SavedFolder(half, () => root).save()).tree).toBe(tree);
  });

  it('has the files on the disk before it says they are saved', async () => {
    write('a.txt', 'a');
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    const trace = path.join(base, 'trace');
    const bin = path.join(base, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh\nGIT_TRACE2_PERF='${trace}' exec '${real}' "$@"\n`,
      { mode: 0o755 }
    );
    const before = process.env['PATH'];
    process.env['PATH'] = `${bin}:${before}`;
    try {
      await held();
    } finally {
      process.env['PATH'] = before;
    }
    // The files, the folder, what is beside them, and two names
    expect(
      fs.readFileSync(trace, 'utf8').match(/name:hardware-flush/g)?.length
    ).toBeGreaterThanOrEqual(5);
  });

  it('packs nothing more once it is told to stop', async () => {
    write('a', '1\n');
    await held();
    const packing = folder.tidy();
    folder.stopTidying();
    await expect(packing).rejects.toThrow();
    await expect(folder.tidy()).resolves.toBeUndefined();
    expect((await folder.save()).files).toBe(1);
  });

  it('touches nothing when a file changed since it was saved', async () => {
    write('a.txt', '1\n');
    write('b.txt', '1\n');
    const then = await held();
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
    const then = await held();
    write('a.txt', 'line of text\n'.repeat(MAX_PATCH_BYTES / 10));
    const { tree: now } = await folder.save();
    expect(await folder.patch(then.tree, now)).toBeUndefined();
    const [change] = await folder.changes(then.tree, now);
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
