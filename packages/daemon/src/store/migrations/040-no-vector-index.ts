import type { Migration } from './index';

/**
 * Searching documents compares every section of a project, which is exact and
 * takes milliseconds. The index was used only for a project of more than 5000
 * sections, and took some 80 kB for each section of every project.
 */
export const migration040: Migration = {
  version: 40,
  name: 'no vector index',
  statements: [
    'DROP INDEX IF EXISTS doc_chunks_vector',
    // What libSQL kept about it, which dropping it leaves behind
    'DELETE FROM libsql_vector_meta_shadow',
  ],
};
