import {
  describe,
  it,
  expect,
  afterAll,
  afterEach,
  beforeEach,
  vi,
} from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { findProtectedPaths } from '../../../src/runtime/execution/protected-paths';
import { assertNotHiddenByLink } from '@svanschooten/ai-office-core/fs-guard';
import { UnprotectablePathError } from '../../../src/runtime/execution/types';
import { tempDir } from './helpers';

/** Permissions that keep nothing out, so nothing to test. */
const noPermissions = process.platform === 'win32' || process.getuid?.() === 0;

describe('findProtectedPaths', () => {
  const workspace = tempDir('protected');
  const touch = (rel: string) => {
    const file = path.join(workspace, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x');
  };
  touch('.git/hooks/pre-commit');
  touch('.env');
  touch('.env.local');
  touch('packages/api/.env');
  touch('.ai-office/worker-1.db');
  touch('.ai-office/worker-1.db-wal');
  touch('.ai-office/project.md');
  touch('.ai-office/project.json');
  touch('.ai-office/wiki/page.md');
  touch('node_modules/pkg/.env');
  touch('secrets/key.pem');
  touch('src/index.ts');
  fs.symlinkSync(path.join(workspace, 'src'), path.join(workspace, 'link'));

  afterAll(() => fs.rmSync(workspace, { recursive: true, force: true }));

  const byPath = async (patterns?: string[]) =>
    Object.fromEntries(
      (await findProtectedPaths(workspace, patterns)).map(p => [
        p.rel,
        `${p.mode}${p.isDirectory ? '/' : ''}`,
      ])
    );

  it('keeps git and the office folder read-only and hides secrets and databases', async () => {
    expect(await byPath()).toEqual({
      '.git': 'readonly/',
      '.env': 'hidden',
      '.env.local': 'hidden',
      packages: 'locked/',
      'packages/api': 'locked/',
      'packages/api/.env': 'hidden',
      '.ai-office/worker-1.db': 'hidden',
      '.ai-office/worker-1.db-wal': 'hidden',
      // What the office trusts, and what code could add to it
      '.ai-office': 'readonly/',
    });
  });

  it('makes the office folder before a run where it is missing', async () => {
    const project = tempDir('protected-missing');
    const office = path.join(project, '.ai-office');
    try {
      // Before the first run, and after it was removed, e.g. by `git clean`
      for (let run = 0; run < 2; run++) {
        fs.rmSync(office, { recursive: true, force: true });

        const found = await findProtectedPaths(project);

        expect(found.map(p => `${p.rel} ${p.mode}`)).toEqual([
          '.ai-office readonly',
        ]);
        // Nothing has to be there first: the folder covers it
        expect(fs.readdirSync(office)).toEqual([]);
      }
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it.each([
    ['a file', (office: string) => fs.writeFileSync(office, 'x')],
    ['a link to a folder', (office: string) => fs.symlinkSync('docs', office)],
    ['a link to nothing', (office: string) => fs.symlinkSync('gone', office)],
  ])('refuses an office folder that is %s', async (_, make) => {
    const project = tempDir('protected-not-a-folder');
    try {
      fs.mkdirSync(path.join(project, 'docs'));
      make(path.join(project, '.ai-office'));

      const found = findProtectedPaths(project);

      await expect(found).rejects.toThrow(UnprotectablePathError);
      await expect(found).rejects.toThrow(
        /\.ai-office is a link or a file.*until it is a real folder\. Rename or remove it\./
      );
      // Nothing is made where the link points
      expect(fs.readdirSync(path.join(project, 'docs'))).toEqual([]);
      expect(fs.existsSync(path.join(project, 'gone'))).toBe(false);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('hides files in the office folder over the read-only folder', async () => {
    const project = tempDir('protected-office');
    try {
      for (const rel of [
        '.ai-office/w.db',
        '.ai-office/lancedb/table',
        '.ai-office/notes/key.pem',
        '.ai-office/positions/own.yaml',
        '.ai-office/wiki/private/page.md',
      ]) {
        const file = path.join(project, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'x');
      }

      const found = await findProtectedPaths(project, [
        '*.pem',
        '.ai-office/wiki/private/',
      ]);

      expect(found[0]?.rel).toBe('.ai-office');
      expect(found.map(p => `${p.rel} ${p.mode}`).sort()).toEqual([
        '.ai-office readonly',
        '.ai-office/lancedb hidden',
        '.ai-office/notes/key.pem hidden',
        '.ai-office/w.db hidden',
        '.ai-office/wiki/private hidden',
      ]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('protects the office folder of a subfolder as a whole', async () => {
    const project = tempDir('protected-nested');
    try {
      for (const rel of ['positions/a.yaml', 'w.db', 'project.json']) {
        const file = path.join(project, 'a/sub/.ai-office', rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'x');
      }

      const found = await findProtectedPaths(project);

      expect(
        found
          .map(p => `${p.rel} ${p.mode}`)
          .filter(p => !p.startsWith('.ai-office'))
      ).toEqual([
        'a locked',
        'a/sub locked',
        'a/sub/.ai-office readonly',
        'a/sub/.ai-office/w.db hidden',
      ]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it.skipIf(noPermissions)(
    'says why the office folder could not be made, and where',
    async () => {
      const project = tempDir('protected-unwritable');
      try {
        fs.chmodSync(project, 0o500);

        const found = findProtectedPaths(project);

        await expect(found).rejects.toThrow(UnprotectablePathError);
        await expect(found).rejects.toThrow(
          `.ai-office, which protects what the office trusts, can't be made in ${project} (EACCES`
        );
      } finally {
        fs.chmodSync(project, 0o700);
        fs.rmSync(project, { recursive: true, force: true });
      }
    }
  );

  it.skipIf(noPermissions)(
    'runs nothing when the project folder cannot be read',
    async () => {
      const project = tempDir('protected-unreadable');
      try {
        fs.writeFileSync(path.join(project, '.env'), 'x');
        // As code can: the files in it can still be opened by name
        fs.chmodSync(project, 0o311);

        const found = findProtectedPaths(project);

        await expect(found).rejects.toThrow(UnprotectablePathError);
        await expect(found).rejects.toThrow(
          /project folder can't be read.*chmod u\+rwx/
        );
      } finally {
        fs.chmodSync(project, 0o700);
        fs.rmSync(project, { recursive: true, force: true });
      }
    }
  );

  it.skipIf(noPermissions).each(['packages', '.ai-office'])(
    'hides the folder %s when it cannot be read',
    async folder => {
      const project = tempDir('protected-unreadable-folder');
      const unreadable = path.join(project, folder);
      try {
        fs.mkdirSync(path.join(unreadable, 'api'), { recursive: true });
        fs.writeFileSync(path.join(unreadable, 'api/.env'), 'x');
        fs.chmodSync(unreadable, 0o311);

        const found = await findProtectedPaths(project);

        // Once: two mounts can't go on the same place
        expect(found.filter(p => p.rel.startsWith(folder))).toEqual([
          { rel: folder, isDirectory: true, mode: 'hidden' },
        ]);
      } finally {
        fs.chmodSync(unreadable, 0o700);
        fs.rmSync(project, { recursive: true, force: true });
      }
    }
  );

  it('knows the office folder by its name without case', async () => {
    const project = tempDir('protected-case');
    try {
      fs.mkdirSync(path.join(project, '.AI-Office'));
      fs.writeFileSync(path.join(project, '.AI-Office/project.md'), 'x');
      fs.writeFileSync(path.join(project, '.AI-Office/w.db'), 'x');

      const found = await findProtectedPaths(project);

      expect(found.filter(p => p.rel.startsWith('.AI-Office'))).toEqual([
        { rel: '.AI-Office', isDirectory: true, mode: 'readonly' },
        { rel: '.AI-Office/w.db', isDirectory: false, mode: 'hidden' },
      ]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  describe('links and git files', () => {
    let project: string;
    let outside: string;
    beforeEach(() => {
      project = tempDir('protected-links');
      outside = tempDir('protected-links-outside');
    });
    afterEach(() => {
      fs.rmSync(project, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    });
    const at = (rel: string) => path.join(project, rel);
    const write = (rel: string, text = 'x') => {
      fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
      fs.writeFileSync(at(rel), text);
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
    const list = async () =>
      (await findProtectedPaths(project))
        .map(p => `${p.rel} ${p.mode}`)
        .filter(p => p !== '.ai-office readonly')
        .sort();

    it.each([
      ['.git', 'real'],
      ['.GIT', 'real'],
      ['.git', 'gone'],
      ['sub/.git', '../real'],
      ['sub/.ai-office', '../real'],
    ])('refuses a link named %s to %s', async (rel, target) => {
      write('real/file');
      fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
      fs.symlinkSync(target, at(rel));

      const found = findProtectedPaths(project);

      await expect(found).rejects.toThrow(UnprotectablePathError);
      await expect(found).rejects.toThrow(`${rel} is a link`);
    });

    it('refuses a link named .git out of the project, and says what to do', async () => {
      git(outside, 'init', '-q');
      const link = path.join(outside, '.git');
      fs.symlinkSync(link, at('.git'));
      await expect(findProtectedPaths(project)).rejects.toThrow(
        /file named \.git in its place, with the line `gitdir: `/
      );

      // That works, for git too
      fs.rmSync(at('.git'));
      write('.git', `gitdir: ${link}\n`);
      expect(git(project, 'rev-parse', '--absolute-git-dir').trim()).toBe(link);
      expect(await list()).toEqual(['.git readonly']);
    });

    it('goes on with other links', async () => {
      write('packages/app/index.ts');
      write('.git/HEAD');
      fs.symlinkSync('packages/app', at('app'));
      fs.symlinkSync(outside, at('data'));
      fs.symlinkSync('gone', at('nothing'));
      fs.symlinkSync('.git/HEAD', at('head'));
      expect(await list()).toEqual(['.git readonly']);
    });

    it('hides what a link with a hidden name leads to', async () => {
      write('config/dev/settings');
      write('config/dev/keys/a');
      write('config/dev/keys/sub/.env');
      write('.git/keys');
      write('certs/readme');
      fs.symlinkSync('config/next', at('.env'));
      fs.symlinkSync('dev/settings', at('config/next'));
      fs.symlinkSync('../config/dev/keys', at('certs/secret.pem'));
      fs.symlinkSync('.git/keys', at('.Env.local'));

      const found = await findProtectedPaths(project, ['*.pem']);

      expect(found).toEqual(
        expect.arrayContaining([
          { rel: 'config', isDirectory: true, mode: 'locked' },
          { rel: 'config/dev', isDirectory: true, mode: 'locked' },
          { rel: 'config/dev/settings', isDirectory: false, mode: 'hidden' },
          { rel: 'config/dev/keys', isDirectory: true, mode: 'hidden' },
          { rel: '.git', isDirectory: true, mode: 'readonly' },
          { rel: '.git/keys', isDirectory: false, mode: 'hidden' },
        ])
      );
      // Nothing for the links themselves, or in the folder that is hidden
      expect(found).toHaveLength(7);
      const place = (rel: string) => found.findIndex(p => p.rel === rel);
      expect(place('.git')).toBeLessThan(place('.git/keys'));
      expect(place('config/dev')).toBeLessThan(place('config/dev/settings'));
    });

    it('keeps hiding what a link led to until the user says otherwise', async () => {
      const file = '.ai-office/hidden.json';
      write('config/a');
      write('config/key');
      fs.symlinkSync('config/a', at('.env'));
      fs.symlinkSync('config/key', at('my.pem'));
      // Hidden by its own name
      write('.env.example');
      fs.symlinkSync('.env.example', at('.env.local'));
      await findProtectedPaths(project, ['*.pem']);
      expect(JSON.parse(fs.readFileSync(at(file), 'utf8'))).toEqual(
        expect.arrayContaining([
          { link: '.env', pattern: '.env', target: 'config/a' },
          { link: 'my.pem', pattern: '*.pem', target: 'config/key' },
        ])
      );
      for (const link of ['.env', 'my.pem', '.env.local']) fs.rmSync(at(link));

      const hidden = async () =>
        (await list()).filter(p => p.startsWith('config/'));
      // The other is what one position doesn't see
      expect(await hidden()).toEqual(['config/a hidden']);
      const read = (rel: string) => assertNotHiddenByLink(project, at(rel), {});
      await expect(read('config/a')).rejects.toThrow('.env');
      await expect(read('config/key')).resolves.toBeUndefined();

      fs.writeFileSync(at(file), '[');
      await expect(list()).rejects.toThrow(UnprotectablePathError);
      fs.writeFileSync(at(file), '[]');
      expect(await hidden()).toEqual([]);
    });

    it('says how to show again what a link made by code hides', async () => {
      write('src/a.ts');
      fs.symlinkSync('src', at('.env'));
      await findProtectedPaths(project);
      fs.rmSync(at('.env'));
      await expect(
        assertNotHiddenByLink(project, at('src/a.ts'), {})
      ).rejects.toThrow('its entry in .ai-office/hidden.json');
    });

    it('is not blocked for good by code that makes many links', async () => {
      const links = Array.from({ length: 201 }, (_, i) => `.env.${i}`);
      for (const link of links) {
        write(`made/${link.slice(5)}`);
        fs.symlinkSync(`made/${link.slice(5)}`, at(link));
      }
      await expect(list()).rejects.toThrow(
        /more than 200 places.*hidden\.json/
      );
      for (const link of links) fs.rmSync(at(link));
      expect((await list()).filter(p => p.startsWith('made'))).toEqual([]);
    });

    it("keeps its list where a worker's file can't be in the way", async () => {
      write('.ai-office/hidden.json.new/x');
      write('config/a');
      fs.symlinkSync('config/a', at('.env'));
      await findProtectedPaths(project);
      expect(fs.readdirSync(at('.ai-office')).sort()).toEqual([
        'hidden.json',
        'hidden.json.new',
      ]);
    });

    it('leaves a link with a hidden name that leads to nothing it can hide', async () => {
      fs.writeFileSync(path.join(outside, 'env'), 'x');
      fs.symlinkSync(path.join(outside, 'env'), at('.env'));
      fs.symlinkSync('gone', at('.env.gone'));
      fs.symlinkSync('.env.loop', at('.env.loop'));
      fs.symlinkSync('.', at('.env.all'));
      expect(await list()).toEqual([]);
    });

    it('takes links in the office folder, and hides a database elsewhere', async () => {
      write('docs/page.md');
      fs.mkdirSync(at('.ai-office'));
      fs.symlinkSync('../docs', at('.ai-office/wiki'));
      fs.symlinkSync('../docs', at('.ai-office/playbooks'));
      fs.symlinkSync(outside, at('.ai-office/lancedb'));
      expect(await list()).toEqual([]);

      write('data/w.db');
      fs.symlinkSync('../data/w.db', at('.ai-office/w.db'));
      // Its folder too: code could make the files that SQLite reads beside it
      expect(await list()).toEqual(['data readonly', 'data/w.db hidden']);
    });

    it('protects the git folder in the project that a .git file names', async () => {
      git(project, 'init', '-q', '--bare', 'store/.bare');
      write('store/.env');
      write('store/.bare/sub/.env');
      write('.git', 'gitdir: ./store/.bare\n');
      expect(await list()).toEqual([
        '.git readonly',
        'store locked',
        // No writable mount in it, and what is hidden stays that
        'store/.bare readonly',
        'store/.bare/sub/.env hidden',
        'store/.env hidden',
      ]);
    });

    it('protects the shared git folder of a worktree in the project', async () => {
      git(project, 'init', '-q', '--bare', '.bare');
      const tree = git(at('.bare'), 'mktree').trim();
      const commit = git(
        at('.bare'),
        ...['-c', 'user.name=t', '-c', 'user.email=t@example.com'],
        ...['commit-tree', '-m', 'first', tree]
      ).trim();
      git(at('.bare'), 'worktree', 'add', '-q', '../main', commit);
      expect(await list()).toEqual([
        '.bare readonly',
        'main locked',
        'main/.git readonly',
      ]);
    });

    it('leaves a submodule and a worktree of a repository elsewhere as they are', async () => {
      write('.git/modules/lib/HEAD');
      write('lib/.git', 'gitdir: ../.git/modules/lib\n');
      write('copy/.git', `gitdir: ${outside}/worktrees/copy\n`);
      // Made, so that code can't make it
      write('stale/.git', 'gitdir: ../gone\n');
      write('file/.git', 'gitdir: ../stale/.git/gone\n');
      expect(await list()).toEqual([
        '.git readonly',
        'copy locked',
        'copy/.git readonly',
        'file locked',
        'file/.git readonly',
        'gone readonly',
        'lib locked',
        'lib/.git readonly',
        'stale locked',
        'stale/.git readonly',
      ]);
    });

    it('refuses a .git file that leads through a link in the project', async () => {
      write('real/HEAD');
      fs.symlinkSync('real', at('through'));
      write('.git', 'gitdir: through\n');
      await expect(findProtectedPaths(project)).rejects.toThrow(
        /\.git leads through through, which is a link/
      );
    });

    it('protects what the settings of git and a link in .git lead to', async () => {
      git(project, 'init', '-q');
      git(project, 'config', 'core.hooksPath', '.husky/_');
      git(project, 'config', 'include.path', '../more');
      await expect(findProtectedPaths(project)).rejects.toThrow(
        /\.git\/config leads to more, which isn't there/
      );
      write('more', '[core]\nhooksPath = tools/hooks\n');
      write('lint.sh');
      fs.symlinkSync('../../lint.sh', at('.git/hooks/pre-commit'));
      expect(await list()).toEqual([
        '.git readonly',
        '.husky readonly',
        'lint.sh readonly',
        'more readonly',
        'tools locked',
        'tools/hooks readonly',
      ]);
    });

    it('refuses what it cannot protect, and says why', async () => {
      const refused = (why: RegExp) =>
        expect(findProtectedPaths(project)).rejects.toThrow(why);
      git(project, 'init', '-q');
      git(project, 'config', 'core.hooksPath', '.');
      await refused(/leads to the project folder itself/);
      git(project, 'config', 'core.hooksPath', 'now/hooks');
      fs.symlinkSync('v1', at('now'));
      await refused(/leads through now, which is a link/);
      fs.rmSync(at('.git'), { recursive: true });
      git(project, 'init', '-q', '--bare', '.');
      await refused(/has the files of a git repository in it/);
    });

    it('refuses a project that is a part of a git folder, not one beside its parts', async () => {
      git(outside, 'init', '-q', '--bare');
      await expect(
        findProtectedPaths(path.join(outside, 'hooks'))
      ).rejects.toThrow(/is a part of the git folder/);
      const main = path.join(outside, 'main');
      fs.mkdirSync(main);
      expect(await findProtectedPaths(main)).toHaveLength(1);
    });

    it('refuses a git folder with the work in it', async () => {
      write('worktrees/main/commondir', '../..\n');
      write('main/.git', `gitdir: ${at('worktrees/main')}\n`);
      const found = findProtectedPaths(project);
      await expect(found).rejects.toThrow(UnprotectablePathError);
      await expect(found).rejects.toThrow(
        /main\/\.git uses is the project folder.*git worktree repair/
      );
    });
  });

  it("hides the position's own forbidden paths", async () => {
    expect(await byPath(['secrets/'])).toMatchObject({ secrets: 'hidden/' });
  });

  it('refuses names that would break the mount syntax', async () => {
    const odd = tempDir('protected-odd');
    try {
      fs.writeFileSync(path.join(odd, '.env.a,b'), 'x');
      await expect(findProtectedPaths(odd)).rejects.toThrow(
        /unsupported characters.*Rename or remove it\./
      );
    } finally {
      fs.rmSync(odd, { recursive: true, force: true });
    }
  });

  it('lists what a folder holds in the order of its entries, after the folder', async () => {
    const ordered = tempDir('protected-order');
    try {
      // The first is found last by anything that takes reads as they finish
      for (const rel of ['a/b/c/d/.env', 'm/.env', 'z.pem', '.env']) {
        const file = path.join(ordered, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'x');
      }
      fs.mkdirSync(path.join(ordered, '.ai-office'));
      fs.writeFileSync(path.join(ordered, '.ai-office/w.db'), '');

      const found = await findProtectedPaths(ordered, ['*.pem']);

      expect(found.map(p => p.rel)).toEqual([
        '.ai-office',
        '.ai-office/w.db',
        '.env',
        'a',
        'a/b',
        'a/b/c',
        'a/b/c/d',
        'a/b/c/d/.env',
        'm',
        'm/.env',
        'z.pem',
      ]);
    } finally {
      fs.rmSync(ordered, { recursive: true, force: true });
    }
  });

  it('locks every folder above a protected path, once, before what is in it', async () => {
    const project = tempDir('protected-locked');
    try {
      for (const rel of [
        'packages/api/.env',
        'packages/api/key.pem',
        'packages/web/index.ts',
        'config/secrets/db',
        'sub/.git/HEAD',
        '.ai-office/wiki/private/page.md',
      ]) {
        const file = path.join(project, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'x');
      }

      const found = await findProtectedPaths(project, [
        '*.pem',
        'config/secrets/',
        '.ai-office/wiki/private/',
      ]);

      // Nothing in the office folder: a mount onto itself would be writable
      expect(found.map(p => `${p.rel} ${p.mode}`)).toEqual([
        '.ai-office readonly',
        '.ai-office/wiki/private hidden',
        'config locked',
        'config/secrets hidden',
        'packages locked',
        'packages/api locked',
        'packages/api/.env hidden',
        'packages/api/key.pem hidden',
        'sub locked',
        'sub/.git readonly',
      ]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('refuses a folder name that breaks the mount syntax only above a protected path', async () => {
    const project = tempDir('protected-odd-folder');
    try {
      fs.mkdirSync(path.join(project, 'a,b'));
      fs.writeFileSync(path.join(project, 'a,b/notes.txt'), 'x');
      await expect(findProtectedPaths(project)).resolves.toHaveLength(1);

      fs.writeFileSync(path.join(project, 'a,b/.env'), 'x');
      const found = findProtectedPaths(project);
      await expect(found).rejects.toThrow(UnprotectablePathError);
      await expect(found).rejects.toThrow(
        /unsupported characters: a,b\. Rename or remove it\./
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it.each([
    ['files', '', 1999],
    // 700 paths of 750 bytes are over the limit on their length
    ['bytes of paths', Array(3).fill('d'.repeat(250)).join('/'), 640],
  ])(
    'refuses more %s than the sandbox can start with',
    async (_, dir, fits) => {
      const project = tempDir('protected-many');
      const at = (i: number) => path.join(project, dir, `.env.${i}`);
      try {
        fs.mkdirSync(path.join(project, dir), { recursive: true });
        for (let i = 0; i < fits; i++) fs.writeFileSync(at(i), '');
        await expect(findProtectedPaths(project)).resolves.toBeDefined();

        for (let i = fits; i < fits + 60; i++) fs.writeFileSync(at(i), '');
        const found = findProtectedPaths(project);

        await expect(found).rejects.toThrow(UnprotectablePathError);
        await expect(found).rejects.toThrow(
          /too many files to protect.*Remove some of them/
        );
      } finally {
        fs.rmSync(project, { recursive: true, force: true });
      }
    }
  );

  it('lets other work go on while it looks', async () => {
    let turns = 0;
    let done = false;
    const count = () => {
      turns += 1;
      if (!done) setImmediate(count);
    };
    setImmediate(count);

    await findProtectedPaths(workspace);
    done = true;

    expect(turns).toBeGreaterThan(0);
  });

  it('lets other work go on while it goes through a large folder', async () => {
    const large = tempDir('protected-large');
    for (let i = 0; i < 2000; i++) {
      fs.writeFileSync(path.join(large, `file-${i}`), '');
    }
    // Only turns after the folder is read count: the read gives some anyway
    const readdir = fs.promises.readdir.bind(fs.promises);
    let read = false;
    let done = false;
    let turns = 0;
    const spy = vi.spyOn(fs.promises, 'readdir').mockImplementation((async (
      ...args: Parameters<typeof readdir>
    ) => {
      const entries = await readdir(...args);
      read = true;
      return entries;
    }) as typeof fs.promises.readdir);
    const count = () => {
      if (read) turns += 1;
      if (!done) setImmediate(count);
    };
    try {
      setImmediate(count);
      await findProtectedPaths(large);
      done = true;

      expect(turns).toBeGreaterThanOrEqual(3);
    } finally {
      done = true;
      spy.mockRestore();
      fs.rmSync(large, { recursive: true, force: true });
    }
  });

  it('stops looking when cancelled', async () => {
    const abort = new AbortController();
    const spy = vi.spyOn(fs.promises, 'readdir');
    try {
      const looking = findProtectedPaths(workspace, [], abort.signal);
      abort.abort();

      await expect(looking).rejects.toThrow(/aborted/);
      // The folder it was reading, and none after it
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
