import { unknownFieldsWarning } from '@svanschooten/ai-office-core/config/unknown-fields';
import type { LoggingSettings } from './composition';
import { Daemon } from './daemon';
import { previousConfig, type RefusedSettings } from './runtime/last-settings';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { diagnose } from './doctor';
import { asksRestore, restoreCommand } from './restore-command';
import { refuseHalfRestored } from './runtime/backup/restore';
import { writeLogLocation } from '@svanschooten/ai-office-core/endpoint';
import {
  ConfigurationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  LogWriter,
  makeLogFolder,
} from '@svanschooten/ai-office-core/log-files';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { getAIOfficeHome } from '@svanschooten/ai-office-core/paths';

let writer: LogWriter | undefined;

const retentionDays = (settings: LoggingSettings) =>
  settings?.retention_days ?? 30;

/**
 * Write the log to files. Started in the background, the files are the only
 * place: what is left on stderr is for a daemon that fails to start.
 */
function logToFiles(config: OfficeConfig) {
  const { paths, global } = config;
  // Said when it starts, not at each line: the setting may be wrong
  makeLogFolder(paths.logsDir);
  writer?.close();
  writer = new LogWriter(paths.logsDir, retentionDays(global.logging));
  Logger.writeTo(writer, {
    console: process.env['AI_OFFICE_DETACHED'] !== '1',
  });
  writeLogLocation(paths.home, paths.logsDir);
}

function configureLogging(settings: LoggingSettings) {
  Logger.configure(settings);
  writer?.retain(retentionDays(settings));
}

/** The settings as saved or, when `config.yaml` doesn't load, as last run. */
function loadConfig(): {
  config: OfficeConfig;
  refused?: RefusedSettings | undefined;
} {
  try {
    return { config: loadOfficeConfig() };
  } catch (error) {
    const previous = previousConfig(getAIOfficeHome(), error);
    if (previous === undefined) throw error;
    return previous;
  }
}

/**
 * Entry point for the AI.Office daemon process. With `--check` it only
 * examines the installation and prints what it found, as JSON; with
 * `--restore` it restores a backup.
 */
async function main() {
  if (process.argv.includes('--check')) {
    Logger.writeTo(undefined, { console: false });
    const checks = await diagnose({ home: getAIOfficeHome() });
    process.stdout.write(`${JSON.stringify({ checks })}\n`);
    return;
  }
  if (asksRestore(process.argv)) {
    Logger.writeTo(undefined, { console: false });
    try {
      const done = await restoreCommand(process.argv, getAIOfficeHome());
      process.stdout.write(`${JSON.stringify(done)}\n`);
    } catch (error) {
      process.stderr.write(`${errorMessage(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  try {
    refuseHalfRestored(getAIOfficeHome());
    process.on('uncaughtExceptionMonitor', error => {
      Logger.error('Daemon: uncaught exception', { error });
    });
    const { config, refused } = loadConfig();
    const daemon = new Daemon(config, {
      refused,
      openLog: logToFiles,
      configureLogging,
    });
    if (refused !== undefined) {
      Logger.error(
        'Daemon: The saved settings do not load; starting with the previous ones',
        { error: refused.error }
      );
    }
    const unknown = unknownFieldsWarning(getAIOfficeHome());
    if (unknown !== undefined) Logger.warn(`Daemon: ${unknown}`);
    await daemon.start();
  } catch (error) {
    const message = errorMessage(error);
    Logger.error('Failed to start daemon', { error: message });
    // In full, for `ai-office start` to show: the log shortens long values
    process.stderr.write(
      `${error instanceof ConfigurationError ? message : `Failed to start: ${message}`}\n`
    );
    process.exit(1);
  }
}

void main();
