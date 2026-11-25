import { vi } from 'vitest';

/**
 * `vi.waitFor` with room for tests that talk to a fake backend over HTTP: a
 * loaded CI runner can take longer than the default second.
 */
export const eventually = <T>(check: () => T | Promise<T>): Promise<T> =>
  vi.waitFor(check, { timeout: 4000 });
