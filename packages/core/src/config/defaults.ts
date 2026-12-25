import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../logger';

/**
 * The package root, where the bundled `config/` and `positions/` defaults
 * live. The same from `src/` (tsx), `dist/` and a global install.
 */
export function packageRoot(): string {
  return path.join(__dirname, '..', '..');
}

/**
 * The folders copied to a new home folder on first run. Position templates
 * are not: the bundled ones are read from the package, and a file in the
 * home's `positions/` overrides one.
 */
const BUNDLED_FOLDERS = ['config'] as const;

/**
 * Create the home folder and copy the bundled defaults into it, for each
 * folder that doesn't exist yet. Existing files are never overwritten.
 * `positions/` and `models/`, for embedding models of the user's own, are
 * created empty.
 */
export function ensureHome(home: string, defaultsRoot = packageRoot()): void {
  fs.mkdirSync(path.join(home, 'log'), { recursive: true });
  fs.mkdirSync(path.join(home, 'positions'), { recursive: true });
  fs.mkdirSync(path.join(home, 'models'), { recursive: true });
  fs.mkdirSync(path.join(home, 'templates', 'messages'), { recursive: true });
  for (const folder of BUNDLED_FOLDERS) {
    const target = path.join(home, folder);
    const source = path.join(defaultsRoot, folder);
    if (fs.existsSync(target) || !fs.existsSync(source)) continue;
    Logger.info(`Initializing default ${folder} in ${target}`);
    fs.cpSync(source, target, { recursive: true });
  }
}
