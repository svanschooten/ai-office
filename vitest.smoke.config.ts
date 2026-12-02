import { defineConfig } from 'vitest/config';
import { alias } from './vitest.alias';

/** By hand, against a real model: `tests/smoke`. */
export default defineConfig({
  resolve: { alias },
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
