import { Daemon } from './daemon';
import { loadOfficeConfig, OfficeConfig } from '@ai-office/core/config';
import { diagnose } from './doctor';
import { writeLogLocation } from '@ai-office/core/endpoint';
import { ConfigurationError } from '@ai-office/core/errors';
import { LogWriter } from '@ai-office/core/log-files';
import { Logger } from '@ai-office/core/logger';
import { getAIOfficeHome } from '@ai-office/core/paths';

/**
 * Write the log to files. Started in the background, the files are the only
 * place: what is left on stderr is for a daemon that fails to start.
 */
function logToFiles(config: OfficeConfig) {
  const { paths, global } = config;
  const writer = new LogWriter(
    paths.logsDir,
    global.logging?.retention_days ?? 30
  );
  Logger.writeTo(writer, {
    console: process.env['AI_OFFICE_DETACHED'] !== '1',
  });
  writeLogLocation(paths.home, paths.logsDir);
  process.on('uncaughtExceptionMonitor', error => {
    Logger.error('Daemon: uncaught exception', { error });
  });
}

/**
 * Entry point for the AI.Office daemon process. With `--check` it only
 * examines the installation and prints what it found, as JSON.
 */
async function main() {
  if (process.argv.includes('--check')) {
    Logger.writeTo(undefined, { console: false });
    const checks = await diagnose({ home: getAIOfficeHome() });
    process.stdout.write(`${JSON.stringify({ checks })}\n`);
    return;
  }
  try {
    const config = loadOfficeConfig();
    logToFiles(config);
    const daemon = new Daemon(config);
    await daemon.start();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    Logger.error('Failed to start daemon', { error: message });
    // In full, for `ai-office start` to show: the log shortens long values
    process.stderr.write(
      `${error instanceof ConfigurationError ? message : `Failed to start: ${message}`}\n`
    );
    process.exit(1);
  }
}

void main();
