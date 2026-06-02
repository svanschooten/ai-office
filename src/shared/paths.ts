import { homedir } from 'os';
import * as path from 'path';
import * as fs from 'fs';

/**
 * Get the AI.Office home directory (~/.ai-office)
 */
export function getAIOfficeHome(): string {
  if (
    process.env.AI_OFFICE_HOME !== undefined &&
    process.env.AI_OFFICE_HOME !== ''
  ) {
    return resolvePath(process.env.AI_OFFICE_HOME);
  }
  return path.join(homedir(), '.ai-office');
}

/**
 * Get the config directory
 */
export function getConfigDir(projectRoot?: string): string {
  const userConfigDir = path.join(getAIOfficeHome(), 'config');
  if (fs.existsSync(userConfigDir)) {
    return userConfigDir;
  }
  if (projectRoot !== undefined) {
    return path.join(projectRoot, 'config');
  }
  return userConfigDir;
}

/**
 * Get the positions directory
 */
export function getPositionsDir(projectRoot?: string): string {
  const userPositionsDir = path.join(getAIOfficeHome(), 'positions');
  if (fs.existsSync(userPositionsDir)) {
    return userPositionsDir;
  }
  if (projectRoot !== undefined) {
    return path.join(projectRoot, 'positions');
  }
  return userPositionsDir;
}

/**
 * Get the log directory
 */
export function getLogsDir(): string {
  return path.join(getAIOfficeHome(), 'log');
}

/**
 * Resolve a path, handling the ~ symbol for home directory.
 * If the path starts with ~/.ai-office, it will use getAIOfficeHome()
 * to respect the AI_OFFICE_HOME environment variable.
 * @param p Path to resolve
 */
export function resolvePath(p: string): string {
  if (p.startsWith('~/.ai-office')) {
    return path.join(getAIOfficeHome(), p.slice(12));
  }
  if (p.startsWith('~')) {
    return path.join(homedir(), p.slice(1));
  }
  return path.resolve(p);
}
