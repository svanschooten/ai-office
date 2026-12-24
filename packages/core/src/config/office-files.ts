/** The files in a project's folder that the office follows. */
import * as fs from 'fs';
import * as path from 'path';
import { CHECKS_FILE } from './checks';
import { isPlaybookFile, projectPlaybooksDir } from './playbooks';
import { isTemplateFile, projectTemplatesDir } from './template-registry';

export interface OfficeFile {
  /** Relative to the project folder, with forward slashes. */
  path: string;
  /** What it is, for the user. */
  kind: string;
}

/**
 * The position templates, playbooks and checks in `root`, valid or not: an
 * invalid one can be made valid later. A folder that can't be read is listed
 * itself.
 */
export function trustedOfficeFiles(root: string): OfficeFile[] {
  const relative = (file: string) =>
    path.relative(root, file).split(path.sep).join('/');

  const filesIn = (
    dir: string,
    counts: (name: string) => boolean,
    kind: string
  ): OfficeFile[] => {
    try {
      return fs
        .readdirSync(dir)
        .filter(counts)
        .sort()
        .map(name => ({ path: relative(path.join(dir, name)), kind }));
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') return [];
      return [{ path: relative(dir), kind: "folder that can't be read" }];
    }
  };

  const checks = path.join(root, CHECKS_FILE);
  return [
    ...filesIn(projectTemplatesDir(root), isTemplateFile, 'position template'),
    ...filesIn(projectPlaybooksDir(root), isPlaybookFile, 'playbook'),
    ...(isThere(checks) ? [{ path: CHECKS_FILE, kind: 'checks' }] : []),
  ];
}

/** Also for a link to nothing, and for what may not be looked at. */
function isThere(file: string): boolean {
  try {
    return fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOTDIR';
  }
}
