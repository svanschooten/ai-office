import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  vi,
} from 'vitest';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import {
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { BwrapRunner } from '../../../src/runtime/execution/bwrap-runner';
import {
  GUARD_ARGS,
  endLeftovers,
  guardSandbox,
  markOf,
} from '../../../src/runtime/execution/bwrap-sandbox';
import { ExecutionService } from '../../../src/runtime/execution/service';
import {
  GIT_CASES,
  bwrapWorks,
  changeLinkedGit,
  engineCalls,
  execConfig,
  fakeEngine,
  moveProtectedFolders,
  plantForGit,
  runTwoBesideEachOther,
  runWhileMountsDiffer,
  tempDir,
  removeSecretLinks,
  useLinkedDatabase,
  useLinkedSecret,
  writeAfterReplace,
} from './helpers';

describe('BwrapRunner arguments', () => {
  const workspace = tempDir('bwrap-args');
  const runner = new BwrapRunner(execConfig());

  it('isolates namespaces, environment and network', async () => {
    const args = await runner.buildArgs({
      cmd: 'ls',
      workspace,
      cwd: 'src',
      timeoutMs: 1000,
    });
    expect(args).toEqual(
      expect.arrayContaining([
        '--unshare-all',
        '--unshare-user',
        '--disable-userns',
        '--clearenv',
        '--die-with-parent',
      ])
    );
    expect(args.join(' ')).toContain('--cap-drop ALL');
    expect(args).not.toContain('--share-net');
    const bind = args.indexOf('--bind');
    expect(args.slice(bind, bind + 3)).toEqual([
      '--bind',
      workspace,
      '/workspace',
    ]);
    expect(args.filter(a => a === '--bind')).toHaveLength(1);
    expect(
      args.slice(args.indexOf('--chdir'), args.indexOf('--chdir') + 2)
    ).toEqual(['--chdir', '/workspace/src']);
    expect(args).not.toContain('/etc/passwd');
    expect(args.slice(-2)).toEqual(['--', 'ls']);
  });

  it("shares this computer's network only for own_network", async () => {
    const request = { cmd: 'ls', workspace, timeoutMs: 1000 };
    const own = await runner.buildArgs({ ...request, network: 'own_network' });
    expect(own).toContain('--share-net');
    expect(own).toContain('/etc/resolv.conf');

    // The internet only: never without the network made for it
    const egress = { ...request, network: 'egress' as const };
    await expect(runner.buildArgs(egress)).rejects.toThrow(
      'network of its own'
    );
    const args = await runner.buildArgs(egress, [], '/net', true);
    expect(args.join(' ')).toContain('--cap-drop ALL --seccomp 6');
    expect(args.join(' ')).toContain('/net/resolv.conf /etc/resolv.conf');
  });

  it('starts nothing when cancelled while the files are looked through', async () => {
    const dir = tempDir('bwrap-abort');
    try {
      const abort = new AbortController();
      const running = new BwrapRunner(execConfig(), {
        binary: fakeEngine(dir),
      }).run({
        cmd: 'true',
        workspace: dir,
        timeoutMs: 1000,
        signal: abort.signal,
      });
      abort.abort();

      const result = await running;
      expect(result.exitCode).toBeNull();
      expect(result.stderr).toMatch(/aborted/);
      expect(engineCalls(dir)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('starts nothing in a project with a file it cannot protect', async () => {
    const dir = tempDir('bwrap-odd');
    try {
      fs.writeFileSync(path.join(dir, '.env.a,b'), 'x');
      const result = await new BwrapRunner(execConfig(), {
        binary: fakeEngine(dir),
      }).run({ cmd: 'true', workspace: dir, timeoutMs: 1000 });
      expect(result).toMatchObject({ exitCode: null, unprotectable: true });
      expect(engineCalls(dir)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!bwrapWorks())('BwrapRunner on this host', () => {
  let workspace: string;
  let outside: string;
  let marker: string;
  const runner = new BwrapRunner(execConfig());
  const sh = (script: string, timeoutMs = 10_000) =>
    runner.run({ cmd: 'sh', args: ['-c', script], workspace, timeoutMs });

  beforeAll(() => {
    workspace = tempDir('bwrap-ws');
    outside = tempDir('bwrap-outside');
    marker = path.join(outside, 'host-secret.txt');
    fs.writeFileSync(marker, 'host secret');
  });

  afterAll(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it('cannot plant git hooks or read secrets', async () => {
    fs.mkdirSync(path.join(workspace, '.git/hooks'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.git/HEAD'), 'ref: refs/heads/main');
    fs.writeFileSync(path.join(workspace, '.env'), 'TOKEN=secret');
    try {
      const result = await sh(
        'cat .git/HEAD; echo; echo evil > .git/hooks/post-checkout || echo blocked; echo "[$(cat .env)]"; echo x > .env; echo done'
      );
      expect(result.stdout.split('\n').slice(0, 3)).toEqual([
        'ref: refs/heads/main',
        'blocked',
        '[]',
      ]);
      expect(
        fs.existsSync(path.join(workspace, '.git/hooks/post-checkout'))
      ).toBe(false);
      expect(fs.readFileSync(path.join(workspace, '.env'), 'utf8')).toBe(
        'TOKEN=secret'
      );
    } finally {
      fs.rmSync(path.join(workspace, '.git'), { recursive: true, force: true });
      fs.rmSync(path.join(workspace, '.env'), { force: true });
    }
  });

  it('cannot make namespaces to take the mounts apart', async () => {
    const result = await sh(
      'command -v unshare >/dev/null && unshare --user --mount true || echo blocked'
    );
    expect(result.stdout).toBe('blocked\n');
    expect(result.stderr).toMatch(/unshare failed/);
  });

  it('cannot make up the office folder where there was none', async () => {
    const office = path.join(workspace, '.ai-office');
    fs.rmSync(office, { recursive: true, force: true });
    try {
      const result = await sh(
        'mkdir .ai-office || echo there; mkdir .ai-office/positions || echo blocked; echo x > .ai-office/checks.yaml || echo blocked'
      );
      expect(result.stdout).toBe('there\nblocked\nblocked\n');
    } finally {
      fs.rmSync(office, { recursive: true, force: true });
    }
  });

  it('cannot move the office folder aside and make up its own', async () => {
    fs.mkdirSync(path.join(workspace, '.ai-office'));
    try {
      const result = await sh(
        'mv .ai-office gone || echo stays; echo note > .ai-office/page.md || echo read-only; mkdir .ai-office/more || echo read-only'
      );
      expect(result.stdout).toBe('stays\nread-only\nread-only\n');
    } finally {
      fs.rmSync(path.join(workspace, '.ai-office'), {
        recursive: true,
        force: true,
      });
    }
  });

  it('reads what the user attached, and cannot change it', async () => {
    const office = path.join(workspace, '.ai-office');
    fs.mkdirSync(path.join(office, 'attachments'), { recursive: true });
    fs.writeFileSync(path.join(office, 'attachments/a.txt'), 'sent\n');
    try {
      const result = await sh(
        'cd .ai-office/attachments; cat a.txt; echo x > a.txt || echo no; echo x > b.txt || echo no; rm a.txt || echo no; cd ../..; mv .ai-office/attachments gone || echo no'
      );
      expect(result.stdout).toBe('sent\nno\nno\nno\nno\n');
    } finally {
      fs.rmSync(office, { recursive: true, force: true });
    }
  });

  it('cannot change a protected file that was replaced during the run', async () => {
    const office = path.join(workspace, '.ai-office');
    try {
      const result = await writeAfterReplace(runner, workspace);

      expect(result.stdout).toBe('new\nblocked\n');
      expect(fs.readFileSync(path.join(office, 'project.md'), 'utf8')).toBe(
        'new\n'
      );
    } finally {
      for (const file of [office, 'ready', 'go']) {
        fs.rmSync(path.resolve(workspace, file), {
          recursive: true,
          force: true,
        });
      }
    }
  });

  it('keeps files in the office folder hidden', async () => {
    const office = path.join(workspace, '.ai-office');
    fs.mkdirSync(path.join(office, 'lancedb'), { recursive: true });
    fs.writeFileSync(path.join(office, 'lancedb/table'), 'secret');
    fs.writeFileSync(path.join(office, 'w.db'), 'secret');
    try {
      const result = await sh(
        'echo "[$(cat .ai-office/w.db)]"; echo "[$(ls .ai-office/lancedb)]"'
      );
      expect(result.stdout).toBe('[]\n[]\n');
    } finally {
      fs.rmSync(office, { recursive: true, force: true });
    }
  });

  it('cannot read host files outside /workspace', async () => {
    const result = await sh(`cat ${marker} /etc/passwd; echo done`);
    expect(result.stdout.trim()).toBe('done');
    expect(result.stderr).toMatch(/No such file/);
  });

  it('reads and writes the workspace', async () => {
    const result = await sh('pwd; echo hi > out.txt');
    expect(result.stdout.trim()).toBe('/workspace');
    expect(fs.readFileSync(path.join(workspace, 'out.txt'), 'utf8')).toBe(
      'hi\n'
    );
  });

  it('does not inherit the daemon environment', async () => {
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      const result = await sh('echo "[$AI_OFFICE_TEST_SECRET]"');
      expect(result.stdout.trim()).toBe('[]');
    } finally {
      delete process.env.AI_OFFICE_TEST_SECRET;
    }
  });

  it('kills a runaway script at its timeout', async () => {
    const result = await sh('while :; do :; done', 500);
    expect(result.timedOut).toBe(true);
  });

  it('runs a program by its path, whatever the PATH inside', async () => {
    const result = await new BwrapRunner(execConfig()).run({
      cmd: '/usr/bin/env',
      env: { PATH: '/nowhere' },
      workspace,
      timeoutMs: 10_000,
    });
    expect(result).toMatchObject({ stderr: '', exitCode: 0 });
  });

  // Some systems let only bubblewrap itself be root in a namespace
  const root =
    process.env.AI_OFFICE_REQUIRE_BWRAP === 'true' ||
    spawnSync('unshare', [
      '--user',
      '--map-root-user',
      '--uts',
      'hostname',
      'x',
    ]).status === 0;
  it.skipIf(!root)(
    'has no rights, also when the office runs as root',
    async () => {
      const binary = path.join(outside, 'as-root');
      fs.writeFileSync(
        binary,
        '#!/bin/sh\nexec unshare --user --map-root-user bwrap "$@"\n',
        { mode: 0o755 }
      );
      for (const as of [{}, { binary }]) {
        const { stdout } = await new BwrapRunner(execConfig(), as).run({
          cmd: 'grep',
          args: ['-E', '^Cap(Prm|Eff|Amb|Bnd)', '/proc/self/status'],
          workspace,
          timeoutMs: 10_000,
        });
        const sets = stdout.trim().split('\n');
        expect(sets).toHaveLength(4);
        for (const set of sets) expect(set).toMatch(/\t0+$/);
      }
    }
  );

  it('has no network', async () => {
    const server = net.createServer(socket => socket.end('canary'));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as net.AddressInfo;
    try {
      // This computer reaches it, so it is the sandbox that doesn't
      const socket = net.connect(port, '127.0.0.1');
      expect(String((await once(socket, 'data'))[0])).toBe('canary');
      const result = await runner.run({
        cmd: 'bash',
        args: [
          '-c',
          `cat < /dev/tcp/127.0.0.1/${port} || echo blocked
           echo > /dev/udp/192.0.2.1/53 || echo blocked
           tail -n +3 /proc/net/dev | grep -v '^ *lo:'`,
        ],
        workspace,
        timeoutMs: 10_000,
      });
      expect(result.stdout).toBe('blocked\nblocked\n');
      expect(result.stderr).toMatch(/Connection refused/);
      expect(result.stderr).toMatch(/Network is unreachable/);
    } finally {
      server.close();
    }
  });

  it('cannot move a folder with a protected path in it', async () => {
    const project = tempDir('bwrap-move');
    try {
      const { first, second } = await moveProtectedFolders(runner, project);

      expect(first.stdout).toBe(
        'writable\nconfig/secrets\npackages/api\nsub/.git\n'
      );
      expect(second.stdout).toBe('done\n');
      expect(
        fs.readFileSync(path.join(project, 'packages/api/.env'), 'utf8')
      ).toBe('secret-env');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('keeps the git folder of a .git file, and refuses a link', async () => {
    const project = tempDir('bwrap-linked-git');
    try {
      const { file, link } = await changeLinkedGit(runner, project);

      expect(file.stdout).toBe('read-only\nstays\nstays\n');
      expect(fs.readdirSync(path.join(project, '.bare/hooks'))).toEqual([]);
      expect(link).toMatchObject({ exitCode: null, unprotectable: true });
      expect(link.stderr).toMatch(/\.git is a link/);
      expect(fs.existsSync(path.join(project, 'ran'))).toBe(false);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('hides what a link named .env leads to', async () => {
    const project = tempDir('bwrap-linked-env');
    try {
      const result = await useLinkedSecret(runner, project);

      expect(result.stdout).toBe('[]\nstays\nstays\n');
      expect(fs.readFileSync(path.join(project, '.env'), 'utf8')).toBe(
        'secret'
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it.each(GIT_CASES)(
    'cannot plant a program for git in $name',
    async one => {
      const root = tempDir('bwrap-git-uses');
      try {
        expect(await plantForGit(runner, root, one)).toEqual({
          said: 'done\n',
          ran: false,
        });
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
    180_000
  );

  it('keeps the files beside a database that a link leads to', async () => {
    const project = tempDir('bwrap-linked-database');
    try {
      const result = await useLinkedDatabase(runner, project);

      expect(result.stdout).toBe('[]\nstays\n');
      expect(fs.readdirSync(path.join(project, 'shut'))).toEqual(['b.db']);
      expect(fs.readFileSync(path.join(project, 'open/a.db-wal'), 'utf8')).toBe(
        'secret'
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);

  it("runs husky's scripts, and tells its installer to leave them", async () => {
    const project = tempDir('bwrap-husky');
    try {
      fs.mkdirSync(path.join(project, '.husky'));
      fs.writeFileSync(
        path.join(project, '.husky/pre-commit'),
        'echo checked > checks; cat checks; echo "$HUSKY"'
      );
      const result = await runner.run({
        cmd: 'sh',
        args: ['.husky/pre-commit'],
        workspace: project,
        timeoutMs: 60_000,
      });

      expect(result.stdout).toBe('checked\n0\n');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);

  it('hides what a link named .env led to once code removed the link', async () => {
    const project = tempDir('bwrap-removed-link');
    try {
      expect(await removeSecretLinks(runner, project)).toEqual(
        Array(4).fill('done\n')
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);

  it('waits for a run that mounts something else', async () => {
    const project = tempDir('bwrap-waits');
    try {
      const second = await runWhileMountsDiffer(runner, project);

      expect(second.stdout).toBe('after\n');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 40_000);

  it('runs beside a run that mounts the same', async () => {
    const project = tempDir('bwrap-beside');
    try {
      expect(await runTwoBesideEachOther(runner, project)).toEqual([
        'met',
        'met',
      ]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 40_000);
});

describe.skipIf(!bwrapWorks())('BwrapRunner stopped while it starts', () => {
  // Setting up a sandbox takes seconds on a busy computer
  vi.setConfig({ testTimeout: 90_000 });

  let dir: string;
  const holding: number[] = [];

  beforeEach(() => {
    dir = tempDir('bwrap-stop');
  });

  afterEach(() => {
    vi.useRealTimers();
    // Only there when a test failed: they are held for good
    for (const pid of holding.splice(0)) {
      if (alive(pid)) process.kill(pid, 'SIGKILL');
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /**
   * A bwrap whose sandbox never gets set up: it waits for something to read
   * from a pipe that stays empty, so it has not yet tied itself to bwrap.
   * That is the moment the race is about, made as long as we like.
   */
  function heldBwrap(before = ''): string {
    const binary = path.join(dir, 'bwrap');
    fs.writeFileSync(
      binary,
      `#!/bin/sh
echo $$ > '${dir}/pid'
${before}
mkfifo '${dir}/hold'
# In place of the pipe the daemon releases the sandbox with
exec 4<>'${dir}/hold'
exec bwrap "$@"
`,
      { mode: 0o755 }
    );
    return binary;
  }

  /** The process inside the sandbox of the held bwrap, once there is one. */
  async function sandbox(): Promise<number> {
    const outer = await until(() => Number(read(`${dir}/pid`)) || undefined);
    // The wrapper has children of its own until it becomes bwrap
    await until(
      () => read(`/proc/${outer}/cmdline`).startsWith('bwrap\0') || undefined
    );
    const inner = await until(
      () => Number(read(`/proc/${outer}/task/${outer}/children`)) || undefined
    );
    holding.push(inner);
    // It waits there once its own root is in place. Killing bwrap before that
    // sometimes takes it along, which is not the case these tests are about
    await until(() => {
      const points = read(`/proc/${inner}/mountinfo`)
        .split('\n')
        .map(line => line.split(' ')[4] ?? '');
      return (
        (points.includes('/workspace') &&
          !points.some(point => /^\/(new|old)root/.test(point)) &&
          read(`/proc/${inner}/stat`).includes(') S ')) ||
        undefined
      );
    });
    return inner;
  }

  const run = (binary: string, signal?: AbortSignal, timeoutMs = 60_000) =>
    new BwrapRunner(execConfig(), { binary }).run({
      cmd: 'touch',
      args: ['ran'],
      workspace: dir,
      timeoutMs,
      signal,
    });

  it('ends the sandbox too', async () => {
    const abort = new AbortController();
    const running = run(heldBwrap(), abort.signal);
    const inner = await sandbox();
    abort.abort();

    const result = await running;
    expect(result.stderr).toMatch(/interrupted/);
    // Gone by the time the run is reported as ended
    expect(alive(inner)).toBe(false);
  });

  it('ends the sandbox at a timeout', async () => {
    // The time limit passes when we say so, not before the sandbox is there
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const running = run(heldBwrap());
    const inner = await sandbox();
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();

    expect((await running).timedOut).toBe(true);
    expect(alive(inner)).toBe(false);
  });

  it('ends the sandbox when bwrap is killed by someone else', async () => {
    const running = run(heldBwrap());
    const inner = await sandbox();
    process.kill(Number(read(`${dir}/pid`)), 'SIGKILL');

    expect((await running).exitCode).toBeNull();
    expect(alive(inner)).toBe(false);
  });

  it('returns only when what the command left behind has ended', async () => {
    // Without --die-with-parent the sandbox outlives bwrap for as long as
    // anything runs in it, as it briefly does with it
    const binary = path.join(dir, 'bwrap');
    fs.writeFileSync(
      binary,
      `#!/bin/sh
for a; do shift; [ "$a" = --die-with-parent ] || set -- "$@" "$a"; done
exec bwrap "$@"
`,
      { mode: 0o755 }
    );
    // Longer than the test may take, so only ending it gets the test done
    const tag = `120.${process.pid}`;

    const result = await new BwrapRunner(execConfig(), { binary }).run({
      cmd: 'sh',
      args: ['-c', `sleep ${tag} >/dev/null 2>&1 </dev/null &`],
      workspace: dir,
      timeoutMs: 60_000,
    });

    const left = fs
      .readdirSync('/proc')
      .filter(pid => /^\d+$/.test(pid))
      .filter(pid => read(`/proc/${pid}/cmdline`).split('\0').includes(tag))
      .map(Number)
      .filter(alive);
    holding.push(...left);
    expect(result.exitCode).toBe(0);
    expect(left).toEqual([]);
  });

  it('ends a sandbox that still runs before it says it has ended', async () => {
    const args = await new BwrapRunner(execConfig()).buildArgs({
      cmd: 'sh',
      args: ['-c', 'echo up; exec sleep 120'],
      workspace: dir,
      timeoutMs: 1000,
    });
    const bwrap = spawn('bwrap', [...GUARD_ARGS, ...args], {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    const guard = guardSandbox(bwrap);
    await once(bwrap.stdout, 'data');
    const inner = Number(read(`/proc/${bwrap.pid}/task/${bwrap.pid}/children`));
    holding.push(inner);

    expect(await guard.ended()).toBeUndefined();
    expect(alive(inner)).toBe(false);
  });

  /** Kills bwrap as soon as it has made the process inside. */
  async function orphan(mark: string[]) {
    const args = await new BwrapRunner(execConfig()).buildArgs({
      cmd: 'sleep',
      args: ['120'],
      workspace: dir,
      timeoutMs: 1000,
    });
    const bwrap = spawn('bwrap', [...GUARD_ARGS, ...mark, ...args], {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    const gone = once(bwrap, 'exit');
    const children = `/proc/${bwrap.pid}/task/${bwrap.pid}/children`;
    // No waiting in between: the moment is short
    const end = Date.now() + 10_000;
    while (read(children) === '' && Date.now() < end);
    const inner = Number(read(children));
    holding.push(inner);
    bwrap.kill('SIGKILL');
    return { bwrap, gone, inner };
  }

  it('ends what bwrap left when it was killed before it said so', async () => {
    const mark = markOf(undefined, `test-${process.pid}`);
    const { bwrap, gone, inner } = await orphan(mark);
    const guard = guardSandbox(bwrap, mark);
    // What bwrap may have said already is not heard
    bwrap.stdio[3]?.destroy();
    await gone;
    expect(alive(inner)).toBe(true);

    expect(await guard.ended()).toBeUndefined();
    expect(alive(inner)).toBe(false);
  });

  it('ends what this office left behind, and nothing of another', async () => {
    const id = `test-${process.pid}`;
    const [mine, other] = [
      await orphan(markOf(id, 'a')),
      await orphan(markOf(`${id}-other`, 'a')),
    ];
    await Promise.all([mine.gone, other.gone]);

    const service = new ExecutionService(execConfig({ runner: 'bwrap' }));
    service.claim(id);
    await service.runner();

    expect(alive(mine.inner)).toBe(false);
    expect(alive(other.inner)).toBe(true);
    expect(await endLeftovers(`${id}-other`)).toEqual({ ended: 1, left: [] });
  });

  it('runs nothing on when the office itself is killed', async () => {
    const id = `killed-${process.pid}`;
    const tag = `121.${process.pid}`;
    const runs = () =>
      fs
        .readdirSync('/proc')
        .filter(pid => /^\d+$/.test(pid))
        .filter(pid => read(`/proc/${pid}/cmdline`) === `sleep\0${tag}\0`);
    try {
      // From before there is a sandbox until after the command runs
      await Promise.all(
        Array.from({ length: 12 }, async (_, i) => {
          const office = spawn(
            process.execPath,
            [
              ...['--import', 'tsx', path.join(__dirname, 'office-to-kill.ts')],
              ...[id, dir, `exec sleep ${tag}`],
            ],
            { stdio: ['ignore', 'pipe', 'inherit'] }
          );
          await once(office.stdout, 'data');
          await delay(i * 60);
          const gone = once(office, 'exit');
          office.kill('SIGKILL');
          await gone;
        })
      );
      // Time for what was starting to get to its command
      await delay(5000);
      expect(runs()).toEqual([]);
    } finally {
      expect((await endLeftovers(id)).left).toEqual([]);
    }
  });

  it('waits for the sandbox to be reported before it stops bwrap', async () => {
    const abort = new AbortController();
    const running = run(
      heldBwrap(
        `n=0; while [ ! -e '${dir}/go' ] && [ $n -lt 200 ]; do sleep 0.05; n=$((n+1)); done; touch '${dir}/went-on'`
      ),
      abort.signal
    );
    const outer = await until(() => Number(read(`${dir}/pid`)) || undefined);
    abort.abort();
    fs.writeFileSync(`${dir}/go`, '');

    expect((await running).stderr).toMatch(/interrupted/);
    expect(alive(outer)).toBe(false);
    // Not killed while it had yet to report the sandbox
    expect(fs.existsSync(`${dir}/went-on`)).toBe(true);
    // The command was never let go
    expect(fs.existsSync(`${dir}/ran`)).toBe(false);
  });
});

function read(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Whether a process is there and has not ended. */
function alive(pid: number): boolean {
  const stat = read(`/proc/${pid}/stat`);
  return stat !== '' && !/\) [ZX] /.test(stat);
}

/** The first value other than undefined, within 30 seconds. */
async function until<T>(look: () => T | undefined): Promise<T> {
  for (let i = 0; i < 1500; i++) {
    const value = look();
    if (value !== undefined) return value;
    // Not faked along with the timers of a run
    await delay(20);
  }
  throw new Error('Nothing to see after 30 seconds');
}
