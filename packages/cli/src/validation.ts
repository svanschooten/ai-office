/** What `position validate` and `playbook validate` share. */
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import { EXIT } from './errors';

/** The paths, with a folder replaced by the files in it that match. */
export function collectFiles(
  cwd: string,
  paths: readonly string[],
  matches: (name: string) => boolean
): string[] {
  return paths.flatMap(given => {
    const target = path.resolve(cwd, given);
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      return fs
        .readdirSync(target)
        .filter(matches)
        .sort()
        .map(name => path.join(target, name));
    }
    return [target];
  });
}

export interface Validation {
  file: string;
  ok: boolean;
  error?: string | undefined;
  warnings?: readonly string[] | undefined;
}

/** The outcome of each file; `noun` is what they are, in the plural. */
export function validationReport(results: readonly Validation[], noun: string) {
  const failed = results.filter(r => !r.ok).length;
  return {
    data: results,
    text: [
      ...results.flatMap(r =>
        r.ok
          ? [
              `${chalk.green('OK  ')} ${r.file}`,
              ...(r.warnings ?? []).map(w => chalk.yellow(`     ${w}`)),
            ]
          : [
              `${chalk.red('FAIL')} ${r.file}`,
              chalk.red(`     ${r.error ?? ''}`),
            ]
      ),
      '',
      failed === 0
        ? chalk.green(`All ${results.length} ${noun} are valid.`)
        : chalk.red(`${failed} of ${results.length} ${noun} are invalid.`),
    ],
    exitCode: failed === 0 ? EXIT.ok : EXIT.usage,
  };
}
