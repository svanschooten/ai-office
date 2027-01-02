import { defineConfig } from 'vitest/config';
import { alias } from './vitest.alias';
import './vitest.tmpdir';

/** The built office, run as real processes; see `tests/e2e/harness.ts`. */
export default defineConfig({
  resolve: { alias },
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.ts'],
    // A whole project runs in a test; give a busy machine room
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
