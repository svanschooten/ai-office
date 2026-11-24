import * as path from 'path';
import { promises as fs } from 'fs';
import { readManifest } from '../core/project-document';

export function getProjectRoot(): string {
  return process.cwd();
}

/**
 * The project the current folder belongs to: the nearest folder upwards
 * whose `.ai-office` holds `project.json` (or, for projects created before
 * it existed, a `project.md` with an `ID:` line). `.ai-office` folders
 * without either, such as the office home `~/.ai-office`, are skipped.
 */
export async function getProjectIdFromCwd(
  startPath: string = process.cwd()
): Promise<string | null> {
  let current = path.resolve(startPath);
  for (;;) {
    const id = await getProjectIdFromRoot(current);
    if (id) return id;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

async function getProjectIdFromRoot(root: string): Promise<string | null> {
  const manifest = await readManifest(root);
  if (manifest) return manifest.id;
  const content = await fs
    .readFile(path.join(root, '.ai-office', 'project.md'), 'utf8')
    .catch(() => undefined);
  const id = content?.match(/^ID: (.*)/m)?.[1]?.trim();
  return id !== undefined && id !== '' ? id : null;
}
