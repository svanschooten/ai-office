import { defineConfig } from 'vitest/config';
import { alias } from './vitest.alias';
import './vitest.tmpdir';

/** One project per package, so that `vitest --project cli` runs only its tests. */
const project = (name: string, include: string[]) => ({
  resolve: { alias },
  test: {
    name,
    globals: true,
    environment: 'node' as const,
    setupFiles: ['./tests/setup.ts'],
    include,
    // Tests that start a server, a TLS handshake or a sandbox take seconds
    // each on a busy machine; vitest's 5 s made them fail there
    testTimeout: 20_000,
  },
});

export default defineConfig({
  resolve: { alias },
  test: {
    watch: false,
    dangerouslyIgnoreUnhandledErrors: false,
    projects: [
      project('core', ['packages/core/tests/**/*.test.ts']),
      project('contract', ['packages/contract/tests/**/*.test.ts']),
      project('daemon', ['packages/daemon/tests/**/*.test.ts']),
      project('cli', ['packages/cli/tests/**/*.test.ts']),
      project('system', ['tests/**/*.test.ts']),
    ],
    coverage: {
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        '**/dist/',
        '**/tests/',
        'tests/',
        'vitest.config.ts',
        'packages/core/src/index.ts',
      ],
      thresholds: {
        'packages/daemon/src/runtime/**': { lines: 80 },
        'packages/daemon/src/agents/**': { lines: 80 },
        'packages/cli/src/**': { lines: 80 },
      },
    },
  },
});
