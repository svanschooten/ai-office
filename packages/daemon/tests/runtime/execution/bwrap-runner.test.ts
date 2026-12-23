import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BwrapRunner } from '../../../src/runtime/execution/bwrap-runner';
import {
  bwrapWorks,
  engineCalls,
  execConfig,
  fakeEngine,
  moveProtectedFolders,
  runTwoBesideEachOther,
  runWhileMountsDiffer,
  tempDir,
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

  it('shares the network only for egress', async () => {
    const args = await runner.buildArgs({
      cmd: 'ls',
      workspace,
      timeoutMs: 1000,
      network: 'egress',
    });
    expect(args).toContain('--share-net');
    expect(args).toContain('/etc/resolv.conf');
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
