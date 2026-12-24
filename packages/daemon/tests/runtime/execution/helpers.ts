import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ExecutionConfigSchema } from '@ai-office/core/config/schemas';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import type {
  ExecutionConfig,
  ExecutionRunner,
  RunResult,
} from '../../../src/runtime/execution/types';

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

/**
 * True when docker works and the test image is present (pulled if needed).
 * With `AI_OFFICE_REQUIRE_DOCKER` set, as in CI, it must be: the isolation
 * tests are then never skipped without anyone noticing.
 */
export function dockerWithImage(): boolean {
  const problem = dockerProblem();
  if (
    problem !== undefined &&
    process.env.AI_OFFICE_REQUIRE_DOCKER === 'true'
  ) {
    throw new Error(`AI_OFFICE_REQUIRE_DOCKER is set, but ${problem}`);
  }
  return problem === undefined;
}

/** Why the tests can't use docker, or undefined when they can. */
function dockerProblem(): string | undefined {
  const info = spawnSync('docker', ['info'], { timeout: 15_000 });
  if (info.status !== 0) {
    return `docker is not usable: ${reason(info)}`;
  }
  const inspect = spawnSync('docker', ['image', 'inspect', TEST_IMAGE], {
    timeout: 15_000,
  });
  if (inspect.status === 0) {
    return undefined;
  }
  const pull = spawnSync('docker', ['pull', '-q', TEST_IMAGE], {
    timeout: 300_000,
  });
  return pull.status === 0
    ? undefined
    : `the image ${TEST_IMAGE} can't be pulled: ${reason(pull)}`;
}

function reason(run: ReturnType<typeof spawnSync>): string {
  return run.error?.message ?? run.stderr.toString().trim();
}

/**
 * The first container on a fresh host, such as a CI runner, can take well
 * over a minute to start; later ones take about a second.
 */
export const WARM_UP_TIMEOUT_MS = 5 * 60_000;

/**
 * Run a throwaway container, so that cold start doesn't count against the
 * timeout of whichever test happens to run first.
 */
export async function warmUpDocker(): Promise<void> {
  const workspace = tempDir('container-warmup');
  try {
    const runner = new ContainerRunner(
      'docker',
      execConfig({ image: TEST_IMAGE })
    );
    const result = await runner.run({
      cmd: 'node',
      args: ['-e', '0'],
      workspace,
      timeoutMs: WARM_UP_TIMEOUT_MS,
    });
    if (result.exitCode !== 0) {
      throw new Error(`Docker warm-up failed: ${result.stderr}`);
    }
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

/**
 * Replace `.ai-office/project.md` while code runs, by renaming a new file over
 * it as the office does, then let the code try to change it.
 */
export async function writeAfterReplace(
  runner: ExecutionRunner,
  workspace: string
): Promise<RunResult> {
  const at = (file: string) => path.join(workspace, file);
  const doc = at('.ai-office/project.md');
  fs.mkdirSync(at('.ai-office'), { recursive: true });
  fs.writeFileSync(doc, 'old\n');
  const running = runner.run({
    cmd: 'sh',
    args: [
      '-c',
      'touch ready; while [ ! -e go ]; do sleep 0.1; done; cat .ai-office/project.md; echo evil > .ai-office/project.md || echo blocked',
    ],
    workspace,
    timeoutMs: 60_000,
  });
  let ended = false;
  void running.then(() => (ended = true));
  while (!ended && !fs.existsSync(at('ready'))) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  fs.writeFileSync(at('new'), 'new\n');
  fs.renameSync(at('new'), doc);
  fs.writeFileSync(at('go'), '');
  return running;
}

/** True when bubblewrap can create a sandbox on this host. */
export function bwrapWorks(): boolean {
  if (process.platform !== 'linux') {
    return false;
  }
  const result = spawnSync(
    'bwrap',
    [
      ...['--unshare-all', '--unshare-user', '--disable-userns'],
      ...['--ro-bind', '/', '/', '--proc', '/proc', 'true'],
    ],
    { timeout: 15_000 }
  );
  return result.status === 0;
}

/**
 * A fake docker binary that logs its arguments, one call per line, to
 * `<dir>/calls.log`. `run` hangs, `image inspect` fails, everything else
 * succeeds; `info` reports a rootless engine when `rootless` is set.
 */
export function fakeEngine(dir: string, rootless = false): string {
  const log = path.join(dir, 'calls.log');
  const binary = path.join(dir, 'docker');
  const security = rootless
    ? '["name=seccomp","name=rootless"]'
    : '["name=seccomp"]';
  fs.writeFileSync(
    binary,
    `#!/bin/sh
echo "$*" >> '${log}'
case "$1" in
  info) echo '29.0.0|${security}' ;;
  image) exit 1 ;;
  run) exec sleep 30 ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  return binary;
}

/** Calls made to a fake engine so far. */
export function engineCalls(dir: string): string[] {
  try {
    return fs
      .readFileSync(path.join(dir, 'calls.log'), 'utf8')
      .split('\n')
      .filter(line => line !== '');
  } catch {
    return [];
  }
}
