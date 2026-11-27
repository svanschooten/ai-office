import { defineConfig } from 'vitest/config';

/** By hand, against a real model: `tests/smoke`. */
export default defineConfig({
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/smoke/**/*.smoke.ts'],
    disableConsoleIntercept: true,
    // The smoke test's own limit is AI_OFFICE_SMOKE_MINUTES
    testTimeout: 0,
    hookTimeout: 60_000,
  },
});
