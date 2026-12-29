/** Where the benchmark's own files are, the same from `src/` and `dist/`. */
import * as path from 'path';

/** What the teams start from, a folder per test. */
export const MATERIAL = path.resolve(__dirname, '../../benchmark');

/** The repository, when this runs from its source; nothing of ours otherwise. */
export const REPOSITORY_ROOT = path.resolve(__dirname, '../../../..');
