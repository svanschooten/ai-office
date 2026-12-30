import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import {
  DETECTION_RETRY_MS,
  ExecutionService,
  detectRunner,
} from '../../../src/runtime/execution/service';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import { officeId } from '../../../src/runtime/execution/office-id';
import {
  TEST_IMAGE,
  WARM_UP_TIMEOUT_MS,
  bwrapWorks,
  dockerWithImage,
  engineCalls,
  execConfig,
  fakeEngine,
  nextWait,
  tempDir,
} from './helpers';

const missing = 'ai-office-no-such-binary';

/**
 * The service's runner, once the default image it pulls in the background is
 * there: a fake engine logs that to its folder, which a test then removes.
 */
async function settledRunner(service: ExecutionService) {
  const runner = await service.runner();
  if (runner instanceof ContainerRunner) {
    await runner.ensureImage(service.config.image);
  }
  return runner;
}

describe('the room on this PC', () => {
  it('is shared by its runs, and a wait is not in their time limit', async () => {
    const dir = tempDir('room');
    try {
      const service = new ExecutionService(execConfig({ runner: 'docker' }), {
        docker: fakeEngine(dir),
      });
      service.room.configure({
        maxSandboxes: 1,
        minFreeMemoryMb: 0,
        sandboxMemoryMb: 500,
      });
      const runner = (await settledRunner(service))!;
      const held = service.room.place();
      await service.room.take(held, undefined, () => undefined);
      const waits = nextWait();
      const run = runner.run({ cmd: 'x', workspace: dir, timeoutMs: 100 });
      await waits;
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(engineCalls(dir).some(call => call.startsWith('run '))).toBe(
        false
      );

      service.room.leave(held);

      const result = await run;
      expect(result.waitedMs).toBeGreaterThanOrEqual(290);
      expect(engineCalls(dir).some(call => call.startsWith('run '))).toBe(true);
      expect(service.room.status().running).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('detectRunner', () => {
  it('is unavailable when disabled', async () => {
    const { runner, status } = await detectRunner(
      execConfig({ runner: 'disabled' })
    );
    expect(runner).toBeNull();
    expect(status).toMatchObject({ available: false, configured: 'disabled' });
    expect(status.reason).toMatch(/disabled/);
  });

  it('never falls back to the host when no engine is found', async () => {
    const { runner, status } = await detectRunner(
      execConfig({ runner: 'auto' }),
      {
        docker: missing,
        podman: missing,
        bwrap: missing,
      }
    );
    expect(runner).toBeNull();
    expect(status.available).toBe(false);
    expect(status.reason).toMatch(
      /docker: .*podman: .*Execution tools are disabled/
    );
  });

  it.skipIf(process.platform === 'win32')(
    'detects rootless docker',
    async () => {
      const dir = tempDir('fake-rootless');
      try {
        const { runner, status } = await detectRunner(
          execConfig({ runner: 'docker' }),
          { docker: fakeEngine(dir, true) }
        );
        expect(status).toMatchObject({ available: true, version: '29.0.0' });
        expect(status.reason).toMatch(/rootless/);
        const args = await (runner as ContainerRunner).buildArgs(
          { cmd: 'true', workspace: dir, timeoutMs: 1000 },
          'n'
        );
        expect(args[args.indexOf('--user') + 1]).toBe('0:0');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it('reports an explicitly configured runner that is missing', async () => {
    const { status } = await detectRunner(execConfig({ runner: 'podman' }), {
      podman: missing,
    });
    expect(status).toMatchObject({ available: false, configured: 'podman' });
  });

  it.skipIf(process.platform !== 'linux')(
    'says which version it needs when bwrap is too old',
    async () => {
      const dir = tempDir('old-bwrap');
      try {
        const binary = path.join(dir, 'bwrap');
        fs.writeFileSync(
          binary,
          `#!/bin/sh
[ "$1" = --version ] && { echo 'bubblewrap 0.6.1'; exit; }
echo 'bwrap: Unknown option --disable-userns' >&2
exit 1
`,
          { mode: 0o755 }
        );
        const { runner, status } = await detectRunner(
          execConfig({ runner: 'bwrap' }),
          { bwrap: binary }
        );
        expect(runner).toBeNull();
        expect(status.reason).toMatch(/0\.8\.0 or newer.*bubblewrap 0\.6\.1/);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it.skipIf(!bwrapWorks())(
    'detects a working bwrap with a caveat',
    async () => {
      const { runner, status } = await detectRunner(
        execConfig({ runner: 'bwrap' })
      );
      expect(runner?.kind).toBe('bwrap');
      expect(status).toMatchObject({ available: true, runner: 'bwrap' });
      expect(status.reason).toMatch(/no memory/);
    }
  );
});

describe('ExecutionService', () => {
  it('detects once and caches the result', async () => {
    const service = new ExecutionService(execConfig({ runner: 'disabled' }));
    expect(service.detect()).toBe(service.detect());
    expect(await service.runner()).toBeNull();
    expect((await service.status()).available).toBe(false);
  });

  it('retries a failed detection after a while', async () => {
    const dir = tempDir('fake-retry');
    try {
      let now = 0;
      const binaries = { docker: `${dir}/missing` };
      const service = new ExecutionService(
        execConfig({ runner: 'docker' }),
        binaries,
        () => now
      );
      expect(await service.runner()).toBeNull();
      // Still cached until the retry interval has passed
      now = DETECTION_RETRY_MS - 1;
      expect(await service.runner()).toBeNull();

      // Docker comes up; the next detection after the interval finds it
      binaries.docker = fakeEngine(dir);
      expect(await service.runner()).toBeNull();
      now = DETECTION_RETRY_MS;
      expect((await settledRunner(service))?.kind).toBe('docker');
      expect(engineCalls(dir)[0]).toMatch(/^info/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform === 'win32')('leftover containers', () => {
  it("removes this office's containers before the first run", async () => {
    const dir = tempDir('leftovers');
    try {
      fs.writeFileSync(`${dir}/leftovers`, 'abc\ndef\n');
      const service = new ExecutionService(execConfig({ runner: 'docker' }), {
        docker: fakeEngine(dir),
      });
      service.claim('office-a');

      const runner = await settledRunner(service);

      expect(engineCalls(dir).filter(c => /^(ps|rm) /.test(c))).toEqual([
        'ps --all --quiet --filter label=ai-office.execution=office-a',
        'rm --force abc def',
      ]);
      const args = await (runner as ContainerRunner).buildArgs(
        { cmd: 'true', workspace: dir, timeoutMs: 1000 },
        'n'
      );
      expect(args[args.indexOf('--label') + 1]).toBe(
        'ai-office.execution=office-a'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes nothing where no office claimed the sandbox', async () => {
    const dir = tempDir('leftovers-unclaimed');
    try {
      fs.writeFileSync(`${dir}/leftovers`, 'abc\n');
      const service = new ExecutionService(execConfig({ runner: 'docker' }), {
        docker: fakeEngine(dir),
      });

      await settledRunner(service);

      expect(engineCalls(dir).filter(c => /^(ps|rm) /.test(c))).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('officeId', () => {
  it('stays the same for an office, and differs for a copy of it', async () => {
    const saved = new Map<string, string>();
    const state = {
      get: async (key: string) => saved.get(key),
      set: async (key: string, value: string) => void saved.set(key, value),
    };
    const home = tempDir('office-home');
    const copy = tempDir('office-copy');
    try {
      const id = await officeId(state, home);

      expect(await officeId(state, home)).toBe(id);
      expect(await officeId(state, copy)).not.toBe(id);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!dockerWithImage())('leftover containers with docker', () => {
  it(
    'removes its own and leaves those of others',
    async () => {
      const mine = `test-${randomUUID()}`;
      const docker = (...args: string[]) =>
        spawnSync('docker', args, { encoding: 'utf8', timeout: 60_000 });
      const start = (label: string) =>
        docker(
          'run',
          '--detach',
          '--network',
          'none',
          '--label',
          label,
          TEST_IMAGE,
          'sleep',
          '120'
        ).stdout.trim();
      const containers = [
        start(`ai-office.execution=${mine}`),
        start(`ai-office.execution=${mine}-other`),
        start('ai-office.execution=1'),
      ];
      try {
        const service = new ExecutionService(
          execConfig({ runner: 'docker', image: TEST_IMAGE })
        );
        service.claim(mine);
        await service.runner();

        const left = containers.map(id => docker('inspect', id).status === 0);
        expect(left).toEqual([false, true, true]);
      } finally {
        docker('rm', '--force', ...containers);
      }
    },
    WARM_UP_TIMEOUT_MS
  );
});
