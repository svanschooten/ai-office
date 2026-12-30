/** Which positions, and workers hired from them, open the sandbox's network. */
import * as fs from 'node:fs';
import type { PositionConfig } from '@svanschooten/ai-office-core/config';
import {
  opensNetwork,
  type OpenNetwork,
} from '@svanschooten/ai-office-core/config/positions';
import type { TemplateRegistry } from '@svanschooten/ai-office-core/config/template-registry';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { projectTemplatesDir } from '@svanschooten/ai-office-core/config/template-registry';
import type { OfficeDatabase } from '../store/office-database';

export interface NetworkUsers {
  found: { name: string; network: OpenNetwork }[];
  /** Projects whose positions could not be read, with why. */
  unreadable: string[];
}

/**
 * Positions that open the network themselves, and workers hired from a version
 * that did.
 */
export async function networkUsers(
  positions: Pick<TemplateRegistry, 'templates'>,
  database: OfficeDatabase | undefined
): Promise<NetworkUsers> {
  const found: NetworkUsers['found'] = [];
  const add = (name: string, config: PositionConfig) => {
    const network = opensNetwork(config);
    if (network !== undefined) found.push({ name, network });
  };
  for (const { config } of positions.templates()) add(config.id, config);
  const unreadable: string[] = [];
  // An office still on an old database has no projects or workers to read
  const projects = await database?.projects.list().catch(() => []);
  for (const project of projects ?? []) {
    const root = project.rootDirectory;
    if (project.status === 'archived' || root === '') continue;
    const name = project.name ?? project.id;
    try {
      // Read here too: the running daemon remembers a folder it could not
      // read as empty
      listIfThere(projectTemplatesDir(root));
      for (const { level, config } of positions.templates(root)) {
        if (level === 'project') add(`${config.id} (project ${name})`, config);
      }
    } catch (error) {
      unreadable.push(`${name} (${errorMessage(error)})`);
    }
  }
  const workers = await database?.workers.listActive().catch(() => []);
  for (const { config } of workers ?? []) {
    if (config.template_version === undefined) continue;
    const pinned = await database?.templateVersions
      .get(config.template_version)
      .catch(() => undefined);
    if (pinned !== undefined) {
      add(`worker ${config.name} (${config.position})`, pinned);
    }
  }
  return { found, unreadable };
}

/** The names in a folder, if there is one; throws if it can't be read. */
function listIfThere(folder: string): string[] {
  try {
    return fs.readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
