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

/** Folders read at the same time: one by one takes more than twice as long. */
const PARALLEL_READS = 8;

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

/** Create the guarded paths of a project workspace that are missing. */
function ensureGuardedPaths(workspace: string): void {
  // Only a project root has the office folder
  if (!fs.existsSync(path.join(workspace, '.ai-office'))) return;
  for (const folder of GUARDED_FOLDERS) {
    const full = path.join(workspace, folder);
    const parent = fs.lstatSync(path.dirname(full), { throwIfNoEntry: false });
    if (parent?.isDirectory() !== true) continue;
    fs.mkdirSync(full, { recursive: true });
  }
  const office = fs.lstatSync(path.join(workspace, '.ai-office'));
  if (!office.isDirectory()) return;
  for (const [file, content] of GUARDED_FILES) {
    try {
      // Only when nothing is there, not even a dangling link
      fs.writeFileSync(path.join(workspace, file), content, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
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
  extraPatterns: readonly string[] = []
): Promise<ProtectedPath[]> {
  ensureGuardedPaths(workspace);
  const patterns = [
    ...DEFAULT_FORBIDDEN_PATHS,
    ...OFFICE_WRITTEN_PATHS,
    ...extraPatterns,
  ];
  // What a folder holds, in the order its entries are listed
  interface Folder {
    rel: string;
    items: (ProtectedPath | Folder)[];
  }
  let matched = 0;

  const read = async (folder: Folder) => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(path.join(workspace, folder.rel), {
        withFileTypes: true,
      });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++matched % ENTRIES_PER_TURN === 0) await nextTurn();
      if (entry.isSymbolicLink()) {
        continue;
      }
      const rel =
        folder.rel === '' ? entry.name : `${folder.rel}/${entry.name}`;
      const isDirectory = entry.isDirectory();
      const hit = patterns.filter(p => matchesForbidden(rel, p));
      if (hit.length > 0) {
        try {
          assertMountablePath(rel);
        } catch (error) {
          throw new UnprotectablePathError((error as Error).message);
        }
        // Hidden wins when a path matches both kinds of pattern.
        const mode = hit.every(isReadOnlyPattern) ? 'readonly' : 'hidden';
        folder.items.push({ rel, isDirectory, mode });
        continue; // Everything below is covered by this mount.
      }
      if (rel === OFFICE_FOLDER && isDirectory) {
        // Before what is in it, so that those mounts go over this one
        folder.items.push({ rel, isDirectory, mode: 'pinned' });
      }
      if (isDirectory && !SKIPPED_DIRS.has(entry.name)) {
        const below: Folder = { rel, items: [] };
        folder.items.push(below);
        queue.push(below);
      }
    }
  };

  const root: Folder = { rel: '', items: [] };
  const queue = [root];
  while (queue.length > 0) {
    await Promise.all(queue.splice(0, PARALLEL_READS).map(read));
  }

  // Put together afterwards, so the order doesn't depend on which read
  // finished first: mounts go over each other.
  const inOrder = (folder: Folder): ProtectedPath[] =>
    folder.items.flatMap(item => ('items' in item ? inOrder(item) : [item]));
  return inOrder(root);
}
