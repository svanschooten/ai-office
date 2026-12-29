/**
 * The benchmarks page of the website, from the same components as the web UI.
 * It is put in `benchmarks/` of the branch gh-pages, beside the rest of the
 * site; see .github/workflows/site-benchmarks.yml.
 */
import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import app from './vite.config';

export default mergeConfig(app, {
  root: fileURLToPath(new URL('site', import.meta.url)),
  base: './',
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('dist-site', import.meta.url)),
    emptyOutDir: true,
    sourcemap: false,
  },
});
