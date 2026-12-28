/**
 * Notices when a file that a check runs, such as `check.js` of `node
 * check.js`, is changed during a project: what the check says may mean
 * nothing then. It only tells; the change can be what the project is for.
 */

import { createHash } from 'crypto';
import type { CheckDefinition } from '@svanschooten/ai-office-core/checks';
import {
  readBytesGuarded,
  resolveInside,
} from '@svanschooten/ai-office-core/fs-guard';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../store/office-database';

/** What a check ran when the office first saw it. */
interface Known {
  command: string;
  /** The hash of each file its command names, by path. */
  files: Record<string, string>;
}

export class CheckScripts {
  constructor(private readonly database: Pick<OfficeDatabase, 'state'>) {}

  /**
   * The files a check runs that are not as they were when the office first
   * saw it. A file that wasn't there then is the team's own, and left out.
   */
  async changed(project: Project, check: CheckDefinition): Promise<string[]> {
    const { state } = this.database;
    const key = `check-files:${project.id}:${check.id}`;
    const stored = await state.get(key);
    const known =
      stored === undefined ? undefined : (JSON.parse(stored) as Known);
    // The user gave it another command: what that runs is new to us
    if (known?.command !== check.command) {
      const files = filesOf(project.rootDirectory, check.command);
      await state.set(key, JSON.stringify({ command: check.command, files }));
      return [];
    }
    return Object.entries(known.files)
      .filter(([file, was]) => hashOf(project.rootDirectory, file) !== was)
      .map(([file]) => file);
  }
}

/** The files of the project that a command names, with their hashes. */
function filesOf(root: string, command: string): Record<string, string> {
  const words = new Set(command.split(/[\s;|&()<>"'`=]+/));
  const files: Record<string, string> = {};
  for (const word of words) {
    // Packages are installed again and again
    if (word === '' || /(^|\/)node_modules\//.test(word)) continue;
    const hash = hashOf(root, word);
    if (hash !== undefined) files[word] = hash;
  }
  return files;
}

/** Unset for what is no file of the project, or is gone. */
function hashOf(root: string, file: string): string | undefined {
  try {
    const real = resolveInside(root, file, { mustExist: true });
    const bytes = readBytesGuarded(root, real, undefined);
    return createHash('sha256').update(bytes).digest('hex');
  } catch {
    return undefined;
  }
}
