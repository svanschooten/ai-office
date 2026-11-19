import { describe, it, expect } from 'vitest';
import { ExecutionService, detectRunner } from '../../src/execution/service';
import { bwrapWorks, execConfig } from './helpers';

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

  it('reports an explicitly configured runner that is missing', async () => {
    const { status } = await detectRunner(execConfig({ runner: 'podman' }), {
      podman: missing,
    });
    expect(status).toMatchObject({ available: false, configured: 'podman' });
  });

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
});
