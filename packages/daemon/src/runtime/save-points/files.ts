/**
 * The files of a project at a moment, in a git repository of the office's own
 * (ADR-029). They come from workers, so nothing in the project may say what
 * git runs: no hooks, no filters, no configuration but what is given here.
 * The project's own `.git` is never touched.
 */
import { ATTACHMENTS_DIR } from '@svanschooten/ai-office-core/attachments';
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
import { DEFAULT_MAX_FILE_BYTES } from '@svanschooten/ai-office-core/fs-guard';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  FileChange,
  FolderEntry,
  IgnoreChanges,
  LeftOut,
} from '@svanschooten/ai-office-core/save-points';
import {
  at,
  codeOf,
  isOffices,
  isSecret,
  listOf,
  names,
  type RunOptions,
} from './git';
import {
  changedRules,
  ignoreChanges,
  ignoredBy,
  ownRules,
  type Rules,
} from './ignored';

const MB = 1024 * 1024;
const SAVE_TIMEOUT_MS = 60_000;
const RESTORE_TIMEOUT_MS = 300_000;
/** The names of all files, and more. */
const MAX_OUTPUT = 64 * MB;
/** The longest text of changes that is given. */
export const MAX_PATCH_BYTES = 200 * 1024;
/** The longest that can be downloaded. */
const MAX_WHOLE_PATCH_BYTES = 20 * MB;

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
/** In the project's folder, or in one within it. */
const isAttached = (file: string) =>
  `/${file.toLowerCase()}`.includes(`/${ATTACHMENTS_DIR}/`);
/** Names the repositories that were in the project at the first save. */
const REPOSITORIES = 'repositories.json';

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
  // Not by default: after a power failure, files could be empty for good
  'core.fsync=committed',
  'core.fsyncMethod=batch',
].flatMap(setting => ['-c', setting]);

/** Paths by their permissions, such as `600`; a folder's ends with a slash. */
type Modes = Record<string, string[]>;

export interface SavedFiles {
  /** Names the files and what is in them: the same for the same files. */
  tree: string;
  files: number;
  leftOut: LeftOut[];
  /** The permissions that git doesn't keep. */
  modes: Modes;
  /** What a `.gitignore` leaves out; a folder ends with a slash. */
  ignored: string[];
  /** The `.gitignore` files that aren't in the tree, with their text. */
  ownRules: Record<string, string>;
}

/** Files that are held, to go back to. */
export interface HeldFiles {
  tree: string;
  /** Where the repository has their permissions, and what was left out. */
  modes: string;
}

/** What saved files have at a path. */
export interface SavedEntry extends FolderEntry {
  /** What git calls its content. */
  id: string;
}

/** What the repository keeps next to the files themselves. */
interface Beside {
  modes: Modes;
  /** Paths; that of a repository ends with a slash. */
  leftOut: string[];
  /** The text of each `.gitignore` that ignores itself. */
  rules: Record<string, string>;
}

/** What git makes of a file, and what most folders have. */
const FILE_MODE = 0o644;
const RUNNABLE_MODE = 0o755;
const FOLDER_MODE = 0o755;
const PERMISSIONS = 0o777;

/** The folders a file is in, the outermost first. */
const foldersOf = (file: string): string[] =>
  file
    .split('/')
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** The names in `refs` that have a lock. */
function lockedRefs(repository: string): string[] {
  const refs = path.join(repository, 'refs');
  if (!fs.existsSync(refs)) return [];
  return fs
    .readdirSync(refs, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.lock'))
    .map(name => path.join('refs', name.slice(0, -'.lock'.length)));
}

/** Give permissions, where they differ. True unless they can't be given. */
function permit(file: string, now: number, mode: number): boolean {
  if ((now & PERMISSIONS) === mode) return true;
  try {
    fs.chmodSync(file, mode);
    return true;
  } catch {
    return false;
  }
}

type Look =
  | { keep: true; bytes: number; mode?: number | undefined }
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
  private readonly stopping = new AbortController();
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

  /**
   * The files as they are now.
   * @param first There is no save point yet, so what was only looked at before
   * decides nothing: what is ignored or a repository now, is
   */
  async save(first = false): Promise<SavedFiles> {
    await this.prepare();
    const root = this.root();
    if (at(root)?.isDirectory() !== true) {
      throw new ConflictError(`The project's folder ${root} is not there`);
    }
    if (first) await this.forgetLooks();
    const saved = names(await this.git(['ls-files', '-z']));
    const { others, ignored } = await this.unsaved(root);
    if (saved.length + others.length > this.limits.files) {
      throw new AIOfficeError(
        `The project has more than ${this.limits.files} files. A .gitignore can leave out those that don't matter.`
      );
    }
    const keep: string[] = [];
    const drop: string[] = [];
    const leftOut: LeftOut[] = [];
    const throughLink = linkedFolders(root);
    const modes: Modes = {};
    const noted = new Set<string>();
    const note = (name: string, mode: number, usual: number) => {
      if (mode !== usual) (modes[mode.toString(8)] ??= []).push(name);
    };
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
        if (found.mode === undefined) continue;
        note(file, found.mode, found.mode & 0o100 ? RUNNABLE_MODE : FILE_MODE);
        for (const folder of foldersOf(file)) {
          if (noted.has(folder)) continue;
          noted.add(folder);
          const stats = at(path.join(root, folder));
          if (stats?.isDirectory() !== true) continue;
          note(`${folder}/`, stats.mode & PERMISSIONS, FOLDER_MODE);
        }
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
    return {
      tree,
      files,
      leftOut,
      modes,
      ignored,
      ownRules: ownRules(root, [...ignored, ...leftOut.map(l => l.path)]),
    };
  }

  /** Of the files that were found before, keep only what is found anew. */
  private async forgetLooks(): Promise<void> {
    fs.rmSync(path.join(this.repository, REPOSITORIES), { force: true });
    const known = names(await this.git(['ls-files', '-z']));
    if (known.length === 0) return;
    const found = new Set(
      names(
        await this.git(['ls-files', '-z', '-o', '--exclude-standard'], {
          index: path.join(this.repository, 'no-index'),
        })
      )
    );
    await this.git(['update-index', '-z', '--force-remove', '--stdin'], {
      input: listOf(known.filter(file => !found.has(file))),
    });
  }

  /**
   * The files that aren't saved yet and aren't ignored. A repository inside
   * the project is one entry, which ends with a slash, when it was there at
   * the first save. Of a later one the files are given: tools that set up an
   * app make one, and its work would be missed.
   */
  private async unsaved(
    root: string
  ): Promise<{ others: string[]; ignored: string[] }> {
    const list = async (hidden: boolean, options?: RunOptions) =>
      names(
        await this.git(
          [
            ...['ls-files', '-z', '-o', '--exclude-standard'],
            ...(hidden ? ['-i', '--directory'] : []),
          ],
          options
        )
      );
    // What the user attached is no work of the project, whatever the rules in
    // it say
    const found = (await list(false)).filter(file => !isAttached(file));
    const hidden = (await list(true)).filter(file => !isAttached(file));
    const known = path.join(this.repository, REPOSITORIES);
    if (!fs.existsSync(known)) {
      const first = found.filter(file => file.endsWith('/'));
      fs.writeFileSync(known, JSON.stringify(first));
    }
    const first = new Set(
      JSON.parse(fs.readFileSync(known, 'utf8')) as string[]
    );
    const files: string[] = [];
    const later = found.filter(file => {
      if (file.endsWith('/') && !first.has(file)) return true;
      files.push(file);
      return false;
    });
    const within: string[] = [];
    for (let next = later.pop(); next !== undefined; next = later.pop()) {
      const options = {
        workTree: path.join(root, next),
        // Those of the project are named otherwise
        index: path.join(this.repository, 'no-index'),
      };
      const listed = await list(false, options);
      for (const file of await list(true, options)) {
        if (!isAttached(`${next}${file}`)) hidden.push(`${next}${file}`);
      }
      for (const file of listed) {
        if (isAttached(`${next}${file}`)) continue;
        (file.endsWith('/') ? later : within).push(`${next}${file}`);
      }
      if (files.length + within.length > this.limits.files) break;
    }
    if (within.length === 0) return { others: files, ignored: hidden };
    // What a `.gitignore` above that repository says holds in it, too
    const above = new Set(
      names(
        await this.git(['check-ignore', '-z', '--stdin'], {
          input: listOf(within),
          // For none
          exitCodes: [1],
        })
      )
    );
    return {
      others: [...files, ...within.filter(file => !above.has(file))],
      ignored: [...hidden, ...above],
    };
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
    return {
      keep: true,
      bytes: stats.size,
      mode: stats.mode & PERMISSIONS,
    };
  }

  /** Keep saved files, under a name. */
  async hold(
    name: string,
    { tree, modes, leftOut, ownRules: rules }: SavedFiles
  ): Promise<HeldFiles> {
    const beside: Beside = { modes, leftOut: leftOut.map(l => l.path), rules };
    const kept = await this.git(['hash-object', '-w', '--stdin'], {
      input: JSON.stringify(beside),
    });
    const id = kept.toString().trim();
    await this.git(['update-ref', `refs/save-points/${name}`, tree]);
    await this.git(['update-ref', `refs/permissions/${name}`, id]);
    return { tree, modes: id };
  }

  /** Which files a `.gitignore` hides now and didn't at a save point. */
  async ignoreChanges(
    then: HeldFiles,
    now: SavedFiles
  ): Promise<IgnoreChanges | undefined> {
    return ignoreChanges(
      (args, options) => this.git(args, options),
      this.root(),
      this.scratch,
      await this.rulesAt(then),
      { tree: now.tree, own: now.ownRules },
      now.ignored
    );
  }

  /** The `.gitignore` files that changed since a save point. */
  async changedRules(then: HeldFiles, now: SavedFiles): Promise<string[]> {
    return changedRules(
      (args, options) => this.git(args, options),
      await this.rulesAt(then),
      { tree: now.tree, own: now.ownRules }
    );
  }

  /** For the rules of another moment. */
  private get scratch(): string {
    return path.join(this.repository, 'ignore-rules');
  }

  private async rulesAt(then: HeldFiles): Promise<Rules> {
    return { tree: then.tree, own: (await this.beside(then)).rules };
  }

  /** Pack what was saved, once there is much of it: it can take a while. */
  async tidy(): Promise<void> {
    if (this.stopping.signal.aborted) return;
    await this.git(['gc', '--auto', '--quiet'], {
      timeout: RESTORE_TIMEOUT_MS,
      signal: this.stopping.signal,
    });
  }

  /** Pack no more, also what is at it now: another time will do. */
  stopTidying(): void {
    this.stopping.abort();
  }

  async release(name: string): Promise<void> {
    await this.git(['update-ref', '-d', `refs/save-points/${name}`]);
    await this.git(['update-ref', '-d', `refs/permissions/${name}`]);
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

  /**
   * The changes with all there is to apply them, also of files that aren't
   * text; undefined when that is too long.
   */
  async wholePatch(
    from: string,
    to: string,
    file?: string
  ): Promise<Buffer | undefined> {
    try {
      return await this.diff(
        ['--patch', '--binary', '--full-index'],
        from,
        to,
        file,
        MAX_WHOLE_PATCH_BYTES
      );
    } catch (error) {
      if (codeOf(error) === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * What saved files have at a path: itself, or with a slash at its end what
   * is in that folder. Empty for the project's folder.
   */
  async entries(tree: string, at: string): Promise<SavedEntry[]> {
    const listed = names(
      await this.git([
        '--literal-pathspecs',
        'ls-tree',
        '-z',
        '-l',
        '--full-tree',
        tree,
        ...(at === '' ? [] : ['--', at]),
      ])
    );
    return listed.map(line => {
      const tab = line.indexOf('\t');
      const [mode, , id, size] = line.slice(0, tab).split(/ +/);
      const type =
        mode === '040000' ? 'folder' : mode === '120000' ? 'link' : 'file';
      return {
        path: line.slice(tab + 1),
        type,
        id: id!,
        ...(type === 'file' ? { size: Number(size) } : {}),
      };
    });
  }

  /** What is in a file, by the `id` of its entry. */
  content(id: string): Promise<Buffer> {
    return this.git(['cat-file', 'blob', id]);
  }

  /** Lay files of a tree out in a folder; those it doesn't have are left out. */
  async layOut(
    tree: string,
    files: readonly string[],
    to: string
  ): Promise<void> {
    const index = path.join(this.repository, 'lay-out-index');
    const has = new Set(
      names(await this.git(['ls-tree', '-r', '-z', '--name-only', tree]))
    );
    try {
      await this.git(['read-tree', tree], { index });
      await this.git(
        ['checkout-index', '-z', '--stdin', '--force', `--prefix=${to}/`],
        {
          index,
          input: listOf(files.filter(file => has.has(file))),
          timeout: RESTORE_TIMEOUT_MS,
          private: true,
        }
      );
    } finally {
      fs.rmSync(index, { force: true });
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
      { maxOutput }
    );
  }

  /**
   * The files that going back leaves where they are: they aren't in `then`,
   * but were left out of it and not made since. A changed `.gitignore` can
   * have brought them in, or they were too large at the time.
   */
  async staying(now: string, then: HeldFiles): Promise<string[]> {
    const gone = (await this.changes(now, then.tree))
      .filter(({ change }) => change === 'removed')
      .map(({ path: file }) => file);
    if (gone.length === 0) return [];
    const { leftOut } = await this.beside(then);
    const files = new Set(leftOut.filter(name => !name.endsWith('/')));
    const repositories = leftOut.filter(name => name.endsWith('/'));
    const saved = names(
      await this.git(['ls-tree', '-r', '-z', '--name-only', then.tree])
    );
    const ignored = await ignoredBy(
      (args, options) => this.git(args, options),
      this.scratch,
      await this.rulesAt(then),
      gone
    );
    // It was no file where a folder was, nor in one that was a file
    const wereFiles = new Set(saved);
    const wereFolders = new Set(saved.flatMap(foldersOf));
    return gone.filter(
      file =>
        (files.has(file) ||
          ignored.has(file) ||
          repositories.some(name => file.startsWith(name))) &&
        !wereFolders.has(file) &&
        !foldersOf(file).some(folder => wereFiles.has(folder))
    );
  }

  private async beside({ modes }: HeldFiles): Promise<Beside> {
    const kept = await this.git(['cat-file', 'blob', modes]);
    // The first ones were made without `rules`
    const beside = JSON.parse(kept.toString('utf8')) as Omit<Beside, 'rules'> &
      Partial<Beside>;
    return { ...beside, rules: beside.rules ?? {} };
  }

  /**
   * Git stops halfway at a folder it can't write in, so look first: those
   * that hold a file which changes, or that one is made in.
   */
  async requireWritable(now: string, then: HeldFiles): Promise<void> {
    const root = this.root();
    const stays = new Set(await this.staying(now, then));
    const files = (await this.changes(now, then.tree))
      .map(({ path: file }) => file)
      .filter(file => !stays.has(file));
    const closed = new Set<string>();
    for (const file of files) {
      const above = ['', ...foldersOf(file)].reverse();
      const holds = above.find(
        name => at(path.join(root, name))?.isDirectory() === true
      );
      if (holds === undefined || closed.has(holds)) continue;
      try {
        fs.accessSync(
          path.join(root, holds),
          fs.constants.W_OK | fs.constants.X_OK
        );
      } catch {
        closed.add(holds);
      }
    }
    if (closed.size === 0) return;
    const named = [...closed].sort().map(name => (name === '' ? '.' : name));
    const more = named.length > 5 ? ` and ${named.length - 5} more` : '';
    throw new ConflictError(
      `Files change in folders that the office can't write in: ${named.slice(0, 5).join(', ')}${more}. Make them writable first. Nothing was changed.`
    );
  }

  /** The save point without some files, so that git leaves those alone. */
  private async without(tree: string, files: string[]): Promise<string> {
    if (files.length === 0) return tree;
    const index = path.join(this.repository, 'without-index');
    try {
      await this.git(['read-tree', tree], { index });
      await this.git(['update-index', '-z', '--force-remove', '--stdin'], {
        index,
        input: listOf(files),
      });
      return (await this.git(['write-tree'], { index })).toString().trim();
    } finally {
      fs.rmSync(index, { force: true });
    }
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
   * touch a file that changed since, before it changes any. Those of
   * `staying` stay. With `all`, also
   * the permissions of files that are the same: an earlier try may have
   * stopped before it set them.
   */
  async restore(now: string, then: HeldFiles, all = false): Promise<void> {
    const root = this.root();
    const from = await this.without(now, await this.staying(now, then));
    const changes = await this.changes(from, then.tree);
    const files = all
      ? names(await this.git(['ls-tree', '-r', '-z', '--name-only', then.tree]))
      : changes
          .filter(({ change }) => change !== 'removed')
          .map(({ path: file }) => file);
    const { modes } = await this.beside(then);
    const folders = [...new Set(files.flatMap(foldersOf))].filter(
      folder => all || at(path.join(root, folder))?.isDirectory() !== true
    );
    // Private until they have their permissions
    await this.git(['read-tree', '-m', '-u', from, then.tree], {
      timeout: RESTORE_TIMEOUT_MS,
      private: true,
    });
    const known = new Map(
      Object.entries(modes).flatMap(([mode, paths]) =>
        paths.map(name => [name, Number.parseInt(mode, 8)] as const)
      )
    );
    // The files are back: one that keeps other permissions is no reason to
    // stop here, before the board is
    const refused: string[] = [];
    for (const file of files) {
      const full = path.join(root, file);
      const stats = at(full);
      if (stats?.isFile() !== true) continue;
      const usual = stats.mode & 0o100 ? RUNNABLE_MODE : FILE_MODE;
      const mode = known.get(file) ?? usual;
      if (!permit(full, stats.mode, mode)) refused.push(file);
    }
    // The innermost first: one may be closed to whoever changes it
    for (const folder of folders.sort().reverse()) {
      const full = path.join(root, folder);
      const stats = at(full);
      if (stats?.isDirectory() !== true) continue;
      const mode = known.get(`${folder}/`) ?? FOLDER_MODE;
      if (!permit(full, stats.mode, mode)) refused.push(`${folder}/`);
    }
    if (refused.length > 0) {
      Logger.warn('Could not give files the permissions they had', {
        count: refused.length,
        files: refused.slice(0, 5),
      });
    }
  }

  private async index(options: string[], files: string[]): Promise<void> {
    await this.git(['update-index', '-z', ...options, '--stdin'], {
      input: listOf(files),
    });
  }

  private async prepare(): Promise<void> {
    if (this.ready) return;
    const { repository } = this;
    fs.mkdirSync(repository, { recursive: true, mode: 0o700 });
    // Left by a daemon that was stopped: this one is the only one at work
    for (const name of [
      ...['index', 'HEAD', 'config', 'packed-refs'],
      ...lockedRefs(repository),
    ]) {
      fs.rmSync(path.join(repository, `${name}.lock`), { force: true });
    }
    // Also where there is one: it adds what is missing of one half made
    await this.run(['init', '--quiet', '--bare', '--template=', repository]);
    fs.mkdirSync(path.join(repository, 'info'), { recursive: true });
    fs.writeFileSync(path.join(repository, 'info', 'attributes'), ATTRIBUTES);
    fs.writeFileSync(path.join(repository, 'info', 'exclude'), EXCLUDE);
    this.ready = true;
  }

  private git(args: string[], options?: RunOptions): Promise<Buffer> {
    return this.run(
      [
        `--git-dir=${this.repository}`,
        `--work-tree=${options?.workTree ?? this.root()}`,
        ...SETTINGS,
        ...args,
      ],
      options
    );
  }

  private run(
    args: string[],
    {
      timeout = SAVE_TIMEOUT_MS,
      input = '',
      maxOutput = MAX_OUTPUT,
      exitCodes = [],
      index,
      private: isPrivate = false,
      signal,
    }: RunOptions = {}
  ): Promise<Buffer> {
    // Node can't give a program a umask of its own
    const [program, given] = isPrivate
      ? ['/bin/sh', ['-c', 'umask 077; exec git "$@"', 'sh', ...args]]
      : ['git', args];
    return new Promise((resolve, reject) => {
      const child = execFile(
        program,
        given,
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
            ...(index === undefined ? {} : { GIT_INDEX_FILE: index }),
          },
          encoding: 'buffer',
          maxBuffer: maxOutput,
          timeout,
          ...(signal === undefined ? {} : { signal }),
        },
        (error, stdout, stderr) => {
          if (error === null) return resolve(stdout);
          const code = codeOf(error) as string | number | undefined;
          if (typeof code === 'number' && exitCodes.includes(code)) {
            return resolve(stdout);
          }
          if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            return reject(error);
          }
          if (code === 'ENOENT') {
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
