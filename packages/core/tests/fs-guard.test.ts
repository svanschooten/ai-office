import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import {
  FsGuardError,
  resolveInside,
  matchesForbidden,
  policyFromWorkspace,
  readFileGuarded,
  writeFileGuarded,
} from '../src/fs-guard';
import {
  createReadFileTool,
  createWriteFileTool,
  createListFilesTool,
  createProjectDocTool,
} from '@svanschooten/ai-office-daemon/tools/builtin/fileTools';

describe('fs-guard', () => {
  let base: string;
  let root: string;
  let sibling: string;
  let outside: string;

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fsguard-')));
    root = path.join(base, 'proj');
    sibling = path.join(base, 'proj-secret');
    outside = path.join(base, 'outside');
    for (const dir of [root, sibling, outside]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(sibling, 'key.txt'), 'SECRET');
    fs.writeFileSync(path.join(outside, 'data.txt'), 'OUTSIDE');
    fs.writeFileSync(path.join(root, 'ok.txt'), 'fine');
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  describe('resolveInside', () => {
    it('resolves a normal file', () => {
      expect(resolveInside(root, 'ok.txt', { mustExist: true })).toBe(
        path.join(root, 'ok.txt')
      );
    });

    it('allows the root itself', () => {
      expect(resolveInside(root, '.', { mustExist: true })).toBe(root);
    });

    it('denies a sibling folder sharing the root prefix', () => {
      expect(() => resolveInside(root, '../proj-secret/key.txt')).toThrow(
        'Access denied'
      );
    });

    it('denies parent traversal', () => {
      expect(() => resolveInside(root, '../outside/data.txt')).toThrow(
        'Access denied'
      );
      expect(() => resolveInside(root, 'a/../../outside/data.txt')).toThrow(
        'Access denied'
      );
    });

    it('denies absolute paths outside the root', () => {
      expect(() => resolveInside(root, path.join(outside, 'data.txt'))).toThrow(
        'Access denied'
      );
      expect(() => resolveInside(root, '/etc/passwd')).toThrow('Access denied');
    });

    it('treats Windows-style separators as separators', () => {
      expect(() => resolveInside(root, '..\\outside\\data.txt')).toThrow(
        'Access denied'
      );
      expect(() => resolveInside(root, 'sub\\..\\..\\outside')).toThrow(
        'Access denied'
      );
    });

    it('rejects null bytes', () => {
      expect(() => resolveInside(root, 'ok.txt\0.png')).toThrow(
        'Access denied'
      );
    });

    it('denies a symlinked file pointing outside', () => {
      fs.symlinkSync(
        path.join(outside, 'data.txt'),
        path.join(root, 'link.txt')
      );
      expect(() =>
        resolveInside(root, 'link.txt', { mustExist: true })
      ).toThrow('Access denied');
    });

    it('denies a symlinked directory pointing outside, including new files in it', () => {
      fs.symlinkSync(outside, path.join(root, 'linkdir'));
      expect(() => resolveInside(root, 'linkdir/data.txt')).toThrow(
        'Access denied'
      );
      expect(() => resolveInside(root, 'linkdir/new/file.txt')).toThrow(
        'Access denied'
      );
    });

    it('denies a dangling symlink', () => {
      fs.symlinkSync(
        path.join(outside, 'missing.txt'),
        path.join(root, 'dangling.txt')
      );
      expect(() => resolveInside(root, 'dangling.txt')).toThrow(
        'Access denied'
      );
    });

    it('allows a symlink that stays inside the root', () => {
      fs.symlinkSync(path.join(root, 'ok.txt'), path.join(root, 'alias.txt'));
      expect(resolveInside(root, 'alias.txt', { mustExist: true })).toBe(
        path.join(root, 'ok.txt')
      );
    });

    it('works when the root itself is reached through a symlink', () => {
      const alias = path.join(base, 'rootlink');
      fs.symlinkSync(root, alias);
      expect(resolveInside(alias, 'ok.txt', { mustExist: true })).toBe(
        path.join(root, 'ok.txt')
      );
      expect(() => resolveInside(alias, '../outside/data.txt')).toThrow(
        'Access denied'
      );
    });

    it('allows a new file in a new folder', () => {
      expect(resolveInside(root, 'new/deep/file.txt')).toBe(
        path.join(root, 'new', 'deep', 'file.txt')
      );
    });

    it('fails with a custom message when a required path is missing', () => {
      expect(() =>
        resolveInside(root, 'nope', {
          mustExist: true,
          notFoundMessage: 'File not found: nope',
        })
      ).toThrow('File not found: nope');
    });
  });

  // Only Linux says where an open file really is
  describe.skipIf(process.platform !== 'linux')(
    'a folder swapped for a link after the check',
    () => {
      /** Checks the path in a real folder, then puts a link in its place. */
      const checkThenSwap = (file: string) => {
        fs.mkdirSync(path.join(root, 'door'));
        const target = resolveInside(root, `door/${file}`);
        fs.renameSync(path.join(root, 'door'), path.join(root, 'aside'));
        fs.symlinkSync(outside, path.join(root, 'door'));
        return target;
      };

      it('reads no file outside', () => {
        const target = checkThenSwap('data.txt');
        // The link does lead there
        expect(fs.readFileSync(target, 'utf8')).toBe('OUTSIDE');
        expect(() => readFileGuarded(root, target, undefined)).toThrow(
          'resolves outside the sandbox'
        );
      });

      it('changes no file outside', () => {
        const target = checkThenSwap('data.txt');
        for (const append of [false, true]) {
          expect(() =>
            writeFileGuarded(root, target, 'changed', { append })
          ).toThrow('resolves outside the sandbox');
        }
        expect(fs.readFileSync(path.join(outside, 'data.txt'), 'utf8')).toBe(
          'OUTSIDE'
        );
      });

      it('leaves no new file outside', () => {
        const target = checkThenSwap('new.txt');
        expect(() => writeFileGuarded(root, target, 'new')).toThrow(
          'resolves outside the sandbox'
        );
        expect(fs.readdirSync(outside)).toEqual(['data.txt']);
      });
    }
  );

  describe('policy', () => {
    const policy = policyFromWorkspace({
      allowed_extensions: ['.md', 'txt'],
      forbidden_paths: ['secrets/', '*.pem'],
    });

    it('always forbids .git, .env files and office internals', () => {
      for (const p of [
        '.git/config',
        '.git',
        '.env',
        '.env.local',
        'sub/.env',
        '.ai-office/office.db',
        '.ai-office/project.db-wal',
        '.ai-office/lancedb/data.lance',
        '.ai-office/project.md',
        '.ai-office/project.json',
        '.ai-office/positions/coder.yaml',
        '.ai-office/playbooks/write-tests.md',
        '.ai-office/playbooks',
        // A subfolder may become a project of its own
        'sub/.ai-office/positions/coder.yaml',
        'a/b/.AI-Office/checks.yaml',
        'sub/.ai-office/project.json',
      ]) {
        expect(() => resolveInside(root, p, { policy })).toThrow(FsGuardError);
      }
    });

    it('does not forbid look-alikes', () => {
      expect(() =>
        resolveInside(root, 'environment.txt', { policy })
      ).not.toThrow();
      expect(() =>
        resolveInside(root, '.ai-office/wiki/notes.md', { policy })
      ).not.toThrow();
      expect(() =>
        resolveInside(root, 'sub/x.ai-office/positions/a.yaml', { policy })
      ).not.toThrow();
      expect(() =>
        resolveInside(root, 'src/.environment.md', { policy })
      ).not.toThrow();
      expect(() =>
        resolveInside(root, 'src/.github/x.md', { policy })
      ).not.toThrow();
    });

    it('enforces custom forbidden paths', () => {
      expect(() => resolveInside(root, 'secrets/a.md', { policy })).toThrow(
        'forbidden'
      );
      expect(() => resolveInside(root, 'a/b/cert.pem', { policy })).toThrow(
        'forbidden'
      );
    });

    it('enforces allowed extensions for files only', () => {
      expect(() =>
        resolveInside(root, 'a.sh', { policy, checkExtension: true })
      ).toThrow('extension');
      expect(() =>
        resolveInside(root, 'a.MD', { policy, checkExtension: true })
      ).not.toThrow();
      expect(() => resolveInside(root, 'a.sh', { policy })).not.toThrow();
    });

    it('allows files without an extension only when "" is listed', () => {
      expect(() =>
        resolveInside(root, 'Dockerfile', { policy, checkExtension: true })
      ).toThrow('extension');
      const withBare = policyFromWorkspace({ allowed_extensions: ['md', ''] });
      expect(() =>
        resolveInside(root, 'Dockerfile', {
          policy: withBare,
          checkExtension: true,
        })
      ).not.toThrow();
    });
  });

  describe('matchesForbidden', () => {
    it('matches segments, anchored paths and globs', () => {
      expect(matchesForbidden('a/.git/config', '.git/')).toBe(true);
      expect(matchesForbidden('.ai-office/x.db', '.ai-office/*.db')).toBe(true);
      expect(matchesForbidden('x/.ai-office/x.db', '.ai-office/*.db')).toBe(
        false
      );
      expect(matchesForbidden('a/b', 'a/**')).toBe(true);
    });
  });

  describe('file tools', () => {
    it('read_file: the audit reproduction (sibling read) is denied', async () => {
      const tool = createReadFileTool(root);
      await expect(
        tool.execute({ path: '../proj-secret/key.txt' })
      ).rejects.toThrow('Access denied');
    });

    it('read_file and write_file refuse to go through a symlink', async () => {
      fs.symlinkSync(
        path.join(outside, 'data.txt'),
        path.join(root, 'link.txt')
      );
      await expect(
        createReadFileTool(root).execute({ path: 'link.txt' })
      ).rejects.toThrow('Access denied');
      await expect(
        createWriteFileTool(root).execute({ path: 'link.txt', content: 'x' })
      ).rejects.toThrow('Access denied');
      expect(fs.readFileSync(path.join(outside, 'data.txt'), 'utf8')).toBe(
        'OUTSIDE'
      );
    });

    it("write_file leaves workers' notes to write_note, read_file reads them", async () => {
      const notes = path.join(root, '.ai-office/notes/w1.md');
      fs.mkdirSync(path.dirname(notes), { recursive: true });
      fs.writeFileSync(notes, 'kept');
      for (const mode of ['replace', 'append'] as const) {
        await expect(
          createWriteFileTool(root).execute({
            path: '.ai-office/notes/w1.md',
            content: 'x',
            mode,
          })
        ).rejects.toThrow('write_note');
      }
      await expect(
        createWriteFileTool(root).execute({
          path: '.ai-office/notes/new.md',
          content: 'x',
        })
      ).rejects.toThrow('Access denied');
      expect(
        await createReadFileTool(root).execute({
          path: '.ai-office/notes/w1.md',
        })
      ).toEqual({ content: 'kept' });
    });

    describe('git folders', () => {
      const git = (cwd: string, ...args: string[]) =>
        execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
      const at = (rel: string) => path.join(root, rel);
      const write = (file: string, mode?: 'append') =>
        createWriteFileTool(root).execute({ path: file, content: 'x', mode });
      const refused = async (...files: string[]) => {
        for (const file of files) {
          await expect(write(file), file).rejects.toThrow('git folder');
          await expect(write(file, 'append'), file).rejects.toThrow(
            'git folder'
          );
        }
      };
      const addWorktree = (bare: string, folder: string) => {
        const tree = git(bare, 'mktree').trim();
        const author = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
        const commit = git(bare, ...author, 'commit-tree', '-m', 'x', tree);
        git(bare, 'worktree', 'add', '-q', folder, commit.trim());
      };

      it('writes in none that .git links to, and reads it', async () => {
        git(root, 'init', '-q', '--bare', 'store/repo');
        fs.symlinkSync('store/repo', at('.git'));
        await refused(
          '.git/config',
          '.git/hooks/new',
          'store/repo/config',
          'store/repo/new/file'
        );
        await expect(
          createReadFileTool(root).execute({ path: 'store/repo/HEAD' })
        ).resolves.toBeDefined();
        await write('store/notes.txt');
        await write('src/a.txt');
      });

      it('writes in none that .git leads to and that git has yet to fill', async () => {
        fs.mkdirSync(at('sub/named'), { recursive: true });
        fs.symlinkSync('empty', at('.git'));
        fs.mkdirSync(at('empty'));
        fs.writeFileSync(at('sub/.git'), 'gitdir: named\n');
        await refused('empty/config', 'sub/named/config', 'sub/named/a/b');
        fs.writeFileSync(at('sub/named/commondir'), '../common\n');
        await refused('sub/common/config');
        await write('sub/other.txt');
      });

      it('does not change the file that a link named .git leads to', async () => {
        fs.writeFileSync(at('where'), `gitdir: ${outside}\n`);
        fs.symlinkSync('where', at('.git'));
        await refused('where');
      });

      it('writes in a worktree, not in the git folder beside it', async () => {
        git(root, 'init', '-q', '--bare', '.bare');
        addWorktree(at('.bare'), '../main');
        await refused('.bare/config', '.bare/worktrees/main/gitdir');
        await write('main/src/a.txt');
      });

      it('writes in a worktree in the git folder, not in the rest of it', async () => {
        git(root, 'init', '-q', '--bare', '.');
        await refused('config', 'hooks/new', 'src/a.txt');
        addWorktree(root, 'main');
        await refused('config', 'hooks/new', 'worktrees/main/commondir');
        await write('main/src/a.txt');
      });

      it('writes in a usual repository and its submodules', async () => {
        git(root, 'init', '-q');
        git(root, 'init', '-q', '--bare', '.git/modules/lib');
        fs.mkdirSync(at('lib'));
        fs.writeFileSync(at('lib/.git'), 'gitdir: ../.git/modules/lib\n');
        await write('src/a.txt');
        await write('lib/a.txt');
        await expect(write('.git/modules/lib/config')).rejects.toThrow(
          'Access denied'
        );
      });
    });

    it('write_file creates files in new folders', async () => {
      await createWriteFileTool(root).execute({
        path: 'a/b/c.txt',
        content: 'hi',
      });
      expect(fs.readFileSync(path.join(root, 'a/b/c.txt'), 'utf8')).toBe('hi');
    });

    it('write_file enforces per-file and total size limits', async () => {
      const small = { maxFileBytes: 10, maxTotalBytes: 20 };
      const tool = createWriteFileTool(root, small);
      await expect(
        tool.execute({ path: 'big.txt', content: 'x'.repeat(11) })
      ).rejects.toThrow('limit');
      // root already holds ok.txt (4 bytes) + sibling files are outside
      await tool.execute({ path: 'a.txt', content: 'x'.repeat(10) });
      await expect(
        tool.execute({ path: 'b.txt', content: 'x'.repeat(10) })
      ).rejects.toThrow('limit');
    });

    it('read_file enforces the size limit', async () => {
      fs.writeFileSync(path.join(root, 'big.txt'), 'x'.repeat(50));
      await expect(
        createReadFileTool(root, { maxFileBytes: 10 }).execute({
          path: 'big.txt',
        })
      ).rejects.toThrow('limit');
    });

    it('read_file and write_file honor the policy', async () => {
      fs.writeFileSync(path.join(root, '.env'), 'KEY=1');
      const policy = policyFromWorkspace(undefined);
      await expect(
        createReadFileTool(root, policy).execute({ path: '.env' })
      ).rejects.toThrow('forbidden');
      await expect(
        createWriteFileTool(root, policy).execute({
          path: '.git/hooks/pre-commit',
          content: 'x',
        })
      ).rejects.toThrow('forbidden');
    });

    it('list_files hides forbidden entries and rejects escapes', async () => {
      fs.writeFileSync(path.join(root, '.env'), 'KEY=1');
      const tool = createListFilesTool(root, policyFromWorkspace(undefined));
      const { files } = await tool.execute({ path: '.' });
      expect(files).toContain('ok.txt');
      expect(files).not.toContain('.env');
      await expect(tool.execute({ path: '../proj-secret' })).rejects.toThrow(
        'Access denied'
      );
    });

    it('applies the default forbidden paths without a policy', async () => {
      fs.writeFileSync(path.join(root, '.env'), 'KEY=1');
      await expect(
        createReadFileTool(root).execute({ path: '.env' })
      ).rejects.toThrow('forbidden');
      await expect(
        createWriteFileTool(root).execute({
          path: '.ai-office/project.md',
          content: 'x',
        })
      ).rejects.toThrow('forbidden');
    });

    it('accepts an absolute path through a symlinked root', async () => {
      const alias = path.join(base, 'alias');
      fs.symlinkSync(root, alias);
      const { content } = await createReadFileTool(alias).execute({
        path: path.join(alias, 'ok.txt'),
      });
      expect(content).toBe('fine');
    });

    it.skipIf(process.platform === 'win32')(
      'read_file rejects a FIFO without blocking',
      async () => {
        execFileSync('mkfifo', [path.join(root, 'pipe')]);
        await expect(
          createReadFileTool(root).execute({ path: 'pipe' })
        ).rejects.toThrow('Not a regular file');
        await expect(
          createWriteFileTool(root).execute({ path: 'pipe', content: 'x' })
        ).rejects.toThrow();
      }
    );

    it('read_file and write_file refuse hard-linked files', async () => {
      const target = path.join(outside, 'data.txt');
      fs.linkSync(target, path.join(root, 'hard.txt'));
      await expect(
        createReadFileTool(root).execute({ path: 'hard.txt' })
      ).rejects.toThrow('hard-linked');
      await expect(
        createWriteFileTool(root).execute({ path: 'hard.txt', content: 'x' })
      ).rejects.toThrow('hard-linked');
      expect(fs.readFileSync(target, 'utf8')).toBe('OUTSIDE');
    });

    it.each([
      ['.env', 'config/settings'],
      ['.ai-office/office.db', 'data/office'],
    ])('keeps away from what a link named %s leads to', async (link, real) => {
      const file = path.join(root, real);
      fs.mkdirSync(path.dirname(file));
      fs.mkdirSync(path.join(root, '.ai-office'));
      fs.writeFileSync(file, 'SECRET');
      fs.writeFileSync(path.join(path.dirname(file), 'other'), 'fine');
      fs.symlinkSync(file, path.join(root, link));
      for (const name of [link, real]) {
        await expect(
          createReadFileTool(root).execute({ path: name })
        ).rejects.toThrow('forbidden');
        await expect(
          createWriteFileTool(root).execute({ path: name, content: 'x' })
        ).rejects.toThrow('forbidden');
      }
      expect(fs.readFileSync(file, 'utf8')).toBe('SECRET');
      const other = path.join(path.dirname(real), 'other');
      await expect(
        createReadFileTool(root).execute({ path: other })
      ).resolves.toEqual({ content: '1| fine' });
    });

    it('names the file in an error, not how it was opened', async () => {
      fs.mkdirSync(path.join(root, 'dir'));
      await expect(
        createWriteFileTool(root).execute({ path: 'dir', content: 'x' })
      ).rejects.toThrow(`open '${path.join(fs.realpathSync(root), 'dir')}'`);
    });

    it('looks for such links once in ten seconds', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        fs.writeFileSync(path.join(root, 'a.txt'), 'a');
        const read = () => createReadFileTool(root).execute({ path: 'a.txt' });
        await read();
        fs.symlinkSync('a.txt', path.join(root, '.env'));
        await expect(read()).resolves.toMatchObject({ content: 'a' });
        vi.advanceTimersByTime(10_000);
        await expect(read()).rejects.toThrow('.env leads to it');
      } finally {
        vi.useRealTimers();
      }
    });

    it('the size limit ignores .git, node_modules and .ai-office', async () => {
      for (const dir of ['.git', 'node_modules/pkg', '.ai-office']) {
        fs.mkdirSync(path.join(root, dir), { recursive: true });
        fs.writeFileSync(path.join(root, dir, 'blob'), 'x'.repeat(100));
      }
      const tool = createWriteFileTool(root, { maxTotalBytes: 20 });
      await expect(
        tool.execute({ path: 'a.txt', content: 'x'.repeat(10) })
      ).resolves.toEqual({ success: true });
    });

    it('manage_project_doc refuses a project.md symlinked outside', async () => {
      fs.mkdirSync(path.join(root, '.ai-office'));
      fs.symlinkSync(
        path.join(outside, 'data.txt'),
        path.join(root, '.ai-office', 'project.md')
      );
      await expect(
        createProjectDocTool(root).execute({ action: 'read' })
      ).rejects.toThrow('Access denied');
    });
  });
});
