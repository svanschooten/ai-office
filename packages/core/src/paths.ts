import { homedir } from 'os';
import * as path from 'path';

/**
 * Get the AI.Office home directory: `AI_OFFICE_HOME`, or `~/.ai-office`.
 */
export function getAIOfficeHome(env: NodeJS.ProcessEnv = process.env): string {
  if (env.AI_OFFICE_HOME !== undefined && env.AI_OFFICE_HOME !== '') {
    return expandHome(env.AI_OFFICE_HOME);
  }
  return path.join(homedir(), '.ai-office');
}

/** The config directory in the home folder. */
export function getConfigDir(home: string = getAIOfficeHome()): string {
  return path.join(home, 'config');
}

/** The position templates directory in the home folder. */
export function getPositionsDir(home: string = getAIOfficeHome()): string {
  return path.join(home, 'positions');
}

/** The user's own playbooks, in the home folder. */
export function getPlaybooksDir(home: string = getAIOfficeHome()): string {
  return path.join(home, 'playbooks');
}

/** The log directory in the home folder. */
export function getLogsDir(home: string = getAIOfficeHome()): string {
  return path.join(home, 'log');
}

function expandHome(p: string): string {
  if (p.startsWith('~')) {
    return path.join(homedir(), p.slice(1));
  }
  return path.resolve(p);
}

/**
 * Resolve a path, handling `~`. A path under `~/.ai-office` resolves to the
 * office home folder, so `AI_OFFICE_HOME` is respected.
 * @param p Path to resolve
 * @param home The office home folder
 */
export function resolvePath(
  p: string,
  home: string = getAIOfficeHome()
): string {
  if (p === '~/.ai-office' || p.startsWith('~/.ai-office/')) {
    return path.join(home, p.slice(12));
  }
  return expandHome(p);
}
