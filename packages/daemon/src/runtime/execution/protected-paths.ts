import * as fs from 'node:fs';
import * as path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  DEFAULT_FORBIDDEN_PATHS,
  matchesForbidden,
} from '@svanschooten/ai-office-core/fs-guard';
import { assertMountablePath, UnprotectablePathError } from './types';

/**
 * A path inside the workspace that the sandbox must not change.
 * - `readonly`: visible but not writable (the git folder, so `git status`
 *   and `git log` still work but hooks and config can't be planted, and the
 *   office folder)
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

/** Git's own files that name a folder hold one path. */
const MAX_GIT_FILE_BYTES = 64 * 1024;
const MAX_LINKS = 40;
const SEPARATOR = path.sep === '/' ? '/' : /[\\/]/;

/** Patterns whose matches stay readable (but not writable) in the sandbox. */
const READ_ONLY_PATTERNS = new Set([
  '.git',
  '.ai-office/project.md',
  '.ai-office/project.json',
  '.ai-office/positions',
  '.ai-office/playbooks',
  '.ai-office/notes',
  '.ai-office/checks.yaml',
]);

function isOfficeFolder(name: string): boolean {
  return name.toLowerCase() === OFFICE_FOLDER;
}

function isReadOnlyPattern(pattern: string): boolean {
  return READ_ONLY_PATTERNS.has(
    pattern
      .replace(/\\/g, '/')
      .replace(/^\*\*\/(?=\.ai-office\/)/, '')
      .replace(/\/+$/, '')
  );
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

function readSmallFile(file: string): string | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_GIT_FILE_BYTES) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    // Not there, or out of reach: git can't follow it either
    return undefined;
  }
}

function inside(folder: string, target: string): boolean {
  return target === folder || target.startsWith(`${folder}${path.sep}`);
}

/**
 * Where `target` leads, link by link, as only a path without links in the
 * project stays what it is during a run.
 */
function followPath(workspace: string, from: string, target: string): string {
  let at = path.isAbsolute(target) ? path.parse(target).root : from;
  const parts = target.split(SEPARATOR);
  for (let links = 0; parts.length > 0;) {
    const part = parts.shift()!;
    if (part === '' || part === '.') continue;
    if (part === '..') {
      at = path.dirname(at);
      continue;
    }
    const next = path.join(at, part);
    let link: string | undefined;
    try {
      link = fs.readlinkSync(next);
    } catch {
      // Not a link, or not there
    }
    if (link === undefined) {
      at = next;
      continue;
    }
    if (inside(workspace, next)) {
      throw new UnprotectablePathError(
        `Nothing runs in the sandbox: a .git file leads through ${path.relative(workspace, next)}, which is a link and can't be protected. Give the path without the link in the .git file.`
      );
    }
    if (++links > MAX_LINKS) return next;
    if (path.isAbsolute(link)) at = path.parse(link).root;
    parts.unshift(...link.split(SEPARATOR));
  }
  return at;
}

/**
 * The folders that git uses for the `.git` at `git`, besides that itself: a
 * file there names one, as for a worktree or a submodule, and `commondir` in
 * a git folder names the one with the hooks and settings.
 */
function gitFolders(workspace: string, git: string): string[] {
  const folders: string[] = [];
  let folder = git;
  const named = /^gitdir: ([^\r\n]+)/.exec(readSmallFile(git) ?? '')?.[1];
  if (named !== undefined) {
    folder = followPath(workspace, path.dirname(git), named);
    folders.push(folder);
  }
  const common = readSmallFile(path.join(folder, 'commondir'))?.trimEnd();
  if (common !== undefined && common !== '')
    folders.push(followPath(workspace, folder, common));
  return folders;
}

function refuseLink(rel: string): never {
  const instead =
    path.posix.basename(rel).toLowerCase() === '.git'
      ? 'Put a file named .git in its place, with the line `gitdir: ` and the path of the link; git takes that the same way.'
      : 'Put the file or folder itself in its place, or rename the link.';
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
 * No engine can mount over a link itself, only over what it leads to, so a
 * link with a protected name is refused. Other links are skipped: inside the
 * sandbox they resolve against the sandbox filesystem, which only contains the
 * workspace.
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

  /** Protect a path outside the order of the walk. */
  const mountLate = (rel: string, mode: ProtectedPath['mode']) => {
    const covered = found.some(
      p => p.mode !== 'locked' && (rel === p.rel || rel.startsWith(`${p.rel}/`))
    );
    // One that isn't there is as a project without `.git`
    const stat = fs.lstatSync(path.join(workspace, rel), {
      throwIfNoEntry: false,
    });
    if (covered || stat === undefined) return;
    const above = found.find(p => p.rel === rel);
    if (above === undefined) {
      mount(rel, stat.isDirectory(), mode);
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

  /** A link with a protected name; true for one that needs nothing. */
  const linkIsSafe = (rel: string, inOffice: boolean): boolean => {
    const hit = patterns.filter(p => matchesForbidden(rel, p));
    // Its name is safe in the office folder, and the office follows no link
    // to what it trusts. What should be hidden must not be in the project
    if (inOffice) {
      if (hit.every(isReadOnlyPattern)) return true;
      try {
        return !inside(workspace, fs.realpathSync(path.join(workspace, rel)));
      } catch {
        return false;
      }
    }
    return hit.length === 0 && !isOfficeFolder(path.posix.basename(rel));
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
    for (const entry of entries) {
      if (++seen % ENTRIES_PER_TURN === 0) {
        await nextTurn();
        signal?.throwIfAborted();
      }
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      // Without case, as the patterns: a drive may not tell the names apart
      const inOffice = relDir.split('/').some(isOfficeFolder);
      if (entry.isSymbolicLink()) {
        if (!linkIsSafe(rel, inOffice)) refuseLink(rel);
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
      if (isDirectory && !SKIPPED_DIRS.has(entry.name)) {
        await walk(path.join(dir, entry.name), rel);
      }
    }
  };

  await walk(workspace, '');
  for (const { rel, mode } of gits) {
    const git = path.join(workspace, rel);
    for (const folder of gitFolders(workspace, git)) {
      if (!inside(workspace, folder)) continue;
      const inProject = path.relative(workspace, folder);
      if (inside(folder, git)) {
        throw new UnprotectablePathError(
          `Nothing runs in the sandbox: the git folder that ${rel} uses is ${inProject === '' ? 'the project folder' : inProject}, with the work itself in it, so it can't be made read-only. Move what is git's to a folder beside the work, such as .bare, and run \`git worktree repair\` there with the path of each worktree.`
        );
      }
      mountLate(inProject.split(path.sep).join('/'), mode);
    }
  }
  return found;
}
