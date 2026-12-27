import { stat } from 'fs/promises';
import * as path from 'path';
import {
  ACTIVE_PROJECT_STATES,
  type ProjectState,
} from '@svanschooten/ai-office-core/lifecycle';
import {
  ProjectManifest,
  readManifest,
} from '@svanschooten/ai-office-core/project-document';
import { ApiClient, ApiRequestError, Project } from './api/client';
import { UsageError } from './errors';
import { printable } from './format';

export interface ProjectFolder {
  id: string;
  root: string;
}

/**
 * The folders from `start` upwards whose `.ai-office` holds `project.json`,
 * nearest first. `.ai-office` folders without one, such as the office home
 * `~/.ai-office`, are skipped.
 */
export async function* projectFolders(
  start: string
): AsyncGenerator<ProjectFolder> {
  let current = path.resolve(start);
  for (;;) {
    const manifest: ProjectManifest | undefined = await readManifest(current);
    if (manifest !== undefined) yield { id: manifest.id, root: current };
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

/** The ids a manifest may hold: others are not sent on, or shown. */
const PROJECT_ID = /^[\w-]{1,64}$/;

/**
 * What the file system knows a folder by, however it is spelled or reached;
 * undefined when there is nothing there.
 */
async function identity(folder: string): Promise<string | undefined> {
  try {
    const { dev, ino } = await stat(folder, { bigint: true });
    return `${dev}:${ino}`;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw error;
  }
}

/**
 * How the folder the office records for a project compares with `here`:
 * `missing` when this machine has no such folder.
 */
export async function compareFolder(
  recorded: string,
  here: string
): Promise<'same' | 'other' | 'missing'> {
  const first = await identity(recorded);
  if (first === undefined) return 'missing';
  return first === (await identity(here)) ? 'same' : 'other';
}

/** How a user tells the office that a project's folder has moved. */
export const moveHint = (id: string, status: ProjectState, folder: string) =>
  `${(ACTIVE_PROJECT_STATES as readonly string[]).includes(status) ? `pause it (ai-office project pause ${id}), then ` : ''}send PATCH /api/v1/projects/${id} with {"rootDirectory": ${JSON.stringify(printable(folder))}} (the CLI has no command for it)`;

export interface FolderProject {
  found?: ProjectFolder | undefined;
  /** One line for each manifest that was passed over, saying why. */
  unused: string[];
}

/**
 * The project of a folder. Anything that can write below a project can leave
 * a manifest there naming another one, so a daemon on this machine is asked:
 * only the folder of the project it names is believed. A remote daemon's
 * folders can't be compared with ours, so there the nearest one counts.
 *
 * A manifest that can't be checked ends the search with an error: it may be
 * true, and the project further up is then not the one that was meant.
 */
export async function findProject(
  start: string,
  client: () => ApiClient
): Promise<FolderProject> {
  const result: FolderProject = { unused: [] };
  for await (const claim of projectFolders(start)) {
    const file = printable(path.join(claim.root, '.ai-office', 'project.json'));
    const skip = (why: string) =>
      result.unused.push(`Not using ${file}: ${why}.`);
    if (!PROJECT_ID.test(claim.id)) {
      skip('it holds no project id');
      continue;
    }
    if (!client().isLocal) return { ...result, found: claim };

    const unchecked = (why: string) =>
      [
        ...result.unused,
        `The project of ${printable(claim.root)} could not be checked: ${why}. Name one with --project.`,
      ].join('\n');
    let project: Project;
    try {
      project = await client().getProjectsById(claim.id);
    } catch (error) {
      if (!(error instanceof ApiRequestError)) throw error;
      if (error.status === 404) {
        skip(`the office has no project ${claim.id}`);
        continue;
      }
      if (error.status !== 403) throw error;
      // What the daemon refused keeps its exit code
      throw new ApiRequestError(
        unchecked(error.message),
        error.status,
        error.code
      );
    }
    const folder = project.rootDirectory;
    const compared =
      folder === undefined
        ? 'other'
        : await compareFolder(folder, claim.root).catch((error: Error) => {
            throw new UsageError(unchecked(printable(error.message)));
          });
    if (compared === 'same') return { ...result, found: claim };
    // Only a folder that is gone can have moved here: else this is a copy,
    // or a file that was planted
    const moved =
      compared === 'missing'
        ? `. If that folder was moved here, ${moveHint(claim.id, project.status, claim.root)}`
        : '';
    skip(
      `it names project ${claim.id}, whose folder is ${printable(folder ?? 'not set')}${moved}`
    );
  }
  return result;
}
