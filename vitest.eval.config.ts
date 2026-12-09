import { defineConfig } from 'vitest/config';
import { alias } from './vitest.alias';

/** By hand, against a real model: `tests/eval`. */
export default defineConfig({
  resolve: { alias },
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/eval/**/*.eval.ts'],
    disableConsoleIntercept: true,
    // Each wait's limit is AI_OFFICE_EVAL_MINUTES
    testTimeout: 0,
    hookTimeout: 60_000,
  },
});
