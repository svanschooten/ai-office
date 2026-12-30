import * as fs from 'node:fs';
import * as path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  DEFAULT_FORBIDDEN_PATHS,
  isReadOnlyPattern,
  matchesForbidden,
} from '@svanschooten/ai-office-core/fs-guard';
import {
  HUSKY,
  followPath,
  gitFolderWith,
  gitPlaces,
  gitUses,
  isBareRepository,
  isInFolder,
  repositoriesAbove,
  type GitPlace,
  type GitUse,
  type Repository,
} from '@svanschooten/ai-office-core/git-folders';
import {
  rememberHiddenLinks,
  type HiddenLink,
} from '@svanschooten/ai-office-core/hidden-links';
import { assertMountablePath, UnprotectablePathError } from './types';

/**
 * A path inside the workspace that the sandbox must not change.
 * - `readonly`: visible but not writable (the git folder, so `git status`
 *   and `git log` still work but hooks and config can't be planted, what git
 *   runs or takes settings from elsewhere, and the office folder)
 * - `locked`: a folder above one of the others, mounted onto itself and still
 *   writable, so that it can't be moved or removed with what is in it
 * - `hidden`: replaced by an empty, unwritable file or folder
 */
export interface ProtectedPath {
  /** Path relative to the workspace, with forward slashes. */
  rel: string;
  isDirectory: boolean;
  mode: 'readonly' | 'hidden' | 'locked';
}

/**
 * Holds what the office trusts: templates, checks, notes. Read-only as a
 * whole, as the mount of a single file is gone once the office renames a new
 * one over it. Workers write wiki pages with their file tools, not from here.
 */
const OFFICE_FOLDER = '.ai-office';

/** Folders that are not scanned for protected paths, for speed. */
const SKIPPED_DIRS = new Set(['node_modules']);

/** A large folder is matched in parts of this size, with other work between. */
const ENTRIES_PER_TURN = 500;

/**
 * Each protected path is a mount on the runner's command line. bwrap takes
 * 9000 arguments, up to four a mount, and Docker fails with E2BIG when the
 * line gets too long.
 */
const MAX_MOUNTS = 2000;
const MAX_MOUNTED_PATH_BYTES = 500_000;

function isOfficeFolder(name: string): boolean {
  return name.toLowerCase() === OFFICE_FOLDER;
}

/**
 * Make the office folder where it is missing. Code runs in project folders
 * only, and could otherwise make it itself, e.g. after a `git clean` or a
 * move to a new folder.
 */
function ensureOfficeFolder(workspace: string): void {
  const office = path.join(workspace, OFFICE_FOLDER);
  try {
    if (fs.lstatSync(office, { throwIfNoEntry: false }) === undefined) {
      fs.mkdirSync(office, { recursive: true });
    }
    // Code could remove a link or a file, and make a folder of its own
    if (!fs.lstatSync(office).isDirectory()) {
      throw new UnprotectablePathError(
        `${OFFICE_FOLDER} is a link or a file: nothing runs in the sandbox until it is a real folder. Rename or remove it.`
      );
    }
  } catch (error) {
    if (error instanceof UnprotectablePathError) throw error;
    const { code, message } = error as NodeJS.ErrnoException;
    const told = `Nothing runs in the sandbox: ${OFFICE_FOLDER}, which protects what the office trusts, can't be made in ${workspace} (${message}). Give the daemon's user read and write access to that folder.`;
    // Code can take the permission away itself, so then checks fail
    throw code === 'EACCES' || code === 'EPERM'
      ? new UnprotectablePathError(told)
      : new Error(told);
  }
}

/** A worker's database: SQLite follows a link to one, and trusts what is there. */
const DATABASE = /(^|\/)\.ai-office\/[^/]*\.db[^/]*$/i;

/**
 * Make a folder in the workspace, step by step from the folder itself: code
 * in another sandbox could put a link in the place of one on the way.
 */
function makeFolder(workspace: string, rel: string): void {
  const flags =
    fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
  const byNumber = fs.existsSync('/proc/self/fd');
  let at = workspace;
  let open = fs.openSync(workspace, flags);
  try {
    for (const part of rel.split('/')) {
      at = path.join(at, part);
      const next = byNumber ? `/proc/self/fd/${open}/${part}` : at;
      try {
        fs.mkdirSync(next);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const inner = fs.openSync(next, flags);
      fs.closeSync(open);
      open = inner;
    }
  } finally {
    fs.closeSync(open);
  }
}

function refuseLink(rel: string): never {
  const instead =
    path.posix.basename(rel).toLowerCase() === '.git'
      ? 'Put a file named .git in its place, with the line `gitdir: ` and the path of the link; git takes that the same way.'
      : 'Put the folder itself in its place, or rename the link.';
  throw new UnprotectablePathError(
    `Nothing runs in the sandbox: ${rel} is a link, and the sandbox can't protect a link with that name. ${instead}`
  );
}

/**
 * Find the existing paths in `workspace` that match the fs-guard forbidden
 * patterns (the defaults plus `extraPatterns`). The sandbox mounts these
 * read-only or hidden, so code can't do there what the file tools refuse:
 * plant git hooks that later run on the host, read `.env` secrets or
 * corrupt the worker databases.
 *
 * What git goes by outside its own folder is read-only too, such as the folder
 * with the hooks; where that is a folder that isn't there yet, it is made.
 *
 * What a link with a hidden name leads to is hidden, also once the link is
 * gone, and a link named `.git`
 * or `.ai-office` is refused. Other links are skipped: inside the sandbox they
 * resolve against the sandbox filesystem, which only contains the workspace.
 */
export async function findProtectedPaths(
  workspace: string,
  extraPatterns: readonly string[] = [],
  signal?: AbortSignal
): Promise<ProtectedPath[]> {
  ensureOfficeFolder(workspace);
  const patterns = [...DEFAULT_FORBIDDEN_PATHS, ...extraPatterns];
  let found: ProtectedPath[] = [];
  let seen = 0;
  const locked = new Set<string>();
  const gits: Array<{ rel: string; mode: ProtectedPath['mode'] }> = [];
  /** What links with a hidden name lead to. */
  const toHide: HiddenLink[] = [];
  /** Links in the office folder with the name of a database. */
  const databases: string[] = [];
  /** Folders that git takes for a repository, without a `.git`. */
  const bare: string[] = [];
  /** Folders with husky's scripts. */
  const husky: string[] = [];
  let pathBytes = 0;

  const add = (
    rel: string,
    isDirectory: boolean,
    mode: ProtectedPath['mode']
  ) => {
    try {
      assertMountablePath(rel);
    } catch (error) {
      throw new UnprotectablePathError(
        `${(error as Error).message}. Rename or remove it.`
      );
    }
    found.push({ rel, isDirectory, mode });
    pathBytes += Buffer.byteLength(rel);
    if (found.length > MAX_MOUNTS || pathBytes > MAX_MOUNTED_PATH_BYTES) {
      throw new UnprotectablePathError(
        `Nothing runs in the sandbox: ${workspace} has too many files to protect, such as \`.env\` files and the folders above them, for the sandbox to start (at most ${MAX_MOUNTS}, with shorter paths where they are very long). Remove some of them, or move them out of the project.`
      );
    }
  };

  const mount = (
    rel: string,
    isDirectory: boolean,
    mode: ProtectedPath['mode']
  ) => {
    // A move of any folder above takes the path along, out of reach of the
    // next run's mounts. Not in the office folder: nothing moves in there,
    // and a mount onto itself would be writable.
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) {
      if (isOfficeFolder(parts[i - 1]!)) break;
      const above = parts.slice(0, i).join('/');
      if (!locked.has(above)) {
        locked.add(above);
        add(above, true, 'locked');
      }
    }
    add(rel, isDirectory, mode);
  };

  /** The mount that keeps code from changing a path. */
  const coverOf = (rel: string) =>
    found.find(
      p => p.mode !== 'locked' && (rel === p.rel || rel.startsWith(`${p.rel}/`))
    );

  /** Protect a path outside the order of the walk. */
  const mountLate = (rel: string, mode: ProtectedPath['mode']) => {
    const cover = coverOf(rel);
    if (found.some(p => p.rel === rel && p.mode === 'hidden')) return;
    // One that isn't there is as a project without `.git`
    if (!fs.existsSync(path.join(workspace, rel))) return;
    const isDirectory = fs.statSync(path.join(workspace, rel)).isDirectory();
    if (cover !== undefined) {
      // Hidden in a folder that is read-only: nothing moves in there
      const within = cover.rel !== rel && cover.mode === 'readonly';
      if (mode === 'hidden' && within) add(rel, isDirectory, mode);
      return;
    }
    const above = found.find(p => p.rel === rel);
    if (above === undefined) {
      mount(rel, isDirectory, mode);
      return;
    }
    above.mode = mode;
    // A folder mounted onto itself in there would be writable again
    found = found.filter(
      p =>
        !p.rel.startsWith(`${rel}/`) ||
        (mode === 'readonly' && p.mode !== 'locked')
    );
  };

  /**
   * No engine can mount over a link itself, only over what it leads to. For
   * one that should be hidden that is enough: code can put a file of its own
   * in the link's place, as it can where there is none. One that should be
   * read-only is refused, but not in the office folder: that is mounted as a
   * whole, and the office follows no link to what it trusts.
   */
  const link = (rel: string, inOffice: boolean) => {
    const name = path.posix.basename(rel);
    if (!inOffice && (name.toLowerCase() === '.git' || isOfficeFolder(name))) {
      refuseLink(rel);
    }
    const hit = patterns.filter(p => matchesForbidden(rel, p));
    const pattern = hit.find(p => !isReadOnlyPattern(p));
    if (pattern === undefined) return;
    if (DATABASE.test(rel)) {
      databases.push(rel);
      return;
    }
    try {
      const real = fs.realpathSync(path.join(workspace, rel));
      // The sandbox has nothing from outside the project
      if (real !== workspace && isInFolder(workspace, real)) {
        const target = path.relative(workspace, real);
        toHide.push({
          link: rel,
          pattern,
          target: target.split(path.sep).join('/'),
        });
      }
    } catch {
      // It leads nowhere
    }
  };

  /**
   * Hide a folder that can't be looked through: code could take the right to
   * read it away, and open the files in it by name in its next run.
   */
  const unreadable = (relDir: string, error: NodeJS.ErrnoException) => {
    // Removed since the folder above it was read
    if (error.code === 'ENOENT') return;
    if (relDir === '') {
      throw new UnprotectablePathError(
        `Nothing runs in the sandbox: the project folder can't be read, so what to protect in it can't be found (${error.message}). Make it readable again, e.g. with \`chmod u+rwx\`.`
      );
    }
    // The office folder is mounted already; nothing goes on the same place
    const mounted = found.find(p => p.rel === relDir);
    if (mounted !== undefined) mounted.mode = 'hidden';
    else mount(relDir, true, 'hidden');
  };

  // One folder at a time, so that the order of the result is fixed: mounts go
  // over each other.
  const walk = async (dir: string, relDir: string) => {
    signal?.throwIfAborted();
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      unreadable(relDir, error as NodeJS.ErrnoException);
      return;
    }
    if (entries.some(e => e.name === 'HEAD') && isBareRepository(dir)) {
      bare.push(relDir);
    }
    for (const entry of entries) {
      if (++seen % ENTRIES_PER_TURN === 0) {
        await nextTurn();
        signal?.throwIfAborted();
      }
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      // Without case, as the patterns: a drive may not tell the names apart
      const inOffice = relDir.split('/').some(isOfficeFolder);
      if (entry.isSymbolicLink()) {
        link(rel, inOffice);
        continue;
      }
      const isDirectory = entry.isDirectory();
      const hit = patterns.filter(p => matchesForbidden(rel, p));
      // Hidden wins when a path matches both kinds of pattern.
      const hidden = hit.some(p => !isReadOnlyPattern(p));
      // Also in a subfolder, which may become a project of its own
      const officeItself =
        isDirectory && !inOffice && isOfficeFolder(entry.name);
      // What is only read-only in the office folder is that by the folder
      const readonly =
        !hidden && (officeItself || (hit.length > 0 && !inOffice));
      if (hidden || readonly) {
        // Before what is in it, so that those mounts go over this one
        const mode = hidden ? 'hidden' : 'readonly';
        mount(rel, isDirectory, mode);
        if (entry.name.toLowerCase() === '.git') gits.push({ rel, mode });
        // Everything below is covered by this mount, but the office folder
        // has files to hide
        if (hidden || !officeItself) continue;
      }
      if (isDirectory && entry.name === HUSKY) husky.push(rel);
      if (isDirectory && !SKIPPED_DIRS.has(entry.name)) {
        await walk(path.join(dir, entry.name), rel);
      }
    }
  };

  const relOf = (target: string) =>
    path.relative(workspace, target).split(path.sep).join('/');

  /**
   * Make a place read-only that isn't found by its name.
   * @param from What leads to it
   * @param folder Whether an empty folder is as good as none
   */
  const protect = (
    { path: target, links }: GitPlace,
    from: string,
    folder: boolean,
    mode: ProtectedPath['mode'] = 'readonly'
  ) => {
    const source = isInFolder(workspace, from) ? relOf(from) : from;
    const through = links.find(
      link => isInFolder(workspace, link) && coverOf(relOf(link)) === undefined
    );
    if (through !== undefined) {
      throw new UnprotectablePathError(
        `Nothing runs in the sandbox: ${source} leads through ${relOf(through)}, which is a link and can't be protected. Give the path without the link in ${source}.`
      );
    }
    if (!isInFolder(workspace, target)) return;
    const rel = relOf(target);
    if (rel === '') {
      throw new UnprotectablePathError(
        `Nothing runs in the sandbox: ${source} leads to the project folder itself, and that can't be made read-only. Put what belongs there in a folder of its own, and let ${source} lead to that.`
      );
    }
    if (coverOf(rel) === undefined && !fs.existsSync(target)) {
      if (!folder) {
        throw new UnprotectablePathError(
          `Nothing runs in the sandbox: ${source} leads to ${rel}, which isn't there, so code could make it. Put the file back, or take it out of ${source}.`
        );
      }
      try {
        makeFolder(workspace, rel);
      } catch (error) {
        throw new UnprotectablePathError(
          `Nothing runs in the sandbox: ${source} leads to ${rel}, which isn't there and can't be made (${(error as Error).message}). Make that folder, or take it out of ${source}.`
        );
      }
    }
    mountLate(rel, mode);
  };

  /** The git folders of a repository, and what git goes by besides those. */
  const protectRepository = (
    { work, places }: Repository,
    mode: ProtectedPath['mode'] = 'readonly'
  ) => {
    const git = path.join(work, '.git');
    for (const place of places) {
      // Mounted by the walk
      if (place.path === git) continue;
      if (
        place.path !== work &&
        isInFolder(workspace, place.path) &&
        isInFolder(place.path, git)
      ) {
        const inProject = relOf(place.path);
        throw new UnprotectablePathError(
          `Nothing runs in the sandbox: the git folder that ${relOf(git)} uses is ${inProject === '' ? 'the project folder' : inProject}, with the work itself in it, so it can't be made read-only. Move what is git's to a folder beside the work, such as .bare, and run \`git worktree repair\` there with the path of each worktree.`
        );
      }
      protect(place, git, true, mode);
    }
    const uses: GitUse[] = gitUses(work, places);
    for (const use of uses) protect(use, use.from, use.folder);
  };

  const above = repositoriesAbove(workspace);
  const partOf = gitFolderWith(workspace, above);
  if (partOf !== undefined) {
    throw new UnprotectablePathError(
      `Nothing runs in the sandbox: the project folder is a part of the git folder ${partOf}, where git keeps what it runs and its settings. Move the project out of it.`
    );
  }

  await walk(workspace, '');
  // Before code can remove the links. What is hidden by its own name stays so
  const byName = (rel: string) =>
    DEFAULT_FORBIDDEN_PATHS.some(
      p => !isReadOnlyPattern(p) && matchesForbidden(rel, p)
    );
  let remembered: HiddenLink[];
  try {
    remembered = rememberHiddenLinks(
      workspace,
      toHide.filter(({ target }) => !byName(target))
    );
  } catch (error) {
    throw new UnprotectablePathError(
      `Nothing runs in the sandbox: ${(error as Error).message}`
    );
  }
  for (const { pattern, target } of [...toHide, ...remembered]) {
    if (!patterns.includes(pattern)) continue;
    let real: string;
    try {
      real = fs.realpathSync(path.join(workspace, target));
    } catch {
      // Not there now
      continue;
    }
    if (real !== workspace && isInFolder(workspace, real)) {
      mountLate(relOf(real), 'hidden');
    }
  }
  for (const rel of databases) {
    const link = path.join(workspace, rel);
    const { path: database, links } = followPath(
      path.dirname(link),
      path.basename(link)
    );
    // SQLite makes files beside it and removes them, and takes over what it
    // finds in them: so the folder, also for those that aren't there
    const folder = path.dirname(database);
    protect({ path: folder, links }, link, true);
    if (!isInFolder(workspace, folder)) continue;
    if (coverOf(relOf(folder))?.mode === 'hidden') continue;
    const name = path.basename(database);
    for (const beside of fs.readdirSync(folder)) {
      if (beside === name || beside.startsWith(`${name}-`)) {
        mountLate(relOf(path.join(folder, beside)), 'hidden');
      }
    }
  }
  for (const rel of husky) mountLate(rel, 'readonly');
  for (const rel of bare.filter(rel => rel !== '')) {
    const work = path.join(workspace, rel);
    protectRepository({ work, places: [{ path: work, links: [] }] });
  }
  for (const { rel, mode } of gits) {
    const git = path.join(workspace, rel);
    const work = path.dirname(git);
    const places = gitPlaces(work, path.basename(git));
    protectRepository({ work, places }, mode);
  }
  if (bare.includes('')) {
    throw new UnprotectablePathError(
      'Nothing runs in the sandbox: the project folder has the files of a git repository in it (HEAD, objects, refs), and git runs what its settings there say. Remove them, or move them to a folder of their own.'
    );
  }
  for (const repository of above) protectRepository(repository);
  return found;
}

/**
 * Variables for a sandbox with these mounts. Husky fails an `npm install`
 * when it can't write its folder, unless it is told to leave it.
 */
export function envFor(
  paths: readonly ProtectedPath[]
): Record<string, string> {
  const husky = paths.some(
    p => p.mode !== 'locked' && path.posix.basename(p.rel) === HUSKY
  );
  return husky ? { HUSKY: '0' } : {};
}
