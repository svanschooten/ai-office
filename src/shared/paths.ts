import { homedir } from 'os';
import * as path from 'path';

/**
 * Get the AI.Office home directory (~/.ai-office)
 */
export function getAIOfficeHome(): string {
  return path.join(homedir(), '.ai-office');
}

/**
 * Resolve a path, handling the ~ symbol for home directory
 * @param p Path to resolve
 */
export function resolvePath(p: string): string {
  if (p.startsWith('~')) {
    return path.join(homedir(), p.slice(1));
  }
  return path.resolve(p);
}
