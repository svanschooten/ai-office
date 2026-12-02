import type { Migration } from './index';

/**
 * Wiki indexing (ticket 046): a document is indexed as sections, found with a
 * libSQL vector index. The index holds nothing that can't be rebuilt, so the
 * old table is dropped and every file indexed again.
 */
export const migration014: Migration = {
  version: 14,
  name: 'doc-chunks',
  statements: [
    `DROP TABLE doc_chunks`,
    `DELETE FROM doc_files`,
    `CREATE TABLE doc_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      path TEXT NOT NULL,
      chunk INTEGER NOT NULL,
      heading TEXT NOT NULL,
      text TEXT NOT NULL,
      hash TEXT NOT NULL,
      embedding F32_BLOB(384) NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (scope, path, chunk)
    )`,
    `CREATE INDEX doc_chunks_vector
       ON doc_chunks (libsql_vector_idx(embedding, 'metric=cosine'))`,
  ],
};
