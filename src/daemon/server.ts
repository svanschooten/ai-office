import { Daemon } from './daemon';
import { Logger } from '../shared/logger';

/**
 * Entry point for the AI.Office daemon process.
 */
async function main() {
  try {
    const daemon = new Daemon();
    await daemon.start();
  } catch (error) {
    Logger.error('Failed to start daemon', {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  }
}

void main();
