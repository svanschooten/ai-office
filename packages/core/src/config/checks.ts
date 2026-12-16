/** A project's checks: `<project>/.ai-office/checks.yaml`. */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { readFileGuarded } from '../fs-guard';
import { ConfigurationError } from '../errors';
import type { CheckDefinition } from '../checks';
import { ChecksFileSchema, formatZodErrors } from './schemas';

/** Relative to the project folder. */
export const CHECKS_FILE = '.ai-office/checks.yaml';

/**
 * The checks a project defines, or none without the file. Throws when the
 * file can't be used; a link is refused, as it can point anywhere.
 */
export function loadProjectChecks(projectRoot: string): CheckDefinition[] {
  const file = path.join(projectRoot, CHECKS_FILE);
  if (fs.lstatSync(file, { throwIfNoEntry: false }) === undefined) return [];
  try {
    const parsed: unknown = yaml.parse(
      readFileGuarded(projectRoot, file, undefined)
    );
    // Only comments: nothing is defined yet
    if (parsed === null || parsed === undefined) return [];
    const result = ChecksFileSchema.safeParse(parsed);
    if (!result.success) throw new Error(formatZodErrors(result.error));
    return result.data.checks ?? [];
  } catch (error) {
    throw new ConfigurationError(
      `Invalid checks in ${file}\n${error instanceof Error ? error.message : String(error)}`
    );
  }
}
