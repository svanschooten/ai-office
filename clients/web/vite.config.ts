import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const daemon = process.env['AI_OFFICE_DAEMON'] ?? 'http://127.0.0.1:5300';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('src', import.meta.url)),
      // The contract's source, so that no build of it is needed first
      '@svanschooten/ai-office-contract': fileURLToPath(
        new URL('../../packages/contract/src/index.ts', import.meta.url)
      ),
      // The design tokens have one home: design/sheets/tokens.css
      '@design': fileURLToPath(new URL('../../design', import.meta.url)),
    },
  },
  server: {
    port: 5310,
    strictPort: true,
    fs: { allow: [repo] },
    // Same origin as the page, as with server/serve.mjs: the session cookie
    // needs no CORS
    proxy: {
      '/api/v1': { target: daemon, changeOrigin: true, ws: false },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    // What the bundle holds of others, whose licenses ask to be named with it
    license: { fileName: 'licenses.md' },
    // Phaser is one chunk of about 1.5 MB, loaded only by the building's view
    chunkSizeWarningLimit: 1600,
    // Fonts stay files: the page's CSP allows fonts from itself only
    assetsInlineLimit: (file: string) =>
      /\.(woff2?|ttf)$/.test(file) ? false : undefined,
  },
  test: {
    name: 'web',
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
  },
});
