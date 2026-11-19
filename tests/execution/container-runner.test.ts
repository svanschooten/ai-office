import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ContainerRunner } from '../../src/execution/container-runner';
import { TEST_IMAGE, dockerWithImage, execConfig, tempDir } from './helpers';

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
  const args = runner.buildArgs(
    { cmd: 'node', args: ['-e', '1'], workspace, cwd: 'src', timeoutMs: 1000 },
    'test-name'
  );

  it('mounts only the project folder', () => {
    expect(
      args.filter(a => a === '--mount' || a === '--volume' || a === '-v')
    ).toEqual(['--mount']);
    expect(valueAfter(args, '--mount')).toBe(
      `type=bind,source=${workspace},target=/workspace`
    );
    expect(valueAfter(args, '--workdir')).toBe('/workspace/src');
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

  it('runs the command from the configured image', () => {
    expect(args.slice(-4)).toEqual(['node', 'node:22-bookworm', '-e', '1']);
    expect(valueAfter(args, '--entrypoint')).toBe('node');
  });

  it('never passes the daemon environment', () => {
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      const withEnv = runner.buildArgs(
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

  it('allows egress and a per-request image when asked', () => {
    const egress = runner.buildArgs(
      {
        cmd: 'true',
        workspace,
        timeoutMs: 1000,
        network: 'egress',
        image: 'python:3',
      },
      'n'
    );
    expect(valueAfter(egress, '--network')).toBe('bridge');
    expect(egress).toContain('python:3');
  });

  it('runs as nobody when the daemon is root', () => {
    const root = new ContainerRunner('docker', execConfig(), {
      uid: 0,
      gid: 0,
    });
    const rootArgs = root.buildArgs(
      { cmd: 'true', workspace, timeoutMs: 1000 },
      'n'
    );
    expect(valueAfter(rootArgs, '--user')).toBe('65534:65534');
  });

  it('keeps the host user id with rootless podman', () => {
    const podman = new ContainerRunner('podman', execConfig(), {
      uid: 1000,
      gid: 1000,
    });
    const podmanArgs = podman.buildArgs(
      { cmd: 'true', workspace, timeoutMs: 1000 },
      'n'
    );
    expect(valueAfter(podmanArgs, '--userns')).toBe('keep-id');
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

const dockerAvailable = dockerWithImage();

describe.skipIf(!dockerAvailable)('ContainerRunner with docker', () => {
  let workspace: string;
  let outside: string;
  let marker: string;
  const runner = new ContainerRunner(
    'docker',
    execConfig({ image: TEST_IMAGE })
  );

  beforeAll(() => {
    workspace = tempDir('container-ws');
    outside = tempDir('container-outside');
    marker = path.join(outside, 'host-secret.txt');
    fs.writeFileSync(marker, 'host secret');
  });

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

  it('has no network by default', async () => {
    const result = await node(
      `require('dns').lookup('example.com', err => console.log(err ? 'blocked' : 'reachable'));`
    );
    expect(result.stdout.trim()).toBe('blocked');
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
});
