import { vi } from 'vitest';

/**
 * `vi.waitFor` with room for tests that talk to a fake backend over HTTP: a
 * loaded machine can take far longer than the default second. It returns as
 * soon as the check passes, so the room costs a passing test nothing.
 */
export const eventually = <T>(check: () => T | Promise<T>): Promise<T> =>
  vi.waitFor(check, { timeout: 15_000 });
