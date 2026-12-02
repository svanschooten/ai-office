import * as path from 'path';
import { ProjectManifest, readManifest } from '@ai-office/core/project-document';

export interface ProjectFolder {
  id: string;
  root: string;
}

/**
 * The project a folder belongs to: the nearest folder upwards whose
 * `.ai-office` holds `project.json`. `.ai-office` folders without one, such
 * as the office home `~/.ai-office`, are skipped.
 */
export async function findProject(
  start: string
): Promise<ProjectFolder | undefined> {
  let current = path.resolve(start);
  for (;;) {
    const manifest: ProjectManifest | undefined = await readManifest(current);
    if (manifest !== undefined) return { id: manifest.id, root: current };
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}
