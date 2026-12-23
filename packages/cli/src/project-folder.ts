import { realpath } from 'fs/promises';
import * as path from 'path';
import {
  ProjectManifest,
  readManifest,
} from '@ai-office/core/project-document';
import { ApiClient, ApiRequestError, Project } from './api/client';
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

/** Whether two paths are one folder, whatever links lead there. */
export async function sameFolder(a: string, b: string): Promise<boolean> {
  const real = (folder: string) => realpath(folder).catch(() => undefined);
  const first = await real(a);
  return first !== undefined && first === (await real(b));
}

/** How a user tells the office that a project's folder has moved. */
export const moveHint = (id: string, folder: string) =>
  `send PATCH /api/v1/projects/${id} with {"rootDirectory": ${JSON.stringify(printable(folder))}} (the CLI has no command for it)`;

export interface FolderProject {
  found?: ProjectFolder | undefined;
  /** One line for each manifest that was passed over, saying why. */
  unused: string[];
  /** Set when the daemon did not let a manifest be checked. */
  refused?: ApiRequestError | undefined;
}

/**
 * The project of a folder. Anything that can write below a project can leave
 * a manifest there naming another one, so a daemon on this machine is asked:
 * only the folder of the project it names is believed. A remote daemon's
 * folders can't be compared with ours, so there the nearest one counts.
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
    // No id of the office's: not to be sent on, or shown as it is
    if (claim.id === '' || claim.id !== printable(claim.id)) {
      skip('it holds no project id');
      continue;
    }
    if (!client().isLocal) return { ...result, found: claim };

    let project: Project | undefined;
    try {
      project = await client().getProjectsById(claim.id);
    } catch (error) {
      if (!(error instanceof ApiRequestError)) throw error;
      if (error.status === 403) {
        result.refused = error;
        skip(`it could not be checked. ${error.message}`);
        continue;
      }
      if (error.status !== 404) throw error;
    }
    // An id such as `.` reaches another route, which answers something else
    if (project?.id !== claim.id) {
      skip(`the office has no project ${claim.id}`);
      continue;
    }
    const folder = project.rootDirectory;
    if (folder !== undefined && (await sameFolder(folder, claim.root))) {
      return { ...result, found: claim };
    }
    skip(
      `it names project ${claim.id}, whose folder is ${printable(folder ?? 'not set')}. If that folder was moved here, ${moveHint(claim.id, claim.root)}`
    );
  }
  return result;
}
