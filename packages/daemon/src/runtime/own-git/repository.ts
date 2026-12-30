/**
 * The user's own git repository (ADR-035): puts a project's files on a branch
 * nobody is on, and pushes it. The files come from workers, and a repository
 * can name programs to run, so no hook or filter runs, and the user's branch,
 * files and index are never touched.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AIOfficeError,
  ConflictError,
  UnavailableError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { at, codeOf, listOf, names } from '../save-points/git';

const TIMEOUT_MS = 60_000;
const PUSH_TIMEOUT_MS = 180_000;
const MAX_OUTPUT = 64 * 1024 * 1024;
/** What git takes for a branch that isn't there. */
const NOTHING = '0'.repeat(40);

/**
 * What git needs of the user: their settings and login. Not the rest of the
 * daemon's variables, which hold keys, nor a GIT_DIR that leads elsewhere.
 */
const PASSED = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'XDG_CONFIG_HOME',
  'XDG_RUNTIME_DIR',
  'SSH_AUTH_SOCK',
  'DBUS_SESSION_BUS_ADDRESS',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
];

const SAFE = [
  // Files a worker can write must not pass for a repository; also see `near`
  'safe.bareRepository=explicit',
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.fileMode=true',
  'core.symlinks=true',
  'core.quotePath=false',
  'core.splitIndex=false',
  'core.sparseCheckout=false',
  'submodule.recurse=false',
  'gc.auto=0',
  'maintenance.auto=false',
].flatMap(setting => ['-c', setting]);

/**
 * Settings of a repository with which a push runs a program, or goes to
 * another address than the remote's.
 */
const RUNS_ON_PUSH =
  /^(core\.(sshcommand|askpass|gitproxy)|credential\..*|ssh\..*|url\..*|include(if)?\..*|http\..*|protocol\..*|remote\..*\.(receivepack|uploadpack|vcs|proxy))$/i;

interface Run {
  input?: string | undefined;
  /** An index other than the user's; every write to one needs it. */
  index?: string | undefined;
  workTree?: string | undefined;
  timeout?: number | undefined;
  exitCodes?: readonly number[] | undefined;
}

export interface Where {
  /** The top of the repository. */
  top: string;
  /** The project's folder in it, with a slash at its end; empty for the top. */
  prefix: string;
  /** The commit the user is on; undefined before the first. */
  head?: string | undefined;
  /** Name and address the commits are made with. */
  author: string;
}

export interface Built {
  /** What the commit will hold. */
  tree: string;
  /** The files of it that differ from the commit before, in the repository. */
  files: { path: string; change: 'added' | 'changed' | 'removed' }[];
}

export class OwnRepository {
  /** The repository's own folder, once `where` found it. */
  private gitDir: string | undefined;

  constructor(private readonly root: string) {}

  /** Where the project is; undefined when that is in no repository. */
  async where(): Promise<Where | undefined> {
    const near = this.near();
    const found = await this.tried(['rev-parse', '--show-toplevel']);
    if (found === undefined) {
      // Git doesn't say whether there is none, or one it doesn't trust
      if (near === undefined) return undefined;
      await this.git(['rev-parse', '--show-toplevel']);
      return undefined;
    }
    this.gitDir = await this.text(['rev-parse', '--absolute-git-dir']);
    const prefix = await this.text(['rev-parse', '--show-prefix']);
    return {
      top: found,
      prefix,
      head: await this.commit('HEAD'),
      author: await this.author(),
    };
  }

  /**
   * The repository of a folder or one above it, as git looks for it. Without
   * a `.git`, git also takes a folder for one that has the right files, which
   * the project's workers can write: refused here too, as a git from before
   * 2.38 has no setting for it.
   */
  private near(): string | undefined {
    for (
      let folder = fs.realpathSync(this.root);
      ;
      folder = path.dirname(folder)
    ) {
      const has = (name: string) => fs.existsSync(path.join(folder, name));
      if (has('.git')) return folder;
      if (
        has('HEAD') &&
        (has('commondir') || (has('objects') && has('refs')))
      ) {
        throw new ConflictError(
          `${folder} has the files of a git repository in it (HEAD, objects, refs), and the office can't tell whether you or a worker made them. Remove them, or commit the work yourself.`
        );
      }
      if (path.dirname(folder) === folder) return undefined;
    }
  }

  private async author(): Promise<string> {
    const ident = await this.tried(['var', 'GIT_AUTHOR_IDENT']);
    // Git makes up an address from the computer's name when none is set
    const email = await this.tried(['config', 'user.email']);
    if (ident === undefined || email === undefined || email === '') {
      throw new ConflictError(
        'Git has no name and address to make commits with. Set them with: git config --global user.name "Your name" and git config --global user.email you@example.com'
      );
    }
    // Without the time
    return ident.replace(/ \d+ [+-]\d+$/, '');
  }

  /** The commit a name stands for. */
  commit(name: string): Promise<string | undefined> {
    return this.tried([
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      `${name}^{commit}`,
    ]);
  }

  branch(name: string): Promise<string | undefined> {
    return this.commit(`refs/heads/${name}`);
  }

  async requireBranchName(name: string): Promise<void> {
    const good =
      !name.startsWith('-') &&
      (await this.tried(['check-ref-format', `refs/heads/${name}`])) !==
        undefined;
    if (!good) throw new ConflictError(`"${name}" can't be a branch's name`);
  }

  /** Whether a branch is checked out, here or in another worktree. */
  async inUse(name: string): Promise<boolean> {
    const list = names(
      await this.git(['worktree', 'list', '--porcelain', '-z'])
    );
    return list.includes(`branch refs/heads/${name}`);
  }

  /** Whether there are hooks, which a commit or push of the user would run. */
  async hasHooks(): Promise<boolean> {
    for (const scope of ['--local', '--global']) {
      const set = await this.tried(['config', scope, 'core.hooksPath']);
      if (set !== undefined && set !== '') return true;
    }
    const folder = path.join(
      await this.text([
        'rev-parse',
        '--path-format=absolute',
        '--git-common-dir',
      ]),
      'hooks'
    );
    return (
      fs.existsSync(folder) &&
      fs.readdirSync(folder).some(name => !name.endsWith('.sample'))
    );
  }

  /** The files that differ between two commits. */
  async changed(from: string, to: string): Promise<string[]> {
    return names(
      await this.git([
        ...['diff-tree', '-r', '-z', '--name-only', '--no-renames'],
        ...['--no-ext-diff', '--no-textconv', from, to],
      ])
    );
  }

  /**
   * What a commit on `base` holds with these files as they are in a folder.
   * @param from Laid out as the repository is
   * @param files In the repository; those that aren't in the folder are removed
   */
  async build(
    base: string | undefined,
    from: string,
    files: readonly string[]
  ): Promise<Built> {
    if (this.gitDir === undefined) await this.where();
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-index-'));
    const run: Run = { index: path.join(scratch, 'index'), workTree: from };
    try {
      await this.git(['read-tree', base ?? '--empty'], run);
      const there = new Set(
        files.filter(file => {
          const stats = at(path.join(from, file));
          return stats?.isFile() === true || stats?.isSymbolicLink() === true;
        })
      );
      const gone = files.filter(file => !there.has(file));
      // First: a file can have become a folder
      if (gone.length > 0) {
        await this.git(['update-index', '-z', '--force-remove', '--stdin'], {
          ...run,
          input: listOf(gone),
        });
      }
      if (there.size > 0) {
        await this.requireUnfiltered([...there], run);
        await this.git(['update-index', '-z', '--add', '--stdin'], {
          ...run,
          input: listOf([...there]),
        });
      }
      const tree = await this.text(['write-tree'], run);
      return { tree, files: await this.between(base, tree) };
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }

  /** A filter is a program that git runs on a file. */
  private async requireUnfiltered(files: string[], run: Run): Promise<void> {
    const said = names(
      await this.git(['check-attr', '-z', '--stdin', 'filter'], {
        ...run,
        input: listOf(files),
      })
    );
    const filtered: string[] = [];
    for (let i = 0; i + 2 < said.length; i += 3) {
      if (!['unspecified', 'unset'].includes(said[i + 2]!)) {
        filtered.push(said[i]!);
      }
    }
    if (filtered.length === 0) return;
    const more = filtered.length > 5 ? ` and ${filtered.length - 5} more` : '';
    throw new ConflictError(
      `These files go through a program before git keeps them, such as Git LFS, and the office runs none: ${filtered.slice(0, 5).join(', ')}${more}. Leave them out, and commit them yourself.`
    );
  }

  private async between(
    base: string | undefined,
    tree: string
  ): Promise<Built['files']> {
    const from = base ?? (await this.text(['mktree'], { input: '' }));
    const said = names(
      await this.git([
        ...['diff-tree', '-r', '-z', '--name-status', '--no-renames'],
        ...['--no-ext-diff', '--no-textconv', from, tree],
      ])
    );
    const files: Built['files'] = [];
    for (let i = 0; i + 1 < said.length; i += 2) {
      files.push({
        path: said[i + 1]!,
        change:
          said[i] === 'A' ? 'added' : said[i] === 'D' ? 'removed' : 'changed',
      });
    }
    return files;
  }

  /**
   * Make a commit, and put a branch at it that is still where it was.
   * @returns The commit
   */
  async makeCommit(
    branch: string,
    parent: string | undefined,
    before: string | undefined,
    tree: string,
    message: string
  ): Promise<string> {
    const commit = await this.text(
      [
        'commit-tree',
        '--no-gpg-sign',
        ...(parent === undefined ? [] : ['-p', parent]),
        tree,
      ],
      { input: message }
    );
    await this.git([
      'update-ref',
      '-m',
      'commit: AI.Office',
      `refs/heads/${branch}`,
      commit,
      before ?? NOTHING,
    ]);
    return commit;
  }

  /** Each with all its addresses: git pushes to every one. */
  async remotes(): Promise<{ name: string; urls: string[] }[]> {
    const said = await this.text(['remote']);
    const found = said === '' ? [] : said.split('\n');
    return Promise.all(
      found.map(async name => ({
        name,
        urls: withoutLogin(
          await this.text(['remote', 'get-url', '--push', '--all', name])
        ).split('\n'),
      }))
    );
  }

  /**
   * The commits that a push of this one takes along, newest first: those that
   * git doesn't know to be at the remote.
   */
  async goesAlong(remote: string, commit: string): Promise<string[]> {
    const said = await this.text([
      ...['rev-list', commit, '--not', `--remotes=${remote}`],
    ]);
    return said === '' ? [] : said.split('\n').filter(one => one !== commit);
  }

  /** The first line of each commit's message. */
  async titles(
    commits: readonly string[]
  ): Promise<{ commit: string; title: string }[]> {
    if (commits.length === 0) return [];
    const said = names(
      await this.git([
        ...['log', '--no-walk=unsorted', '--no-show-signature', '--no-patch'],
        ...['-z', '--format=%H %s', ...commits],
      ])
    );
    return said.map(line => ({
      commit: line.slice(0, line.indexOf(' ')),
      title: line.slice(line.indexOf(' ') + 1),
    }));
  }

  /** Push one commit to a branch of a remote; never with force. */
  async push(remote: string, commit: string, branch: string): Promise<void> {
    await this.requireOwnLogin();
    await this.git(
      [
        ...['-c', 'push.gpgSign=false', '-c', 'push.pushOption='],
        ...['push', '--quiet', '--no-verify', '--no-follow-tags'],
        ...['--recurse-submodules=no', '--', remote],
        `${commit}:refs/heads/${branch}`,
      ],
      { timeout: PUSH_TIMEOUT_MS }
    );
  }

  /** The settings of the repository name no program for the push. */
  private async requireOwnLogin(): Promise<void> {
    // Each with whose it is: a worktree can have settings of its own as well
    const said = names(
      await this.git([
        ...['config', '--no-includes', '-z', '--name-only', '--show-scope'],
        '--list',
      ])
    );
    const found = [
      ...new Set(
        said.filter(
          (name, i) =>
            i % 2 === 1 &&
            ['local', 'worktree'].includes(said[i - 1]!) &&
            RUNS_ON_PUSH.test(name)
        )
      ),
    ];
    if (found.length === 0) return;
    throw new ConflictError(
      `The settings of this repository say how to log in or where to push to (${found.slice(0, 5).join(', ')}), and the office follows only your own for that. Push the branch yourself, or move them to your own settings with: git config --global`
    );
  }

  private async tried(args: string[]): Promise<string | undefined> {
    try {
      return await this.text(args);
    } catch (error) {
      if (error instanceof UnavailableError) throw error;
      return undefined;
    }
  }

  private async text(args: string[], run?: Run): Promise<string> {
    return (await this.git(args, run)).toString('utf8').replace(/\n$/, '');
  }

  private git(
    args: string[],
    {
      input = '',
      index,
      workTree,
      timeout = TIMEOUT_MS,
      exitCodes = [],
    }: Run = {}
  ): Promise<Buffer> {
    const env: NodeJS.ProcessEnv = {
      LC_ALL: 'C',
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_ALLOW_PROTOCOL: 'https:http:ssh:git:file',
      SSH_ASKPASS_REQUIRE: 'never',
      ...(index === undefined ? {} : { GIT_INDEX_FILE: index }),
      ...(workTree === undefined ? {} : { GIT_DIR: this.gitDir }),
    };
    for (const name of PASSED) {
      if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    return new Promise((resolve, reject) => {
      const child = spawn(
        'git',
        [
          ...SAFE,
          ...(workTree === undefined ? [] : [`--work-tree=${workTree}`]),
          ...args,
        ],
        {
          // With a work tree elsewhere, git has to be told where it looks from
          cwd: workTree ?? this.root,
          env,
          // Without a terminal, ssh can't stop to ask for a passphrase there
          detached: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        }
      );
      const out: Buffer[] = [];
      let size = 0;
      let err = '';
      let ended: string | undefined;
      const end = (why: string) => {
        ended ??= why;
        // What it started as well, such as ssh
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      };
      const timer = setTimeout(
        () => end(`git took longer than ${timeout / 1000} seconds`),
        timeout
      );
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_OUTPUT) end('git said too much');
        else out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (err.length < 10_000) err += chunk.toString('utf8');
      });
      child.on('error', error => {
        clearTimeout(timer);
        reject(
          codeOf(error) === 'ENOENT'
            ? new UnavailableError(
                "This needs git, and it isn't installed on the office's computer"
              )
            : new AIOfficeError(`git failed: ${errorMessage(error)}`)
        );
      });
      child.on('close', code => {
        clearTimeout(timer);
        if (ended !== undefined) return reject(new AIOfficeError(ended));
        if (code === 0 || exitCodes.includes(code ?? -1)) {
          return resolve(Buffer.concat(out));
        }
        const said = withoutLogin(err.trim()).slice(0, 1000);
        reject(new ConflictError(`git refused: ${said || `code ${code}`}`));
      });
      // One that ended early doesn't read all of it: its exit tells why
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    });
  }
}

/** A login can be in an address, up to its last `@`: it is for nobody to see. */
export const withoutLogin = (text: string): string =>
  text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s]*@/gi, '$1');
