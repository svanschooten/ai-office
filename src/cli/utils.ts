import * as path from 'path';
import * as fs from 'fs';

export function getProjectRoot(): string {
  return process.cwd();
}

function findAIOfficeProjectRoot(
  startPath: string = process.cwd()
): string | null {
  let currentPath = path.resolve(startPath);

  while (currentPath !== path.parse(currentPath).root) {
    const aiOfficeDir = path.join(currentPath, '.ai-office');
    if (fs.existsSync(aiOfficeDir) && fs.statSync(aiOfficeDir).isDirectory()) {
      return currentPath;
    }
    currentPath = path.dirname(currentPath);
  }

  return null;
}

function getProjectIdFromRoot(projectRoot: string): string | null {
  // project.json is the machine-readable source; project.md is a fallback
  // for projects created before it existed.
  try {
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(projectRoot, '.ai-office', 'project.json'),
        'utf8'
      )
    ) as { id?: unknown };
    if (typeof manifest.id === 'string') return manifest.id;
  } catch {
    // Fall through to project.md.
  }
  const projectMdPath = path.join(projectRoot, '.ai-office', 'project.md');
  if (fs.existsSync(projectMdPath)) {
    const content = fs.readFileSync(projectMdPath, 'utf8');
    const match = content.match(/^ID: (.*)/m);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return null;
}

export function getProjectIdFromCwd(): string | null {
  const root = findAIOfficeProjectRoot();
  if (root) {
    return getProjectIdFromRoot(root);
  }
  return null;
}
