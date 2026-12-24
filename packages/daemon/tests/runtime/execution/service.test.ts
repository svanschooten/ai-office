import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  DETECTION_RETRY_MS,
  ExecutionService,
  detectRunner,
} from '../../../src/runtime/execution/service';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import {
  bwrapWorks,
  engineCalls,
  execConfig,
  fakeEngine,
  tempDir,
} from './helpers';

const missing = 'ai-office-no-such-binary';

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
      expect((await service.runner())?.kind).toBe('docker');
      expect(engineCalls(dir)[0]).toMatch(/^info/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
