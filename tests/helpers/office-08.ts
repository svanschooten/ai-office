/**
 * A home as 0.8.0 made it, with LM Studio set up and every position on it.
 * Tests of what an office does, which put a fake in LM Studio's place, start
 * from this one: a new office has no backend (ADR-040).
 */
import * as fs from 'fs';
import * as path from 'path';
import { ensureHome } from '@svanschooten/ai-office-core/config/defaults';

const FILES = path.join(
  __dirname,
  '../../packages/core/tests/fixtures/office-0.8.0'
);

export function officeFrom08(home: string): void {
  ensureHome(home);
  for (const file of ['config.yaml', 'backends.yaml']) {
    fs.copyFileSync(path.join(FILES, file), path.join(home, 'config', file));
  }
}
