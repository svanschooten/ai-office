/**
 * The files of a project at a moment, in a git repository of the office's own
 * (ADR-029). They come from workers, so nothing in the project may say what
 * git runs: no hooks, no filters, no configuration but what is given here.
 * The project's own `.git` is never touched.
 */
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import {
  AIOfficeError,
  ConflictError,
  UnavailableError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  DEFAULT_FORBIDDEN_PATHS,
  DEFAULT_MAX_FILE_BYTES,
  matchesForbidden,
} from '@svanschooten/ai-office-core/fs-guard';
import type {
  FileChange,
  LeftOut,
} from '@svanschooten/ai-office-core/save-points';

const MB = 1024 * 1024;
const SAVE_TIMEOUT_MS = 60_000;
const RESTORE_TIMEOUT_MS = 300_000;
/** The names of all files, and more. */
const MAX_OUTPUT = 64 * MB;
/** The longest text of changes that is given. */
export const MAX_PATCH_BYTES = 200 * 1024;

export interface FileLimits {
  /** A larger file is left out. */
  fileBytes: number;
  /** A project with more, together, isn't saved. */
  totalBytes: number;
  files: number;
}

const LIMITS: FileLimits = {
  fileBytes: DEFAULT_MAX_FILE_BYTES,
  totalBytes: 1024 * MB,
  files: 100_000,
};

/** Overrules the `.gitattributes` of the project: what comes back is the same. */
const ATTRIBUTES =
  '* -text -eol -ident -filter -working-tree-encoding !diff !merge\n';
/** Not walked through: a project without a `.gitignore` can have thousands. */
const EXCLUDE = 'node_modules/\n';

const SETTINGS = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.untrackedCache=false',
  'core.attributesFile=/dev/null',
  'core.excludesFile=/dev/null',
  'core.autocrlf=false',
  'core.safecrlf=false',
  'core.quotePath=false',
  'core.splitIndex=false',
  'submodule.recurse=false',
  'gc.autoDetach=false',
].flatMap(setting => ['-c', setting]);

export interface SavedFiles {
  /** Names the files and what is in them: the same for the same files. */
  tree: string;
  files: number;
  leftOut: LeftOut[];
}

/** Only for you or the office to write, so going back leaves it alone. */
function isOffices(file: string): boolean {
  return (
    /(^|\/)\.ai-office\/notes(\/|$)/i.test(file) ||
    DEFAULT_FORBIDDEN_PATHS.some(
      pattern =>
        pattern.includes('.ai-office') && matchesForbidden(file, pattern)
    )
  );
}

const isSecret = (file: string) =>
  ['.env', '.env.*'].some(pattern => matchesForbidden(file, pattern));

const names = (output: Buffer): string[] =>
  output.toString('utf8').split('\0').slice(0, -1);

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** What is at a path, not following a link; undefined for nothing. */
function at(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(codeOf(error) ?? '')) return undefined;
    throw error;
  }
}

type Look =
  | { keep: true; bytes: number }
  | { keep: false; why?: LeftOut['why'] | undefined };
const NOT_THERE: Look = { keep: false };

/** Whether a folder of the project is, or lies in, a link to elsewhere. */
function linkedFolders(root: string): (folder: string) => boolean {
  const known = new Map<string, boolean>([['.', false]]);
  const linked = (folder: string): boolean => {
    const before = known.get(folder);
    if (before !== undefined) return before;
    let is = linked(path.dirname(folder));
    try {
      is ||= at(path.join(root, folder))?.isSymbolicLink() === true;
    } catch {
      // `look` finds that it can't be read
    }
    known.set(folder, is);
    return is;
  };
  return linked;
}

export class SavedFolder {
  /** One thing at a time: they share the repository's index. */
  private queue: Promise<unknown> = Promise.resolve();
  private ready = false;
  private readonly limits: FileLimits;

  /**
   * @param repository The office's repository of this project
   * @param root The project's folder
   */
  constructor(
    private readonly repository: string,
    private readonly root: () => string,
    limits: Partial<FileLimits> = {}
  ) {
    this.limits = { ...LIMITS, ...limits };
  }

  /** Run `task` after those before it; `save` and the rest go inside one. */
  alone<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The files as they are now. */
  async save(): Promise<SavedFiles> {
    await this.prepare();
    const root = this.root();
    if (at(root)?.isDirectory() !== true) {
      throw new ConflictError(`The project's folder ${root} is not there`);
    }
    const saved = names(await this.git(['ls-files', '-z']));
    const others = names(
      await this.git(['ls-files', '-z', '-o', '--exclude-standard'])
    );
    if (saved.length + others.length > this.limits.files) {
      throw new AIOfficeError(
        `The project has more than ${this.limits.files} files. A .gitignore can leave out those that don't matter.`
      );
    }
    const keep: string[] = [];
    const drop: string[] = [];
    const leftOut: LeftOut[] = [];
    const throughLink = linkedFolders(root);
    let bytes = 0;
    let seen = 0;
    for (const file of new Set([...saved, ...others])) {
      // It is all sync, and other projects are at work
      if (++seen % 1000 === 0) await breathe();
      // What was saved in a folder that is a link now is gone from the project
      const found = throughLink(path.dirname(file))
        ? NOT_THERE
        : this.look(root, file);
      if (found.keep) {
        keep.push(file);
        bytes += found.bytes;
        continue;
      }
      if (found.why !== undefined) leftOut.push({ path: file, why: found.why });
      drop.push(file);
    }
    if (bytes > this.limits.totalBytes) {
      throw new AIOfficeError(
        `The project's files are more than ${Math.round(this.limits.totalBytes / MB)} MB together. A .gitignore can leave out those that don't matter.`
      );
    }
    const known = new Set(saved);
    const gone = drop.filter(file => known.has(file));
    if (gone.length > 0) await this.index(['--force-remove'], gone);
    if (keep.length > 0) {
      await this.index(['--add', '--remove', '--replace'], keep);
    }
    const tree = (await this.git(['write-tree'])).toString().trim();
    const files = names(await this.git(['ls-files', '-z'])).length;
    return { tree, files, leftOut };
  }

  private look(root: string, file: string): Look {
    // Git gives another repository in the project as a folder
    if (file.endsWith('/')) return { keep: false, why: 'repository' };
    if (file.includes('\uFFFD')) return { keep: false, why: 'unreadable' };
    if (isOffices(file) || /(^|\/)node_modules(\/|$)/i.test(file)) {
      return { keep: false };
    }
    if (isSecret(file)) return { keep: false, why: 'secret' };
    const full = path.join(root, file);
    let stats: fs.Stats | undefined;
    try {
      stats = at(full);
    } catch {
      return { keep: false, why: 'unreadable' };
    }
    // Gone: git takes it out
    if (stats === undefined) return { keep: true, bytes: 0 };
    if (stats.isSymbolicLink()) return { keep: true, bytes: 0 };
    // A folder now, or something that isn't a file
    if (!stats.isFile()) return { keep: false };
    if (stats.size > this.limits.fileBytes)
      return { keep: false, why: 'large' };
    try {
      fs.accessSync(full, fs.constants.R_OK);
    } catch {
      return { keep: false, why: 'unreadable' };
    }
    return { keep: true, bytes: stats.size };
  }

  /** Keep saved files, under a name. */
  async hold(name: string, tree: string): Promise<void> {
    await this.git(['update-ref', `refs/save-points/${name}`, tree]);
    await this.git(['gc', '--auto', '--quiet'], RESTORE_TIMEOUT_MS);
  }

  async release(name: string): Promise<void> {
    await this.git(['update-ref', '-d', `refs/save-points/${name}`]);
  }

  /** What changed from one to the other. */
  async changes(
    from: string,
    to: string,
    file?: string
  ): Promise<FileChange[]> {
    const status = names(
      await this.diff(['--name-status', '-z'], from, to, file)
    );
    const lines = names(await this.diff(['--numstat', '-z'], from, to, file));
    const counted = new Map(
      lines.map(line => {
        const [added, removed, ...name] = line.split('\t');
        return [name.join('\t'), { added: added!, removed: removed! }];
      })
    );
    const changes: FileChange[] = [];
    for (let i = 0; i + 1 < status.length; i += 2) {
      const name = status[i + 1]!;
      const count = counted.get(name);
      const text = count !== undefined && count.added !== '-';
      changes.push({
        path: name,
        change:
          status[i] === 'A'
            ? 'added'
            : status[i] === 'D'
              ? 'removed'
              : 'changed',
        ...(text
          ? { added: Number(count.added), removed: Number(count.removed) }
          : {}),
      });
    }
    return changes;
  }

  /** The changes as text; undefined when that is too long. */
  async patch(
    from: string,
    to: string,
    file?: string
  ): Promise<string | undefined> {
    try {
      return (
        await this.diff(['--patch'], from, to, file, MAX_PATCH_BYTES)
      ).toString('utf8');
    } catch (error) {
      if (codeOf(error) === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return undefined;
      }
      throw error;
    }
  }

  private diff(
    options: string[],
    from: string,
    to: string,
    file: string | undefined,
    maxOutput?: number
  ): Promise<Buffer> {
    return this.git(
      [
        '--literal-pathspecs',
        'diff-tree',
        '-r',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        ...options,
        from,
        to,
        ...(file === undefined ? [] : ['--', file]),
      ],
      SAVE_TIMEOUT_MS,
      undefined,
      maxOutput
    );
  }

  /**
   * What isn't saved and is in the way of files that come back. Git itself
   * writes over ignored files, so this looks for them.
   */
  async blocked(now: string, then: string): Promise<string[]> {
    const root = this.root();
    const changes = await this.changes(now, then);
    const saved = new Set(
      names(await this.git(['ls-tree', '-r', '-z', '--name-only', now]))
    );
    const found = new Set<string>();
    /** Everything in a folder that isn't saved. */
    const within = (folder: string) => {
      for (const entry of fs.readdirSync(path.join(root, folder), {
        withFileTypes: true,
      })) {
        const name = `${folder}/${entry.name}`;
        if (entry.isDirectory()) within(name);
        else if (!saved.has(name)) found.add(name);
      }
    };
    for (const { path: file, change } of changes) {
      if (change !== 'added') continue;
      const parts = file.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const name = parts.slice(0, i).join('/');
        const stats = at(path.join(root, name));
        if (stats === undefined) break;
        if (stats.isDirectory()) {
          if (i === parts.length) within(name);
          continue;
        }
        if (!saved.has(name)) found.add(name);
        break;
      }
    }
    return [...found].sort();
  }

  /**
   * Bring back the files. `now` is what `save` just gave: git refuses to
   * touch a file that changed since, before it changes any.
   */
  async restore(now: string, then: string): Promise<void> {
    await this.git(['read-tree', '-m', '-u', now, then], RESTORE_TIMEOUT_MS);
  }

  private async index(options: string[], files: string[]): Promise<void> {
    await this.git(
      ['update-index', '-z', ...options, '--stdin'],
      SAVE_TIMEOUT_MS,
      files.map(file => `${file}\0`).join('')
    );
  }

  private async prepare(): Promise<void> {
    if (this.ready) return;
    const { repository } = this;
    if (!fs.existsSync(path.join(repository, 'HEAD'))) {
      fs.mkdirSync(repository, { recursive: true, mode: 0o700 });
      await this.run(['init', '--quiet', '--bare', '--template=', repository]);
    }
    fs.mkdirSync(path.join(repository, 'info'), { recursive: true });
    fs.writeFileSync(path.join(repository, 'info', 'attributes'), ATTRIBUTES);
    fs.writeFileSync(path.join(repository, 'info', 'exclude'), EXCLUDE);
    // Left by a daemon that was stopped: this one is the only one at work
    fs.rmSync(path.join(repository, 'index.lock'), { force: true });
    this.ready = true;
  }

  private git(
    args: string[],
    timeout?: number,
    input?: string,
    maxOutput?: number
  ): Promise<Buffer> {
    return this.run(
      [
        `--git-dir=${this.repository}`,
        `--work-tree=${this.root()}`,
        ...SETTINGS,
        ...args,
      ],
      timeout,
      input,
      maxOutput
    );
  }

  private run(
    args: string[],
    timeout = SAVE_TIMEOUT_MS,
    input = '',
    maxBuffer = MAX_OUTPUT
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        args,
        {
          // Not in the project, where a relative PATH would find its programs
          cwd: this.repository,
          // Not the daemon's: no keys, and no GIT_DIR that leads elsewhere
          env: {
            PATH: process.env['PATH'],
            HOME: this.repository,
            LC_ALL: 'C',
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_ATTR_NOSYSTEM: '1',
            GIT_TERMINAL_PROMPT: '0',
          },
          encoding: 'buffer',
          maxBuffer,
          timeout,
        },
        (error, stdout, stderr) => {
          if (error === null) return resolve(stdout);
          if (codeOf(error) === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            return reject(error);
          }
          if (codeOf(error) === 'ENOENT') {
            return reject(
              new UnavailableError(
                "Save points need git, and it isn't installed on the office's computer"
              )
            );
          }
          const said = stderr.toString('utf8').trim();
          reject(
            new AIOfficeError(
              error.killed === true
                ? `git took longer than ${timeout / 1000} seconds`
                : `git failed: ${said === '' ? errorMessage(error) : said}`
            )
          );
        }
      );
      // One that ended early doesn't read all of it: its exit tells why
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(input);
    });
  }
}
