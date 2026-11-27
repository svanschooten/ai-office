import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    watch: false,
    dangerouslyIgnoreUnhandledErrors: false,
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    // Tests that start a server, a TLS handshake or a sandbox take seconds
    // each on a busy machine; vitest's 5 s made them fail there
    testTimeout: 20_000,
    coverage: {
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        'tests/',
        'vitest.config.ts',
        'src/index.ts',
        'src/cli/**'
      ],
      thresholds: {
        'src/runtime/**': { lines: 80 },
        'src/agents/**': { lines: 80 }
      }
    }
  }
});
