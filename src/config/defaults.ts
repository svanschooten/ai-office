import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../shared/logger';

/**
 * The package root, where the bundled `config/` and `positions/` defaults
 * live. The same from `src/` (tsx), `dist/` and a global install.
 */
export function packageRoot(): string {
  return path.join(__dirname, '..', '..');
}

/** The folders copied to a new home folder on first run. */
const BUNDLED_FOLDERS = ['config', 'positions'] as const;

/**
 * Create the home folder and copy the bundled defaults into it, for each
 * folder that doesn't exist yet. Existing files are never overwritten.
 * After this, runtime code only reads from the home folder.
 */
export function ensureHome(home: string, defaultsRoot = packageRoot()): void {
  fs.mkdirSync(path.join(home, 'log'), { recursive: true });
  for (const folder of BUNDLED_FOLDERS) {
    const target = path.join(home, folder);
    const source = path.join(defaultsRoot, folder);
    if (fs.existsSync(target) || !fs.existsSync(source)) continue;
    Logger.info(`Initializing default ${folder} in ${target}`);
    fs.cpSync(source, target, { recursive: true });
  }
}
