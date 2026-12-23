import * as fs from 'node:fs';
import * as path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  DEFAULT_FORBIDDEN_PATHS,
  matchesForbidden,
  OFFICE_WRITTEN_PATHS,
} from '@ai-office/core/fs-guard';
import { CHECKS_FILE } from '@ai-office/core/config/checks';
import { assertMountablePath, UnprotectablePathError } from './types';

/**
 * A path inside the workspace that the sandbox must not change.
 * - `readonly`: visible but not writable (the git folder, so `git status`
 *   and `git log` still work but hooks and config can't be planted, and the
 *   project doc, which only `manage_project_doc` may change, the manifest the
 *   CLI finds the project by, and the workers' notes, which only grow through
 *   `write_note`)
 * - `hidden`: replaced by an empty, unwritable file or folder
 * - `pinned`: changed as usual, but not renamed or removed: code could
 *   otherwise move the office folder aside, with all that is protected in
 *   it, and make up its own
 */
export interface ProtectedPath {
  /** Path relative to the workspace, with forward slashes. */
  rel: string;
  isDirectory: boolean;
  mode: 'readonly' | 'hidden' | 'pinned';
}

/** Holds what the office trusts: templates, checks, notes. */
const OFFICE_FOLDER = '.ai-office';

/** Folders that are not scanned for protected paths, for speed. */
const SKIPPED_DIRS = new Set(['node_modules']);

/** A large folder is matched in parts of this size, with other work between. */
const ENTRIES_PER_TURN = 500;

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

function isReadOnlyPattern(pattern: string): boolean {
  return READ_ONLY_PATTERNS.has(
    pattern.replace(/\\/g, '/').replace(/\/+$/, '')
  );
}

/**
 * Folders that must be protected before anything is in them: only paths that
 * exist are mounted read-only, so code could otherwise create one and plant
 * files the office trusts (a position template grants tools).
 */
const GUARDED_FOLDERS = [
  '.ai-office/positions',
  '.ai-office/playbooks',
  '.ai-office/notes',
];

/** What a project without checks gets, so that code can't make up its own. */
const NO_CHECKS_YET = `# Commands to run when a task is handed in, e.g.
#
# checks:
#   - id: tests
#     command: npm test
#
# See SCHEMAS.md, "Checks". Workers can't change this file.
`;

/**
 * Files that must exist to be mounted, with what a missing one gets. An empty
 * manifest names no project, so the CLI looks further up.
 */
const GUARDED_FILES = [
  [CHECKS_FILE, NO_CHECKS_YET],
  ['.ai-office/project.json', ''],
] as const;

/**
 * Make the office folder and the guarded paths in it, where they are missing.
 * Code runs in project folders only, and could otherwise make them itself,
 * e.g. after a `git clean` or a move to a new folder.
 */
function ensureGuardedPaths(workspace: string): void {
  try {
    const office = path.join(workspace, OFFICE_FOLDER);
    if (fs.lstatSync(office, { throwIfNoEntry: false }) === undefined) {
      fs.mkdirSync(office, { recursive: true });
    }
    // Code could remove a link or a file, and make a folder of its own
    if (!fs.lstatSync(office).isDirectory()) {
      throw new UnprotectablePathError(
        `${OFFICE_FOLDER} is a link or a file: nothing runs in the sandbox until it is a real folder. Rename or remove it.`
      );
    }
    for (const folder of GUARDED_FOLDERS) {
      fs.mkdirSync(path.join(workspace, folder), { recursive: true });
    }
    for (const [file, content] of GUARDED_FILES) {
      try {
        // Only when nothing is there, not even a dangling link
        fs.writeFileSync(path.join(workspace, file), content, { flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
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

/**
 * Find the existing paths in `workspace` that match the fs-guard forbidden
 * patterns (the defaults plus `extraPatterns`). The sandbox mounts these
 * read-only or hidden, so code can't do there what the file tools refuse:
 * plant git hooks that later run on the host, read `.env` secrets or
 * corrupt the worker databases.
 *
 * Symbolic links are skipped: inside the sandbox they resolve against the
 * sandbox filesystem, which only contains the workspace.
 */
export async function findProtectedPaths(
  workspace: string,
  extraPatterns: readonly string[] = [],
  signal?: AbortSignal
): Promise<ProtectedPath[]> {
  ensureGuardedPaths(workspace);
  const patterns = [
    ...DEFAULT_FORBIDDEN_PATHS,
    ...OFFICE_WRITTEN_PATHS,
    ...extraPatterns,
  ];
  const found: ProtectedPath[] = [];
  let seen = 0;

  // One folder at a time, so that the order of the result is fixed: mounts go
  // over each other.
  const walk = async (dir: string, relDir: string) => {
    signal?.throwIfAborted();
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++seen % ENTRIES_PER_TURN === 0) {
        await nextTurn();
        signal?.throwIfAborted();
      }
      if (entry.isSymbolicLink()) {
        continue;
      }
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      const isDirectory = entry.isDirectory();
      const hit = patterns.filter(p => matchesForbidden(rel, p));
      if (hit.length > 0) {
        try {
          assertMountablePath(rel);
        } catch (error) {
          throw new UnprotectablePathError(
            `${(error as Error).message}. Rename or remove it.`
          );
        }
        // Hidden wins when a path matches both kinds of pattern.
        const mode = hit.every(isReadOnlyPattern) ? 'readonly' : 'hidden';
        found.push({ rel, isDirectory, mode });
        continue; // Everything below is covered by this mount.
      }
      if (rel === OFFICE_FOLDER && isDirectory) {
        // Before what is in it, so that those mounts go over this one
        found.push({ rel, isDirectory, mode: 'pinned' });
      }
      if (isDirectory && !SKIPPED_DIRS.has(entry.name)) {
        await walk(path.join(dir, entry.name), rel);
      }
    }
  };

  await walk(workspace, '');
  return found;
}
