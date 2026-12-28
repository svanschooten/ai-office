/**
 * The folders a project can be put in: looking around within the allowed
 * workspace roots, and making a new one. The office's own is never shown.
 */
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import {
  ConflictError,
  errorMessage,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Project } from '@svanschooten/ai-office-core/types';
import {
  areNested,
  dataFolderClash,
  isInside,
  isOneOf,
  realpathLoose,
} from './data-folder';
import { isCaseInsensitive } from './folder-case';

/** The most folders one answer lists. */
export const MAX_FOLDERS = 500;

const GIT_TIMEOUT_MS = 10_000;

export interface FolderRoots {
  /** Allowed parent folders. Defaults to the user's home folder. */
  roots?: readonly string[] | undefined;
  /** Never shown, and never in or around a project. */
  denied: readonly string[];
}

export interface FolderProject {
  id: string;
  name?: string | undefined;
}

export interface Folder {
  path: string;
  /** The one above, where that may be looked at too. */
  parent: string | null;
  /** The workspace roots, to start from. */
  roots: string[];
  folders: { name: string; path: string; project?: FolderProject }[];
  truncated: boolean;
  /** Why no project can have this folder; undefined when one can. */
  refused?: string;
  /** The project that has it already. */
  project?: FolderProject;
  git: boolean;
  /** Undefined when it can't be told. */
  caseInsensitive?: boolean;
}

/** The real paths of the roots that exist. */
const existingRoots = ({ roots }: FolderRoots): string[] => [
  ...new Set(
    (roots && roots.length > 0 ? roots : [os.homedir()])
      .filter(root => fs.existsSync(root))
      .map(realpathLoose)
  ),
];

const mayShow = (real: string, roots: string[], denied: readonly string[]) =>
  roots.some(root => isInside(real, root)) &&
  dataFolderClash(real, denied) !== 'inside';

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** The real path of a folder the user may look at. */
function lookedAt(folder: string, at: FolderRoots): string {
  if (!path.isAbsolute(folder) || folder.includes('\0')) {
    throw new ValidationError('path', 'must be an absolute path');
  }
  const real = realpathLoose(folder);
  // Before whether it exists, which would tell of folders elsewhere
  if (!mayShow(real, existingRoots(at), at.denied)) {
    throw new ValidationError(
      'path',
      "is outside the allowed workspace roots (see workspace_roots in config.yaml), or in the office's own folder"
    );
  }
  return real;
}

const projectAt = (
  folder: string,
  projects: readonly Project[]
): FolderProject | undefined => {
  const found = projects.find(
    p => p.status !== 'archived' && p.rootDirectory === folder
  );
  return found === undefined ? undefined : { id: found.id, name: found.name };
};

function refusal(
  folder: string,
  denied: readonly string[],
  projects: readonly Project[]
): string | undefined {
  if (dataFolderClash(folder, denied) !== undefined) {
    return "It contains the office's own folder, with its keys and settings.";
  }
  const nested = projects.find(
    p =>
      p.status !== 'archived' &&
      p.rootDirectory !== '' &&
      // One around the office's folder is held back already
      dataFolderClash(p.rootDirectory, denied) === undefined &&
      areNested(folder, p.rootDirectory)
  );
  return nested === undefined
    ? undefined
    : `It and ${nested.rootDirectory}, the folder of project ${nested.name ?? nested.id}, lie one inside the other.`;
}

/** What is in a folder; without one, in the first root. */
export function listFolder(
  folder: string | undefined,
  at: FolderRoots,
  projects: readonly Project[]
): Folder {
  const roots = existingRoots(at);
  const [first] = roots;
  if (first === undefined) {
    throw new NotFoundError('Workspace root', (at.roots ?? []).join(', '));
  }
  const real = lookedAt(folder ?? first, at);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(real, { withFileTypes: true });
  } catch (error) {
    if (codeOf(error) === 'ENOENT') throw new NotFoundError('Folder', real);
    throw new ValidationError(
      'path',
      codeOf(error) === 'ENOTDIR'
        ? 'is not a folder'
        : `can't be read: ${errorMessage(error)}`
    );
  }
  const folders: Folder['folders'] = [];
  let truncated = false;
  const isDenied = isOneOf(at.denied);
  const named = entries
    .filter(e => !e.name.startsWith('.'))
    .filter(e => e.isDirectory() || e.isSymbolicLink())
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of named) {
    const { name } = entry;
    let target = path.join(real, name);
    if (entry.isSymbolicLink()) {
      try {
        // A link counts as the folder it leads to
        target = fs.realpathSync(target);
        if (!fs.statSync(target).isDirectory()) continue;
      } catch {
        continue;
      }
      if (!mayShow(target, roots, at.denied)) continue;
    } else if (isDenied(target)) {
      // This folder may be shown, so one in it may be too, unless it is the
      // office's own. All of mayShow takes seconds on a Windows drive in WSL
      continue;
    }
    if (folders.length === MAX_FOLDERS) {
      truncated = true;
      break;
    }
    const project = projectAt(target, projects);
    folders.push({ name, path: target, ...(project && { project }) });
  }
  const above = path.dirname(real);
  const refused = refusal(real, at.denied, projects);
  const project = projectAt(real, projects);
  const caseInsensitive = isCaseInsensitive(real);
  return {
    path: real,
    parent: above !== real && mayShow(above, roots, at.denied) ? above : null,
    roots,
    folders,
    truncated,
    ...(refused === undefined ? {} : { refused }),
    ...(project && { project }),
    git: fs.existsSync(path.join(real, '.git')),
    ...(caseInsensitive === undefined ? {} : { caseInsensitive }),
  };
}

/**
 * Make a folder in one that exists, as a git repository if asked. Without a
 * git that works the folder is made all the same: what it is then says so.
 */
export async function makeFolder(
  folder: string,
  git: boolean,
  at: FolderRoots
): Promise<string> {
  const real = lookedAt(folder, at);
  // As it was given: one that starts with a dot would not be shown again
  if (path.basename(real).startsWith('.')) {
    throw new ValidationError('path', 'may not start with a dot');
  }
  try {
    fs.mkdirSync(real);
  } catch (error) {
    if (codeOf(error) === 'EEXIST') {
      throw new ConflictError(`${real} exists already`);
    }
    if (codeOf(error) === 'ENOENT') {
      throw new NotFoundError('Folder', path.dirname(real));
    }
    throw new ValidationError('path', `can't be made: ${errorMessage(error)}`);
  }
  if (git) {
    // Not the daemon's whole environment, whose GIT_DIR would lead elsewhere
    const { PATH, HOME } = process.env;
    try {
      await promisify(execFile)('git', ['init', '--quiet', real], {
        env: { PATH, HOME },
        timeout: GIT_TIMEOUT_MS,
      });
    } catch (error) {
      Logger.warn(`Folders: git init failed in ${real}`, {
        error: errorMessage(error),
      });
    }
  }
  return real;
}
