import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    watch: false,
    dangerouslyIgnoreUnhandledErrors: false,
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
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
