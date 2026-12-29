/**
 * Where the checks run the team's code: in the office's own sandbox, on a
 * copy of the project, so that code a confused model wrote can't reach this
 * machine or change the project it is checked in.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { ExecutionConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { detectRunner } from '@svanschooten/ai-office-daemon/runtime/execution/service';

const execFileAsync = promisify(execFile);

/** How long one run of the team's code may take. */
const TIMEOUT_MS = 30_000;

/** Run `node` with `args` in `workspace`; `out` is what it printed. */
export type NodeRun = (
  args: string[],
  workspace: string
) => Promise<{ ok: boolean; out: string }>;

/**
 * `node` in the sandbox `runner` names, as `execution.runner`. With
 * `disabled` the office runs no code, and the checks run it on this machine,
 * with nothing of this process's own but PATH: only choose that for a model
 * you trust.
 */
export async function nodeRunner(runner: string): Promise<NodeRun> {
  const config = ExecutionConfigSchema.parse({ runner });
  if (config.runner === 'disabled') return hostNode;
  const detection = await detectRunner(config);
  const sandbox = detection.runner;
  if (sandbox === null) {
    throw new Error(
      `The checks run the team's code in the sandbox: ${detection.status.reason}`
    );
  }
  return async (args, workspace) => {
    try {
      const result = await sandbox.run({
        cmd: 'node',
        args,
        workspace,
        timeoutMs: TIMEOUT_MS,
        image: config.image,
      });
      return {
        ok: result.exitCode === 0 && !result.timedOut,
        out: result.stdout,
      };
    } catch {
      return { ok: false, out: '' };
    }
  };
}

const hostNode: NodeRun = async (args, workspace) => {
  try {
    const { stdout } = await execFileAsync(process.execPath, args, {
      cwd: workspace,
      env: { PATH: process.env.PATH },
      timeout: TIMEOUT_MS,
    });
    return { ok: true, out: stdout };
  } catch (error) {
    return { ok: false, out: (error as { stdout?: string }).stdout ?? '' };
  }
};

/**
 * Call `use` with a copy of the project folder (empty when there is none),
 * and remove the copy afterwards.
 */
export async function withCopy<T>(
  root: string,
  use: (copy: string) => Promise<T>
): Promise<T> {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-eval-'));
  try {
    if (fs.existsSync(root)) fs.cpSync(root, copy, { recursive: true });
    return await use(copy);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}
