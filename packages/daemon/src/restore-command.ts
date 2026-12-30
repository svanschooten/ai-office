/**
 * `--restore` and the like: the daemon's program restores a backup while the
 * office is stopped (ADR-037), for `ai-office backup restore`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { officePaths } from '@svanschooten/ai-office-core/config';
import { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  ConflictError,
  errorMessage,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { resolvePath } from '@svanschooten/ai-office-core/paths';
import * as yaml from 'yaml';
import { isLoopbackAddress, validateRootDirectory } from './api/guards';
import { serverRisks } from './api/server-settings';
import { lockHome } from './home-lock';
import {
  planRestore,
  restoreBackup,
  undoRestore,
  type RestoreDeps,
} from './runtime/backup/restore';
import { risksOf } from './runtime/settings-guard';

const ACTIONS = ['--restore-plan', '--restore', '--undo-restore'] as const;

/** A file, or the name of a backup in the folder the settings name. */
function fileOf(given: string, home: string, configFile: string): string {
  if (/[\\/]/.test(given) || fs.existsSync(given)) return path.resolve(given);
  try {
    const { folder } = GlobalConfigSchema.parse(
      yaml.parse(fs.readFileSync(configFile, 'utf8'))
    ).backups;
    if (folder !== undefined)
      return path.join(resolvePath(folder, home), given);
  } catch {
    // Settings that don't load name no folder
  }
  return path.resolve(given);
}

const actionIn = (args: string[]) => ACTIONS.find(name => args.includes(name));

/** Whether the daemon's program was asked for this, and not for an office. */
export const asksRestore = (args: string[]) => actionIn(args) !== undefined;

/** What was done, to show as JSON. */
export async function restoreCommand(
  args: string[],
  home: string
): Promise<object> {
  const action = actionIn(args)!;
  const paths = officePaths(home);
  const deps: RestoreDeps = {
    paths,
    isLoopback: isLoopbackAddress,
    risks: (was, is) => [
      ...risksOf(was, is, home),
      ...serverRisks(was.server, is.server),
    ],
    refuses: (folder, { workspace_roots: roots, log_directory, backups }) => {
      const inHome = (setting: string) => resolvePath(setting, home);
      try {
        validateRootDirectory(folder, {
          roots: roots?.map(inHome),
          denied: [
            home,
            paths.configDir,
            paths.logsDir,
            inHome(log_directory),
            ...(backups.folder === undefined ? [] : [inHome(backups.folder)]),
          ],
        });
        return undefined;
      } catch (error) {
        return errorMessage(error).replace(/^rootDirectory/, 'It');
      }
    },
  };
  const lock = await lockHome(paths.lockFile);
  if (lock === undefined) {
    throw new ConflictError(
      'The office runs. Stop it first: ai-office stop (or stop its service)'
    );
  }
  try {
    if (action === '--undo-restore') return undoRestore(home);
    const given = args[args.indexOf(action) + 1] ?? '';
    const file = fileOf(given, home, paths.configFile);
    if (action === '--restore-plan') return await planRestore(file, deps);
    const shown = args[args.indexOf(action) + 2];
    if (shown === undefined) {
      throw new ValidationError(
        'checksum',
        'is missing: ask for the plan first, and give the one in it'
      );
    }
    return await restoreBackup(file, deps, shown);
  } finally {
    lock.release();
  }
}
