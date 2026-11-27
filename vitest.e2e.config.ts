import { defineConfig } from 'vitest/config';

/** The built office, run as real processes; see `tests/e2e/harness.ts`. */
export default defineConfig({
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
