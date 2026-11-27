import { Daemon } from './daemon';
import { loadOfficeConfig, OfficeConfig } from './config';
import { diagnose } from './doctor';
import { writeLogLocation } from './core/endpoint';
import { ConfigurationError } from './core/errors';
import { LogWriter } from './core/log-files';
import { Logger } from './core/logger';
import { getAIOfficeHome } from './core/paths';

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
