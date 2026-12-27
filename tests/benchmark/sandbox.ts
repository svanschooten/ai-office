/**
 * Where the benchmark runs what a team made: on a copy, in the same sandbox
 * the team has, never on this machine itself.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { ExecutionConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { hostToolEnv } from '@svanschooten/ai-office-daemon/runtime/execution/process';
import { detectRunner } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import {
  SCREENSHOT_SCRIPT,
  type ScreenshotOrder,
} from '@svanschooten/ai-office-daemon/tools/builtin/screenshot-script';
import { type NodeRun, nodeRunner, withCopy } from '../eval/sandbox';
import { BROWSER_IMAGE } from './tests';

export interface SandboxRun {
  node: NodeRun;
  /**
   * Run a script of ours in a copy of the project, where a browser is, and
   * let `take` get what it made out of the copy before that goes.
   */
  script(
    source: string,
    args: string[],
    root: string,
    take?: (copy: string) => void
  ): Promise<{ ok: boolean; out: string }>;
}

/** The container program for the website test, if there is one that works. */
export async function containers(): Promise<'docker' | 'podman' | undefined> {
  for (const runner of ['docker', 'podman'] as const) {
    const { runner: found } = await detectRunner(
      ExecutionConfigSchema.parse({ runner })
    );
    if (found !== null) return runner;
  }
  return undefined;
}

/**
 * What an office with a temporary home needs to find the container program
 * the way we do. Without it the team could run no code, and the model would
 * get the blame.
 */
export function containerEnv(runner: string): NodeJS.ProcessEnv {
  if (runner === 'disabled') return {};
  const { HOME: home = os.homedir(), ...env } = hostToolEnv();
  return {
    ...env,
    // Podman without root keeps its images there; Docker its contexts
    ...(runner === 'podman'
      ? { HOME: home }
      : { DOCKER_CONFIG: env.DOCKER_CONFIG ?? path.join(home, '.docker') }),
  };
}

/** Download the browser's image, unless it is here. */
export async function fetchBrowser(
  program: 'docker' | 'podman',
  say: (line: string) => void
): Promise<void> {
  const run = promisify(execFile);
  try {
    await run(program, ['image', 'inspect', BROWSER_IMAGE]);
  } catch {
    say(`Downloading ${BROWSER_IMAGE}, about 1 GB, for the website test …`);
    await run(program, ['pull', '--quiet', BROWSER_IMAGE]);
  }
}

/** Without a container program, whatever needs one fails. */
export async function sandbox(
  program?: 'docker' | 'podman'
): Promise<SandboxRun> {
  if (program === undefined) {
    const nothing = () => Promise.resolve({ ok: false, out: '' });
    return { node: nothing, script: nothing };
  }
  const { runner } = await detectRunner(
    ExecutionConfigSchema.parse({
      runner: program,
      image: BROWSER_IMAGE,
      memory_mb: 1024,
    })
  );
  if (runner === null) throw new Error(`${program} stopped answering`);
  return {
    node: await nodeRunner(program),
    script: (source, args, root, take) =>
      withCopy(root, async copy => {
        const result = await runner.run({
          cmd: 'node',
          args: ['-', ...args],
          stdin: source,
          workspace: copy,
          timeoutMs: 60_000,
          image: BROWSER_IMAGE,
        });
        take?.(copy);
        return { ok: result.exitCode === 0, out: result.stdout.trim() };
      }),
  };
}

/** Save pictures of the page, as wide as a phone and as a desktop. */
export async function pictures(
  root: string,
  run: SandboxRun,
  to: string
): Promise<string[]> {
  if (!fs.existsSync(path.join(root, 'docs/index.html'))) return [];
  const saved: string[] = [];
  for (const [name, width, height] of [
    ['desktop', 1440, 900],
    ['phone', 390, 844],
  ] as const) {
    const file = `${name}.png`;
    const order: ScreenshotOrder = {
      folder: 'docs',
      page: '/index.html',
      save: file,
      width,
      height,
      full: true,
      maxHeight: 6000,
      maxBytes: 4_000_000,
    };
    await run.script(SCREENSHOT_SCRIPT, [JSON.stringify(order)], root, copy => {
      const picture = path.join(copy, file);
      if (!fs.existsSync(picture) || !fs.lstatSync(picture).isFile()) return;
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(picture, path.join(to, file));
      saved.push(file);
    });
  }
  return saved;
}
