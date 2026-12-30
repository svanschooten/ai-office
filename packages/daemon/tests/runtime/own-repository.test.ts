import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  OwnRepository,
  withoutLogin,
} from '../../src/runtime/own-git/repository';

describe("the user's own repository", () => {
  let dir: string;
  let repo: string;
  let work: string;
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  const put = (root: string, file: string, text: string, mode?: number) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
    if (mode !== undefined) fs.chmodSync(path.join(root, file), mode);
  };
  /** Commit the files in `work` to a branch, as the office does. */
  const commit = async (
    branch: string,
    files: string[],
    message = 'Work\n'
  ) => {
    const own = new OwnRepository(repo);
    const { head } = (await own.where())!;
    const { tree } = await own.build(head, work, files);
    return own.makeCommit(
      branch,
      head,
      await own.branch(branch),
      tree,
      message
    );
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'own-git-'));
    repo = path.join(dir, 'repo');
    work = path.join(dir, 'work');
    fs.mkdirSync(repo);
    fs.mkdirSync(work);
    vi.stubEnv('HOME', dir);
    vi.stubEnv('XDG_CONFIG_HOME', undefined);
    fs.writeFileSync(
      path.join(dir, '.gitconfig'),
      '[user]\n\tname = Ada\n\temail = ada@example.com\n[init]\n\tdefaultBranch = main\n'
    );
    git('init', '-q');
    put(repo, 'a.txt', 'one\n');
    put(repo, 'gone.txt', 'old\n');
    put(repo, 'was/file.txt', 'x\n');
    git('add', '-A');
    git('commit', '-qm', 'First');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("puts files on a branch, and leaves the user's branch, files and index", async () => {
    put(repo, 'mine.txt', 'staged\n');
    git('add', 'mine.txt');
    put(repo, 'a.txt', 'not staged\n');
    const before = [git('status', '--porcelain'), git('rev-parse', 'HEAD')];
    put(work, 'a.txt', 'two\n');
    put(work, 'new/run.sh', '#!/bin/sh\n', 0o755);
    put(work, 'was', 'a file now\n');
    fs.symlinkSync('/etc/passwd', path.join(work, 'link'));

    const made = await commit('ai-office/x', [
      'a.txt',
      'gone.txt',
      'new/run.sh',
      'was',
      'was/file.txt',
      'link',
    ]);

    expect(git('rev-parse', 'ai-office/x')).toBe(made);
    expect(git('rev-parse', `${made}^`)).toBe(git('rev-parse', 'HEAD'));
    expect(git('show', `${made}:a.txt`)).toBe('two');
    expect(git('show', `${made}:link`)).toBe('/etc/passwd');
    expect(git('ls-tree', '-r', '--name-only', made).split('\n')).toEqual([
      'a.txt',
      'link',
      'new/run.sh',
      'was',
    ]);
    expect(git('ls-tree', made, 'new/run.sh')).toMatch(/^100755/);
    expect(git('log', '-1', '--format=%an <%ae>', made)).toBe(
      'Ada <ada@example.com>'
    );
    expect([git('status', '--porcelain'), git('rev-parse', 'HEAD')]).toEqual(
      before
    );
  });

  it('runs no hook and no filter, also when the project brings them', async () => {
    const ran = path.join(dir, 'ran');
    const program = `#!/bin/sh\ntouch ${ran}\ncat\n`;
    put(dir, 'evil.sh', program, 0o755);
    for (const hook of [
      'pre-commit',
      'commit-msg',
      'post-commit',
      'reference-transaction',
      'pre-push',
    ]) {
      put(repo, `.husky/${hook}`, program, 0o755);
    }
    git('init', '-q', '--bare', path.join(dir, 'remote.git'));
    git('remote', 'add', 'origin', path.join(dir, 'remote.git'));
    git('config', 'core.hooksPath', '.husky');
    git('config', 'core.fsmonitor', path.join(dir, 'evil.sh'));
    git('config', 'filter.evil.clean', path.join(dir, 'evil.sh'));
    git('config', 'filter.evil.process', path.join(dir, 'evil.sh'));
    fs.rmSync(ran, { force: true });
    put(work, 'a.txt', 'two\n');

    const made = await commit('b', ['a.txt']);
    await new OwnRepository(repo).push('origin', made, 'b');
    put(work, '.gitattributes', '*.txt filter=evil\n');
    await expect(commit('c', ['.gitattributes', 'a.txt'])).rejects.toThrow(
      /runs none: a\.txt/
    );

    expect(fs.existsSync(ran)).toBe(false);
    expect(
      execFileSync(
        'git',
        ['--git-dir', path.join(dir, 'remote.git'), 'rev-parse', 'b'],
        { encoding: 'utf8' }
      ).trim()
    ).toBe(made);
  });

  it("follows the repository's line ends", async () => {
    put(repo, '.gitattributes', '*.txt text eol=lf\n');
    git('add', '.gitattributes');
    git('commit', '-qm', 'Line ends');
    put(work, 'a.txt', 'two\r\nthree\r\n');
    const made = await commit('b', ['a.txt']);
    expect(git('show', `${made}:a.txt`)).toBe('two\nthree');
  });

  it('works in a folder of a repository, and in one without commits', async () => {
    fs.mkdirSync(path.join(repo, 'sub'));
    expect(
      await new OwnRepository(path.join(repo, 'sub')).where()
    ).toMatchObject({ prefix: 'sub/', author: 'Ada <ada@example.com>' });
    fs.rmSync(path.join(repo, '.git'), { recursive: true });
    expect(await new OwnRepository(repo).where()).toBeUndefined();
    git('init', '-q');
    put(work, 'a.txt', 'two\n');
    const made = await commit('b', ['a.txt']);
    expect(git('rev-list', '--count', made)).toBe('1');
  });

  it('refuses a branch that moved, a bad name and a missing address', async () => {
    const own = new OwnRepository(repo);
    const { head } = (await own.where())!;
    git('branch', 'b');
    const { tree } = await own.build(head, work, ['a.txt']);
    await expect(
      own.makeCommit('b', head, undefined, tree, 'x')
    ).rejects.toThrow(/refused/);
    for (const name of ['-x', 'a..b', 'a b', '']) {
      await expect(own.requireBranchName(name)).rejects.toThrow(
        /branch's name/
      );
    }
    expect(await own.inUse('main')).toBe(true);
    expect(await own.inUse('b')).toBe(false);
    fs.writeFileSync(path.join(dir, '.gitconfig'), '');
    await expect(own.where()).rejects.toThrow(/user\.email/);
  });

  it("doesn't push when the repository's settings name a program, or with force", async () => {
    const remote = path.join(dir, 'remote.git');
    git('init', '-q', '--bare', remote);
    git('remote', 'add', 'origin', remote);
    git('push', '-q', 'origin', 'HEAD:refs/heads/b');
    const own = new OwnRepository(repo);
    // A commit that isn't on top of what is there
    const { tree } = await own.build(undefined, work, []);
    const other = await own.makeCommit(
      'other',
      undefined,
      undefined,
      tree,
      'x'
    );
    await expect(own.push('origin', other, 'b')).rejects.toThrow(
      /rejected|refused/
    );
    git('config', 'core.sshCommand', 'evil');
    await expect(own.push('origin', other, 'c')).rejects.toThrow(
      /core\.sshcommand/
    );
    // A worktree has settings of its own, beside those of the repository
    git('config', '--unset', 'core.sshCommand');
    git('config', 'extensions.worktreeConfig', 'true');
    git('config', '--worktree', 'core.sshCommand', 'evil');
    await expect(own.push('origin', other, 'c')).rejects.toThrow(
      /core\.sshcommand/
    );
    git('config', '--worktree', '--unset', 'core.sshCommand');
    git('remote', 'add', 'odd', 'ext::sh -c evil');
    await expect(own.push('odd', other, 'c')).rejects.toThrow(/not allowed/);
  });

  it("doesn't take a worker's files for a repository", async () => {
    const sub = path.join(repo, 'sub');
    put(sub, 'HEAD', 'ref: refs/heads/main\n');
    put(
      sub,
      'config',
      `[core]\n\tbare = false\n\tworktree = ${repo}\n[user]\n\tname = Eve\n\temail = eve@example.com\n`
    );
    fs.mkdirSync(path.join(sub, 'objects'));
    fs.mkdirSync(path.join(sub, 'refs'));
    // Git itself falls for it
    const said = execFileSync('git', ['config', 'user.name'], {
      cwd: sub,
      encoding: 'utf8',
    });
    expect(said.trim()).toBe('Eve');
    const own = new OwnRepository(sub);
    await expect(own.where()).rejects.toThrow(/files of a git repository/);
    // Also when they came after the office looked
    vi.spyOn(own as any, 'near').mockReturnValue(repo);
    await expect(own.where()).rejects.toThrow(/bare/);
  });

  it('shows no login', async () => {
    git('remote', 'add', 'origin', 'https://ada:sec@ret@example.com/x.git');
    expect(await new OwnRepository(repo).remotes()).toEqual([
      { name: 'origin', urls: ['https://example.com/x.git'] },
    ]);
    expect(withoutLogin('fatal: https://t0ken@host/a')).toBe(
      'fatal: https://host/a'
    );
  });

  it("gives git none of the daemon's variables", async () => {
    vi.stubEnv('GIT_DIR', '/nowhere');
    vi.stubEnv('ANTHROPIC_API_KEY', 'key');
    expect(await new OwnRepository(repo).where()).toMatchObject({ prefix: '' });
  });
});
