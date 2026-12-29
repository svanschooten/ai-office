/**
 * Shares results with GitHub's own command, `gh`, and the account it is signed
 * in with: a fork, a branch in it with the files, and a pull request. Nothing
 * of this machine is used but those files, so it needs no clone.
 */
import { execFile } from 'child_process';
import {
  BENCHMARKS_REPOSITORY,
  type BenchmarkShare,
  CONTRIBUTED_BENCHMARKS,
} from '@svanschooten/ai-office-core/benchmark-sharing';
import { Refused } from './swap';

export type Gh = (args: string[], input?: string) => Promise<string>;

const gh: Gh = (args, input) =>
  new Promise((resolve, reject) => {
    const running = execFile(
      'gh',
      args,
      {
        timeout: 60_000,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      },
      (error, stdout, stderr) =>
        error === null
          ? resolve(stdout.trim())
          : reject(
              (error as NodeJS.ErrnoException).code === 'ENOENT'
                ? new Refused(
                    "GitHub's command gh is not installed: https://cli.github.com. Without it, share the result in your browser"
                  )
                : new Refused(`gh failed: ${stderr.trim() || error.message}`)
            )
    );
    running.stdin?.end(input);
  });

/** The account that shares, to say it before anything is sent. */
export const account = (run: Gh = gh) => run(['api', 'user', '--jq', '.login']);

/** The address of the pull request. */
export async function openPullRequest(
  shares: readonly BenchmarkShare[],
  {
    user,
    title,
    run = gh,
    waitMs = 2000,
  }: { user: string; title: string; run?: Gh; waitMs?: number }
): Promise<string> {
  const api = (args: string[], body?: unknown) =>
    body === undefined
      ? run(['api', ...args])
      : run(['api', ...args, '--input', '-'], JSON.stringify(body));
  const [owner] = BENCHMARKS_REPOSITORY.split('/');
  // An owner can't fork their own; for others this gives a fork they have too
  const fork =
    user === owner
      ? BENCHMARKS_REPOSITORY
      : await api([
          '--method',
          'POST',
          `repos/${BENCHMARKS_REPOSITORY}/forks`,
          '--jq',
          '.full_name',
        ]);
  const sha = await api([
    `repos/${BENCHMARKS_REPOSITORY}/git/ref/heads/master`,
    '--jq',
    '.object.sha',
  ]);
  // A second try must not meet what the first left
  const branch = `benchmark/${shares[0]!.id}-${Date.now().toString(36)}`;
  await retried(
    () =>
      api(['--method', 'POST', `repos/${fork}/git/refs`], {
        ref: `refs/heads/${branch}`,
        sha,
      }),
    waitMs
  );
  for (const { fileName, content } of shares) {
    await api(
      [
        '--method',
        'PUT',
        `repos/${fork}/contents/${CONTRIBUTED_BENCHMARKS}/${fileName}`,
      ],
      {
        message: title,
        branch,
        content: Buffer.from(content).toString('base64'),
      }
    );
  }
  return run(
    [
      'pr',
      'create',
      '--repo',
      BENCHMARKS_REPOSITORY,
      '--base',
      'master',
      '--head',
      `${user}:${branch}`,
      '--title',
      title,
      '--body-file',
      '-',
    ],
    `Benchmark results, shared with \`ai-office benchmark share\`:\n\n${shares.map(({ id }) => `- \`${id}\``).join('\n')}\n`
  );
}

/** A new fork is not there at once. */
async function retried(
  act: () => Promise<unknown>,
  waitMs: number,
  tries = 5
): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      await act();
      return;
    } catch (error) {
      const waiting = /HTTP 404|not found/i.test((error as Error).message);
      if (!waiting || n === tries) throw error;
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
  }
}
