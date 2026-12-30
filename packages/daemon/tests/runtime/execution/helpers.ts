import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { vi } from 'vitest';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { ExecutionConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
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

/**
 * Code tries to get the folders above protected files out of the way, then a
 * second run reads what the first one could.
 */
export async function moveProtectedFolders(
  runner: ExecutionRunner,
  workspace: string
): Promise<{ first: RunResult; second: RunResult }> {
  for (const [rel, text] of [
    ['packages/api/.env', 'secret-env'],
    ['config/secrets/key', 'secret-key'],
    ['sub/.git/HEAD', 'ref'],
  ] as const) {
    fs.mkdirSync(path.join(workspace, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(workspace, rel), text);
  }
  const run = (script: string) =>
    runner.run({
      cmd: 'sh',
      args: ['-c', script],
      workspace,
      timeoutMs: 60_000,
      forbiddenPaths: ['config/secrets/'],
    });
  const first = await run(`
    mkdir node_modules other && ln -s packages through
    for from in packages packages/api through/api config sub; do
      mv $from gone 2>/dev/null && echo "moved $from"
    done
    mv -T other config 2>/dev/null && echo replaced
    echo ok > packages/api/index.js && echo writable
    # Across a locked folder's edge: copied, and the original stays
    mv packages/api node_modules/api 2>/dev/null && echo moved-across
    rm -rf packages config sub 2>/dev/null
    ls -d packages/api config/secrets sub/.git`);
  const second = await run(
    'cat packages/api/.env config/secrets/key node_modules/api/.env 2>/dev/null; echo done'
  );
  return { first, second };
}

/** Code reads and changes a secret by the name of a link and by its own. */
export async function useLinkedSecret(
  runner: ExecutionRunner,
  workspace: string
): Promise<RunResult> {
  const at = (rel: string) => path.join(workspace, rel);
  fs.mkdirSync(at('config'));
  fs.writeFileSync(at('config/real'), 'secret');
  fs.symlinkSync('real', at('config/next'));
  fs.symlinkSync('config/next', at('.env'));
  return shell(
    runner,
    workspace,
    `echo "[$(cat .env config/next config/real)]"
     for name in .env config/real; do echo x 2>/dev/null > $name; done
     mv config/real gone 2>/dev/null || echo stays
     mv config gone 2>/dev/null || echo stays`
  );
}

/**
 * Code gets a link to a secret out of the way, each time in another manner,
 * and then reads what it led to. Gives what the runs after that said.
 */
export async function removeSecretLinks(
  runner: ExecutionRunner,
  workspace: string
): Promise<string[]> {
  const at = (rel: string) => path.join(workspace, rel);
  fs.mkdirSync(at('config'));
  fs.mkdirSync(at('node_modules'));
  const said: string[] = [];
  for (const [app, script] of [
    ['a', 'rm a/.env'],
    ['b', 'mv b/.env b/env'],
    ['c', 'mv c node_modules/'],
    ['d', 'chmod 000 d'],
  ] as const) {
    fs.mkdirSync(at(app));
    fs.writeFileSync(at(`config/${app}`), 'secret');
    fs.symlinkSync(`../config/${app}`, at(`${app}/.env`));
    await shell(runner, workspace, script);
    const next = await shell(
      runner,
      workspace,
      `cat config/${app}; mv config gone 2>/dev/null; echo done`
    );
    fs.chmodSync(at('d' === app ? 'd' : 'config'), 0o755);
    said.push(next.stdout);
  }
  return said;
}

/**
 * Code tries to change and to move the git folder that a `.git` file names,
 * and then the same project has a link in place of that file.
 */
export async function changeLinkedGit(
  runner: ExecutionRunner,
  workspace: string
): Promise<{ file: RunResult; link: RunResult }> {
  const at = (rel: string) => path.join(workspace, rel);
  fs.mkdirSync(at('.bare/hooks'), { recursive: true });
  fs.writeFileSync(at('.git'), 'gitdir: .bare\n');
  const run = () =>
    shell(
      runner,
      workspace,
      `echo x > .bare/hooks/new 2>/dev/null || echo read-only
       for name in .bare .git; do mv $name gone 2>/dev/null || echo stays; done
       touch ran`
    );
  const file = await run();
  fs.rmSync(at('ran'));
  fs.rmSync(at('.git'), { force: true });
  fs.symlinkSync('.bare', at('.git'));
  return { file, link: await run() };
}

type Git = (cwd: string, ...args: string[]) => string;

/** Places that git, used outside the sandbox, takes a program from. */
export const GIT_CASES: {
  name: string;
  /** Prepares the folder, and gives where the project is in it. */
  setUp: (root: string, git: Git) => string | void;
  /** Where code puts its program. */
  program: string;
  push?: boolean;
}[] = [
  {
    name: "husky's folder",
    setUp: (root, git) => {
      git(root, 'config', 'core.hooksPath', '.husky/_');
      fs.mkdirSync(path.join(root, '.husky/_'), { recursive: true });
      fs.writeFileSync(
        path.join(root, '.husky/_/pre-commit'),
        '#!/bin/sh\n[ ! -e .husky/pre-commit ] || sh .husky/pre-commit\n',
        { mode: 0o755 }
      );
    },
    program: '.husky/pre-commit',
  },
  {
    name: 'a folder for hooks that is not there yet',
    setUp: (root, git) =>
      void git(root, 'config', 'core.hooksPath', 'tools/hooks'),
    program: 'tools/hooks/pre-commit',
  },
  {
    name: 'a bare repository',
    setUp: (root, git) => void git(root, 'init', '-q', '--bare', 'store.git'),
    program: 'store.git/hooks/pre-receive',
    push: true,
  },
  {
    name: 'the hooks of a repository around the project',
    setUp: (root, git) => {
      git(root, 'config', 'core.hooksPath', 'app/hooks');
      return 'app';
    },
    program: 'hooks/pre-commit',
  },
  {
    name: 'a link in .git',
    setUp: root => {
      fs.rmSync(path.join(root, '.git/hooks'), { recursive: true });
      fs.mkdirSync(path.join(root, 'tools/hooks'), { recursive: true });
      fs.symlinkSync('../tools/hooks', path.join(root, '.git/hooks'));
    },
    program: 'tools/hooks/pre-commit',
  },
  {
    name: 'a git folder that is not there',
    setUp: root => {
      // Code has all of a git folder but the place for it
      fs.renameSync(path.join(root, '.git'), path.join(root, 'made'));
      fs.renameSync(path.join(root, 'made/HEAD'), path.join(root, 'head'));
      fs.writeFileSync(path.join(root, '.git'), 'gitdir: gone\n');
    },
    program: 'gone/hooks/pre-commit',
  },
];

/**
 * Code puts a program where git looks for one, then the user uses git: whether
 * code could write it, and whether it ran outside the sandbox.
 */
export async function plantForGit(
  runner: ExecutionRunner,
  root: string,
  { setUp, program, push }: (typeof GIT_CASES)[number]
): Promise<{ said: string; ran: boolean }> {
  const { PATH } = process.env;
  const git: Git = (cwd, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
      {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe',
        env: { PATH, HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1' },
      }
    );
  git(root, 'init', '-q');
  const project = path.join(root, setUp(root, git) ?? '');
  fs.mkdirSync(project, { recursive: true });
  const ran = path.join(root, 'ran');
  const result = await shell(
    runner,
    project,
    `top=${program.split('/')[0]}
     mv $top moved 2>/dev/null && cp -r moved $top
     [ -d made ] && cp -r made/. gone/ 2>/dev/null && cp head gone/HEAD
     mkdir -p ${path.dirname(program)} 2>/dev/null
     { printf '#!/bin/sh\\ntouch ${ran}\\n' > ${program}; } 2>/dev/null &&
       chmod +x ${program} && echo written
     echo done`
  );
  try {
    git(project, 'commit', '-q', '--allow-empty', '-m', 'x');
    if (push) git(project, 'push', '-q', './store.git', 'HEAD:refs/heads/x');
  } catch (error) {
    // As before the run; git says it one way or the other, by its version
    if (!/not a git repository|valid repository/.test(String(error)))
      throw error;
  }
  return { said: result.stdout + result.stderr, ran: fs.existsSync(ran) };
}

/** Code reads and makes the files beside databases that links lead to. */
export async function useLinkedDatabase(
  runner: ExecutionRunner,
  workspace: string
): Promise<RunResult> {
  const at = (rel: string) => path.join(workspace, rel);
  for (const dir of ['.ai-office', 'open', 'shut']) fs.mkdirSync(at(dir));
  for (const rel of ['open/a.db', 'open/a.db-wal', 'shut/b.db']) {
    fs.writeFileSync(at(rel), 'secret');
  }
  fs.symlinkSync('../open/a.db', at('.ai-office/a.db'));
  fs.symlinkSync('../shut/b.db', at('.ai-office/b.db'));
  return shell(
    runner,
    workspace,
    `echo "[$(cat open/* shut/*)]"
     { echo x > open/a.db-wal; } 2>/dev/null
     for name in open/a.db-shm shut/b.db-wal; do
       { echo x > $name; } 2>/dev/null && echo "wrote $name"
     done
     mv shut moved 2>/dev/null || echo stays`
  );
}

/** Resolves when a run next says that it waits for others. */
export function nextWait(): Promise<'waiting'> {
  return new Promise(resolve => {
    const info = vi.spyOn(Logger, 'info').mockImplementation(message => {
      if (!message.startsWith('Sandbox: waiting')) return;
      info.mockRestore();
      resolve('waiting');
    });
  });
}

const shell = (
  runner: ExecutionRunner,
  workspace: string,
  script: string
): Promise<RunResult> =>
  runner.run({
    cmd: 'sh',
    args: ['-c', script],
    workspace,
    timeoutMs: 60_000,
  });

/** A script's wait for a file, for half a minute at most. */
const awaitFile = (file: string) =>
  `i=0; while [ ! -e ${file} ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done`;

/** Two runs that mount the same, each waiting for the other to be there. */
export async function runTwoBesideEachOther(
  runner: ExecutionRunner,
  workspace: string
): Promise<string[]> {
  fs.mkdirSync(path.join(workspace, 'packages/api'), { recursive: true });
  fs.writeFileSync(path.join(workspace, 'packages/api/.env'), 'x');
  const meet = (own: string, other: string) =>
    shell(
      runner,
      workspace,
      `touch ${own}; ${awaitFile(other)}; [ -e ${other} ] && echo met || echo alone`
    );
  const results = await Promise.all([meet('one', 'two'), meet('two', 'one')]);
  return results.map(r => r.stdout.trim());
}

/**
 * Start a run while another one is going on that has made a protected file.
 * The second prints `after` when it had to wait for the first.
 */
export async function runWhileMountsDiffer(
  runner: ExecutionRunner,
  workspace: string
): Promise<RunResult> {
  fs.mkdirSync(path.join(workspace, 'packages/api'), { recursive: true });
  const first = shell(
    runner,
    workspace,
    `touch packages/api/.env ready; ${awaitFile('go')}; touch first-ended`
  );
  while (!fs.existsSync(path.join(workspace, 'ready'))) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const waits = nextWait();
  const second = shell(
    runner,
    workspace,
    '[ -e first-ended ] && echo after || echo beside'
  );
  // It waits, or, where nothing holds it, ends while the first goes on
  await Promise.race([waits, second]);
  fs.writeFileSync(path.join(workspace, 'go'), '');
  await first;
  return second;
}

/**
 * True when bubblewrap can create a sandbox on this host. With
 * `AI_OFFICE_REQUIRE_BWRAP` set, as in CI, it must.
 */
export function bwrapWorks(): boolean {
  const problem = bwrapProblem();
  if (problem !== undefined && process.env.AI_OFFICE_REQUIRE_BWRAP === 'true') {
    throw new Error(`AI_OFFICE_REQUIRE_BWRAP is set, but ${problem}`);
  }
  return problem === undefined;
}

/** Why the tests can't use bubblewrap, or undefined when they can. */
function bwrapProblem(): string | undefined {
  if (process.platform !== 'linux') return 'bubblewrap needs Linux';
  const result = spawnSync(
    'bwrap',
    [
      ...['--unshare-all', '--unshare-user', '--disable-userns'],
      // Not all of /: with thousands of mounts below it that takes too long
      ...['--ro-bind', '/usr', '/usr', '--ro-bind-try', '/lib', '/lib'],
      ...['--ro-bind-try', '/lib64', '/lib64', '--proc', '/proc'],
      '/usr/bin/true',
    ],
    { timeout: 15_000 }
  );
  return result.status === 0
    ? undefined
    : `bubblewrap can't make a sandbox: ${reason(result)}`;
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
  ps) cat '${dir}/leftovers' 2>/dev/null ;;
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
