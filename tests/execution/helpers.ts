import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ExecutionConfigSchema } from '../../src/data/config/schemas';
import type { ExecutionConfig } from '../../src/execution/types';

/** Small image for container integration tests. */
export const TEST_IMAGE = process.env.AI_OFFICE_TEST_IMAGE ?? 'node:22-alpine';

export function execConfig(
  overrides: Partial<ExecutionConfig> = {}
): ExecutionConfig {
  return { ...ExecutionConfigSchema.parse({}), ...overrides };
}

export function tempDir(prefix: string): string {
  return fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), `ai-office-${prefix}-`))
  );
}

/** True when docker works and the test image is present (pulled if needed). */
export function dockerWithImage(): boolean {
  const info = spawnSync('docker', ['info'], { timeout: 15_000 });
  if (info.status !== 0) {
    return false;
  }
  const inspect = spawnSync('docker', ['image', 'inspect', TEST_IMAGE], {
    timeout: 15_000,
  });
  if (inspect.status === 0) {
    return true;
  }
  const pull = spawnSync('docker', ['pull', '-q', TEST_IMAGE], {
    timeout: 300_000,
  });
  return pull.status === 0;
}

/** True when bubblewrap can create a sandbox on this host. */
export function bwrapWorks(): boolean {
  if (process.platform !== 'linux') {
    return false;
  }
  const result = spawnSync(
    'bwrap',
    ['--unshare-all', '--ro-bind', '/', '/', 'true'],
    { timeout: 15_000 }
  );
  return result.status === 0;
}
