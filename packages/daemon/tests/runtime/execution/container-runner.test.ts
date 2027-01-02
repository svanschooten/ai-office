import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import {
  TEST_IMAGE,
  WARM_UP_TIMEOUT_MS,
  changeLinkedGit,
  dockerWithImage,
  engineCalls,
  execConfig,
  fakeEngine,
  nextWait,
  moveProtectedFolders,
  GIT_CASES,
  plantForGit,
  runTwoBesideEachOther,
  runWhileMountsDiffer,
  tempDir,
  removeSecretLinks,
  useLinkedDatabase,
  useLinkedSecret,
  warmUpDocker,
  writeAfterReplace,
} from './helpers';

function valueAfter(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

describe('ContainerRunner arguments', () => {
  const workspace = tempDir('container-args');
  const runner = new ContainerRunner('docker', execConfig(), {
    uid: 1000,
    gid: 1000,
  });
  let args: string[];
  beforeAll(async () => {
    args = await runner.buildArgs(
      {
        cmd: 'node',
        args: ['-e', '1'],
        workspace,
        cwd: 'src',
        timeoutMs: 1000,
      },
      'test-name'
    );
  });

  it('mounts only the project folder', () => {
    expect(args.filter(a => a === '--volume' || a === '-v')).toEqual([]);
    const [first, ...others] = args.filter((_, i) => args[i - 1] === '--mount');
    expect(first).toBe(`type=bind,source=${workspace},target=/workspace`);
    // The rest protects what is in it
    for (const mount of others) {
      expect(mount).toContain(`source=${workspace}/.ai-office`);
    }
    expect(valueAfter(args, '--workdir')).toBe('/workspace/src');
  });

  it('mounts what the user attached read-only, with the office folder', async () => {
    const attachments = path.join(workspace, '.ai-office/attachments');
    fs.mkdirSync(attachments, { recursive: true });
    fs.writeFileSync(path.join(attachments, 'a.txt'), 'sent');
    const mounts = (
      await runner.buildArgs(
        { cmd: 'ls', workspace, timeoutMs: 1000 },
        'with-files'
      )
    ).filter((_, i, all) => all[i - 1] === '--mount');
    expect(mounts).toContain(
      `type=bind,source=${workspace}/.ai-office,target=/workspace/.ai-office,readonly`
    );
    // Nothing writable is put over it
    expect(
      mounts.filter(m => m.includes('attachments') && !m.includes('readonly'))
    ).toEqual([]);
  });

  it('takes no option for an image', async () => {
    const request = {
      cmd: 'node',
      args: ['alpine'],
      image: '--volume=/:/host',
      workspace,
      timeoutMs: 1000,
    };
    await expect(runner.buildArgs(request, 'x')).rejects.toThrow(
      'Not an image'
    );
  });

  it('locks the container down', () => {
    expect(valueAfter(args, '--network')).toBe('none');
    expect(args).toContain('--read-only');
    expect(valueAfter(args, '--cap-drop')).toBe('ALL');
    expect(valueAfter(args, '--security-opt')).toBe('no-new-privileges');
    expect(valueAfter(args, '--user')).toBe('1000:1000');
    expect(valueAfter(args, '--memory')).toBe('512m');
    expect(valueAfter(args, '--memory-swap')).toBe('512m');
    expect(valueAfter(args, '--cpus')).toBe('1');
    expect(valueAfter(args, '--pids-limit')).toBe('256');
    expect(args).not.toContain('--privileged');
  });

  it('mounts each folder above a protected path onto itself', async () => {
    const project = tempDir('container-locked');
    try {
      fs.mkdirSync(path.join(project, 'packages'));
      fs.writeFileSync(path.join(project, 'packages/.env'), 'x');

      const locked = await runner.buildArgs(
        { cmd: 'true', workspace: project, timeoutMs: 1000 },
        'n'
      );

      expect(locked).toContain(
        `type=bind,source=${project}/packages,target=/workspace/packages`
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('runs the command from the configured image', () => {
    expect(args.slice(-4)).toEqual(['node', 'node:22-bookworm', '-e', '1']);
    expect(valueAfter(args, '--entrypoint')).toBe('node');
  });

  it('never passes the daemon environment', async () => {
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      const withEnv = await runner.buildArgs(
        { cmd: 'env', workspace, timeoutMs: 1000, env: { EXTRA: '1' } },
        'n'
      );
      const envs = withEnv.filter((_, i) => withEnv[i - 1] === '--env');
      expect(envs).toEqual([
        'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        'HOME=/tmp',
        'LANG=C.UTF-8',
        'EXTRA=1',
      ]);
    } finally {
      delete process.env.AI_OFFICE_TEST_SECRET;
    }
  });

  it('opens a network and takes a per-request image when asked', async () => {
    const request = {
      cmd: 'true',
      workspace,
      timeoutMs: 1000,
      image: 'python:3',
    };
    const own = await runner.buildArgs(
      { ...request, network: 'own_network' },
      'n'
    );
    expect(valueAfter(own, '--network')).toBe('bridge');
    expect(own).toContain('python:3');

    // The internet only: never without the container that has the rules
    const egress = { ...request, network: 'egress' as const };
    await expect(runner.buildArgs(egress, 'n')).rejects.toThrow(
      'network of its own'
    );
    const args = await runner.buildArgs(egress, 'n', [], 'holder');
    expect(valueAfter(args, '--network')).toBe('container:holder');
  });

  it('runs as nobody when the daemon is root', async () => {
    const root = new ContainerRunner('docker', execConfig(), {
      uid: 0,
      gid: 0,
    });
    const rootArgs = await root.buildArgs(
      { cmd: 'true', workspace, timeoutMs: 1000 },
      'n'
    );
    expect(valueAfter(rootArgs, '--user')).toBe('65534:65534');
  });

  it('keeps the host user id with rootless podman', async () => {
    const podman = new ContainerRunner('podman', execConfig(), {
      uid: 1000,
      gid: 1000,
    });
    const podmanArgs = await podman.buildArgs(
      { cmd: 'true', workspace, timeoutMs: 1000 },
      'n'
    );
    expect(valueAfter(podmanArgs, '--userns')).toBe('keep-id');
  });

  it('never pulls inside the timed run', () => {
    expect(valueAfter(args, '--pull')).toBe('never');
  });

  it('keeps git and the office folder read-only and hides secrets', async () => {
    const ws = tempDir('container-protected');
    try {
      fs.mkdirSync(path.join(ws, '.git/hooks'), { recursive: true });
      fs.mkdirSync(path.join(ws, '.ai-office/lancedb'), { recursive: true });
      fs.writeFileSync(path.join(ws, '.env'), 'TOKEN=secret');
      fs.writeFileSync(path.join(ws, '.ai-office/w.db'), '');
      const mounts = (
        await runner.buildArgs(
          { cmd: 'true', workspace: ws, timeoutMs: 1000 },
          'n'
        )
      ).filter((_, i, all) => all[i - 1] === '--mount');
      expect(mounts).toEqual(
        expect.arrayContaining([
          `type=bind,source=${ws},target=/workspace`,
          `type=bind,source=${ws}/.git,target=/workspace/.git,readonly`,
          'type=bind,source=/dev/null,target=/workspace/.env,readonly',
          'type=bind,source=/dev/null,target=/workspace/.ai-office/w.db,readonly',
          'type=tmpfs,target=/workspace/.ai-office/lancedb,tmpfs-size=4k,tmpfs-mode=0500',
          `type=bind,source=${ws}/.ai-office,target=/workspace/.ai-office,readonly`,
        ])
      );
      expect(mounts).toHaveLength(6);
      // The workspace is mounted first, so the others are layered over it,
      // and what is hidden in the office folder goes over that folder
      expect(mounts[0]).toBe(`type=bind,source=${ws},target=/workspace`);
      const office = mounts.findIndex(m => m.includes('/.ai-office,readonly'));
      for (const hidden of ['w.db', 'lancedb']) {
        expect(mounts.findIndex(m => m.includes(hidden))).toBeGreaterThan(
          office
        );
      }
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });

  it('runs as container root with rootless docker', async () => {
    const rootless = new ContainerRunner('docker', execConfig(), {
      uid: 1000,
      gid: 1000,
      rootless: true,
    });
    const rootlessArgs = await rootless.buildArgs(
      { cmd: 'true', workspace, timeoutMs: 1000 },
      'n'
    );
    expect(valueAfter(rootlessArgs, '--user')).toBe('0:0');
    expect(valueAfter(rootlessArgs, '--cap-drop')).toBe('ALL');
    expect(rootlessArgs).not.toContain('--userns');
  });

  it('refuses workspace paths that break the mount syntax', async () => {
    const parent = tempDir('container-quote');
    const odd = path.join(parent, 'my"proj');
    fs.mkdirSync(odd);
    try {
      const result = await runner.run({
        cmd: 'true',
        workspace: odd,
        timeoutMs: 1000,
      });
      expect(result.exitCode).toBeNull();
      expect(result.stderr).toMatch(/unsupported characters/);
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  });

  it('refuses working directories outside the workspace', async () => {
    const result = await runner.run({
      cmd: 'true',
      workspace,
      cwd: '../',
      timeoutMs: 1000,
    });
    expect(result.exitCode).toBeNull();
    expect(result.stderr).toMatch(/leaves the workspace/);
  });
});

describe.skipIf(process.platform === 'win32')(
  'ContainerRunner engine calls',
  () => {
    it('starts nothing when cancelled while the files are looked through', async () => {
      const dir = tempDir('fake-engine-abort');
      try {
        const runner = new ContainerRunner('docker', execConfig(), {
          binary: fakeEngine(dir),
          uid: 1000,
        });
        const abort = new AbortController();
        const running = runner.run({
          cmd: 'node',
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

    it('pulls a missing image once, outside the run timeout', async () => {
      const dir = tempDir('fake-engine-pull');
      try {
        const runner = new ContainerRunner('docker', execConfig(), {
          binary: fakeEngine(dir),
          uid: 1000,
        });
        await Promise.all([
          runner.ensureImage('img:1'),
          runner.ensureImage('img:1'),
        ]);
        await runner.ensureImage('img:1');
        expect(engineCalls(dir)).toEqual([
          'image inspect --format {{.Id}} img:1',
          'pull img:1',
        ]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('stops waiting for an image when cancelled, and keeps pulling it', async () => {
      const dir = tempDir('fake-engine-slow-pull');
      try {
        const binary = path.join(dir, 'docker');
        fs.writeFileSync(
          binary,
          `#!/bin/sh
echo "$*" >> '${dir}/calls.log'
case "$1" in
  image) exit 1 ;;
  pull) while [ ! -e '${dir}/go' ]; do sleep 0.05; done ;;
esac
exit 0
`,
          { mode: 0o755 }
        );
        const runner = new ContainerRunner('docker', execConfig(), {
          binary,
          uid: 1000,
        });
        const stop = new AbortController();
        const running = runner.run({
          cmd: 'node',
          image: 'img:1',
          workspace: dir,
          timeoutMs: 5000,
          signal: stop.signal,
        });
        await vi.waitFor(() =>
          expect(engineCalls(dir)).toContain('pull img:1')
        );
        stop.abort();
        // The pull hasn't ended yet
        await running;
        expect(engineCalls(dir).some(c => c.startsWith('run '))).toBe(false);

        fs.writeFileSync(path.join(dir, 'go'), '');
        await runner.ensureImage('img:1');
        expect(engineCalls(dir).filter(c => c === 'pull img:1')).toHaveLength(
          1
        );
      } finally {
        fs.writeFileSync(path.join(dir, 'go'), '');
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }, 10_000);

    it('force-removes the container repeatedly after a timeout', async () => {
      const dir = tempDir('fake-engine-timeout');
      try {
        const runner = new ContainerRunner('docker', execConfig(), {
          binary: fakeEngine(dir),
          uid: 1000,
        });
        const result = await runner.run({
          cmd: 'node',
          workspace: dir,
          timeoutMs: 300,
        });
        expect(result.timedOut).toBe(true);
        // Removal is retried a second apart, and done before the result is in
        const calls = engineCalls(dir);
        const name = calls
          .find(c => c.startsWith('run '))!
          .match(/--name (\S+)/)![1];
        expect(calls.filter(c => c === `rm --force ${name}`)).toHaveLength(3);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }, 10_000);

    it.each([
      ['fails', 'cannot connect to the engine', true],
      ['finds no container', 'Error: No such container: x', false],
    ])(
      'says whether it is gone when removal %s',
      async (_, error, left) => {
        const dir = tempDir('fake-engine-rm');
        try {
          const binary = path.join(dir, 'docker');
          fs.writeFileSync(
            binary,
            `#!/bin/sh
echo "$*" >> '${dir}/calls.log'
case "$1" in
  run) exec sleep 30 ;;
  rm) echo '${error}' >&2; exit 1 ;;
esac
exit 0
`,
            { mode: 0o755 }
          );
          const abort = new AbortController();
          const running = new ContainerRunner('docker', execConfig(), {
            binary,
          }).run({
            cmd: 'node',
            workspace: dir,
            timeoutMs: 60_000,
            signal: abort.signal,
          });
          await vi.waitFor(
            () => expect(engineCalls(dir).join()).toContain('run '),
            { timeout: 15_000 }
          );
          abort.abort();

          const result = await running;
          expect(
            result.stderr.includes('Could not remove container ai-office-exec-')
          ).toBe(left);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      },
      30_000
    );

    it('holds its turn until a stopped container is removed', async () => {
      const dir = tempDir('fake-engine-turns');
      const until = async (found: () => boolean) => {
        while (!found()) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      };
      const calls = () =>
        engineCalls(dir)
          .map(c => c.split(' ')[0])
          .filter(c => c === 'run' || c === 'rm');
      try {
        fs.mkdirSync(path.join(dir, 'packages'));
        fs.writeFileSync(path.join(dir, 'packages/.env'), 'x');
        const runner = new ContainerRunner('docker', execConfig(), {
          binary: fakeEngine(dir),
          uid: 1000,
        });
        const run = (abort: AbortController, forbiddenPaths?: string[]) =>
          runner.run({
            cmd: 'node',
            workspace: dir,
            timeoutMs: 60_000,
            signal: abort.signal,
            ...(forbiddenPaths === undefined ? {} : { forbiddenPaths }),
          });
        const [one, two] = [new AbortController(), new AbortController()];

        const first = run(one);
        await until(() => calls().includes('run'));
        const waits = nextWait();
        // It mounts something else, so it waits
        const second = run(two, ['packages/']);
        await waits;
        one.abort();
        await first;
        await until(() => calls().filter(c => c === 'run').length === 2);
        two.abort();
        await second;

        expect(calls().slice(0, 5)).toEqual(['run', 'rm', 'rm', 'rm', 'run']);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }, 20_000);
  }
);

const dockerAvailable = dockerWithImage();

describe.skipIf(!dockerAvailable)('ContainerRunner with docker', () => {
  let workspace: string;
  let outside: string;
  let marker: string;
  const runner = new ContainerRunner(
    'docker',
    execConfig({ image: TEST_IMAGE })
  );

  beforeAll(async () => {
    await warmUpDocker();
    workspace = tempDir('container-ws');
    outside = tempDir('container-outside');
    marker = path.join(outside, 'host-secret.txt');
    fs.writeFileSync(marker, 'host secret');
  }, WARM_UP_TIMEOUT_MS + 10_000);

  afterAll(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  const node = (code: string, timeoutMs = 60_000) =>
    runner.run({ cmd: 'node', args: ['-'], stdin: code, workspace, timeoutMs });

  it('keeps the node:vm escape away from the host process', async () => {
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      const result = await node(
        `const p = console.log.constructor('return process')();
         console.log(JSON.stringify({ secret: p.env.AI_OFFICE_TEST_SECRET ?? null, cwd: p.cwd() }));`
      );
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        secret: null,
        cwd: '/workspace',
      });
    } finally {
      delete process.env.AI_OFFICE_TEST_SECRET;
    }
  }, 120_000);

  it('cannot read host files outside /workspace', async () => {
    const result = await runner.run({
      cmd: 'node',
      args: [
        '-e',
        `const fs = require('fs');
         console.log(fs.existsSync(${JSON.stringify(marker)}));
         console.log(fs.readFileSync('/etc/passwd', 'utf8'));`,
      ],
      workspace,
      timeoutMs: 60_000,
    });
    expect(result.exitCode).toBe(0);
    const [exists, ...passwd] = result.stdout.split('\n');
    expect(exists).toBe('false');
    expect(passwd.join('\n')).not.toContain(`${os.userInfo().username}:`);
  }, 120_000);

  it('writes to /workspace as the host user and nowhere else', async () => {
    const result = await node(
      `const fs = require('fs');
       fs.writeFileSync('/workspace/out.txt', 'hi');
       try { fs.writeFileSync('/etc/evil', 'x'); console.log('root fs writable'); }
       catch (e) { console.log(e.code); }`
    );
    expect(result.stdout.trim()).toBe('EROFS');
    const written = path.join(workspace, 'out.txt');
    expect(fs.readFileSync(written, 'utf8')).toBe('hi');
    expect(fs.statSync(written).uid).toBe(process.getuid?.());
  }, 120_000);

  it('cannot make up the office folder where there was none', async () => {
    const office = path.join(workspace, '.ai-office');
    fs.rmSync(office, { recursive: true, force: true });
    try {
      const result = await node(
        `const fs = require('fs');
         for (const make of [
           () => fs.mkdirSync('.ai-office/positions'),
           () => fs.writeFileSync('.ai-office/checks.yaml', 'x'),
         ]) {
           try { make(); console.log('made'); }
           catch (e) { console.log(e.code); }
         }`
      );
      expect(result.stdout).toBe('EROFS\nEROFS\n');
    } finally {
      fs.rmSync(office, { recursive: true, force: true });
    }
  }, 120_000);

  it('cannot plant git hooks or read secrets', async () => {
    fs.mkdirSync(path.join(workspace, '.git/hooks'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.git/HEAD'), 'ref: refs/heads/main');
    fs.writeFileSync(path.join(workspace, '.env'), 'TOKEN=secret');
    try {
      const result = await node(
        `const fs = require('fs');
         console.log(fs.readFileSync('.git/HEAD', 'utf8'));
         try { fs.writeFileSync('.git/hooks/post-checkout', 'evil'); console.log('hook written'); }
         catch (e) { console.log(e.code); }
         console.log(JSON.stringify(fs.readFileSync('.env', 'utf8')));
         // Writes to the hidden file are discarded
         fs.writeFileSync('.env', 'overwritten');`
      );
      expect(result.stdout.trim().split('\n')).toEqual([
        'ref: refs/heads/main',
        'EROFS',
        '""',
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
  }, 120_000);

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
  }, 120_000);

  it('keeps files in the office folder hidden', async () => {
    const office = path.join(workspace, '.ai-office');
    fs.mkdirSync(path.join(office, 'lancedb'), { recursive: true });
    fs.writeFileSync(path.join(office, 'lancedb/table'), 'secret');
    fs.writeFileSync(path.join(office, 'w.db'), 'secret');
    try {
      const result = await node(
        `const fs = require('fs');
         console.log(JSON.stringify(fs.readFileSync('.ai-office/w.db', 'utf8')));
         console.log(fs.existsSync('.ai-office/lancedb/table'));`
      );
      expect(result.stdout).toBe('""\nfalse\n');
    } finally {
      fs.rmSync(office, { recursive: true, force: true });
    }
  }, 120_000);

  it('has no network by default', async () => {
    const result = await node(
      `require('dns').lookup('example.com', err => console.log(err ? 'blocked' : 'reachable'));
       const socket = require('net').connect(443, '1.1.1.1');
       socket.on('connect', () => { console.log('connected'); socket.end(); });
       socket.on('error', e => console.log(e.code));`
    );
    // The connect fails with whatever code this kernel gives (ENETUNREACH…)
    const [code, lookup] = result.stdout.trim().split('\n').sort();
    expect(lookup).toBe('blocked');
    expect(code).toMatch(/^E[A-Z]+$/);
  }, 120_000);

  it('stops a fork bomb at its process limit', async () => {
    const small = new ContainerRunner(
      'docker',
      execConfig({ image: TEST_IMAGE, pids: 32 })
    );
    const result = await small.run({
      cmd: 'node',
      args: ['-'],
      stdin: `const { spawn } = require('child_process');
        let started = 0, refused = 0;
        for (let i = 0; i < 100; i++) {
          try {
            const child = spawn('sleep', ['5'], { stdio: 'ignore' });
            if (child.pid === undefined) refused++; else started++;
            child.on('error', () => {});
          } catch { refused++; }
        }
        console.log(JSON.stringify({ started, refused }));
        process.exit(0);`,
      workspace,
      timeoutMs: 60_000,
    });
    const { started, refused } = JSON.parse(result.stdout);
    expect(started).toBeLessThan(32);
    expect(refused).toBeGreaterThan(0);
  }, 120_000);

  it('kills a runaway script at its timeout', async () => {
    const result = await node('while (true) {}', 3000);
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  }, 120_000);

  it('kills a runaway script at its memory limit', async () => {
    const small = new ContainerRunner(
      'docker',
      execConfig({ image: TEST_IMAGE, memory_mb: 64 })
    );
    const result = await small.run({
      cmd: 'node',
      args: ['-e', 'const a = []; while (true) a.push(Buffer.alloc(1e6, 1));'],
      workspace,
      timeoutMs: 60_000,
    });
    expect(result.timedOut).toBe(false);
    expect(result.exitCode).toBe(137);
    expect(result.stderr).toMatch(/memory limit/);
  }, 120_000);

  it('gets no more of the processor than its limit', async () => {
    const small = new ContainerRunner(
      'docker',
      execConfig({ image: TEST_IMAGE, cpus: 0.2 })
    );
    const result = await small.run({
      cmd: 'node',
      args: [
        '-e',
        `const { readFileSync } = require('fs');
         const start = Date.now();
         while (Date.now() - start < 1000);
         console.log(readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim());
         console.log(readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8'));`,
      ],
      workspace,
      timeoutMs: 60_000,
    });
    // What the kernel holds it to, and that it was held back
    expect(result.stdout).toMatch(/^20000 100000\n/);
    expect(result.stdout).toMatch(/^nr_throttled [1-9]/m);
  }, 120_000);

  it('cannot move a folder with a protected path in it', async () => {
    const project = tempDir('container-move');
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
  }, 180_000);

  it('keeps the git folder of a .git file, and refuses a link', async () => {
    const project = tempDir('container-linked-git');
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
  }, 180_000);

  it('hides what a link named .env leads to', async () => {
    const project = tempDir('container-linked-env');
    try {
      const result = await useLinkedSecret(runner, project);

      expect(result.stdout).toBe('[]\nstays\nstays\n');
      expect(fs.readFileSync(path.join(project, '.env'), 'utf8')).toBe(
        'secret'
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);

  it.each(GIT_CASES)(
    'cannot plant a program for git in $name',
    async one => {
      const root = tempDir('container-git-uses');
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
    const project = tempDir('container-linked-database');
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
    const project = tempDir('container-husky');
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
    const project = tempDir('container-removed-link');
    try {
      expect(await removeSecretLinks(runner, project)).toEqual(
        Array(4).fill('done\n')
      );
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);

  it('waits for a run that mounts something else', async () => {
    const project = tempDir('container-waits');
    try {
      const second = await runWhileMountsDiffer(runner, project);

      expect(second.stdout).toBe('after\n');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);

  it('runs beside a run that mounts the same', async () => {
    const project = tempDir('container-beside');
    try {
      expect(await runTwoBesideEachOther(runner, project)).toEqual([
        'met',
        'met',
      ]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 180_000);
});
