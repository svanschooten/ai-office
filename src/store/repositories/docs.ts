import type { Database, Executor } from '../database';
import { now, str } from './rows';

export interface DocHit {
  path: string;
  /** The headings that lead to the section. */
  heading: string;
  text: string;
  /** Cosine distance: 0 is identical. */
  distance: number;
}

export interface StoredChunk {
  heading: string;
  text: string;
  /** Of its content and the model that embedded it. */
  hash: string;
  /** Left out to keep the stored vector of a chunk with the same hash. */
  embedding?: number[] | undefined;
}

/** How many nearest neighbours are asked for per wanted hit of one scope. */
const OVERSAMPLE = 10;
/**
 * A scope with at most this many chunks is compared one by one: exact, and
 * fast enough. The vector index, which is approximate, serves larger ones.
 */
export const EXACT_SEARCH_LIMIT = 5000;

/**
 * Indexed project documents: a hash per file and its embedded sections. The
 * scope is the project's root directory.
 */
export class DocRepository {
  constructor(
    private readonly db: Database,
    private readonly exactLimit = EXACT_SEARCH_LIMIT
  ) {}

  async getHash(scope: string, path: string): Promise<string | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT hash FROM doc_files WHERE scope = ? AND path = ?',
      args: [scope, path],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : str(row, 'hash');
  }

  async listPaths(scope: string): Promise<string[]> {
    const result = await this.db.execute({
      sql: 'SELECT path FROM doc_files WHERE scope = ? ORDER BY path',
      args: [scope],
    });
    return result.rows.map(row => str(row, 'path'));
  }

  /** The hashes of a file's chunks, whose vectors can be kept. */
  async chunkHashes(scope: string, path: string): Promise<Set<string>> {
    const result = await this.db.execute({
      sql: 'SELECT hash FROM doc_chunks WHERE scope = ? AND path = ?',
      args: [scope, path],
    });
    return new Set(result.rows.map(row => str(row, 'hash')));
  }

  /** Replace a file's chunks and hash in one transaction. */
  async put(
    scope: string,
    path: string,
    hash: string,
    chunks: readonly StoredChunk[]
  ): Promise<void> {
    const dims = chunks.find(c => c.embedding !== undefined)?.embedding?.length;
    if (dims !== undefined) await this.fit(dims);
    const ts = now();
    await this.db.transaction(async tx => {
      const kept = await vectorsOf(tx, scope, path);
      await tx.execute({
        sql: 'DELETE FROM doc_chunks WHERE scope = ? AND path = ?',
        args: [scope, path],
      });
      for (const [i, chunk] of chunks.entries()) {
        const vector =
          chunk.embedding === undefined
            ? kept.get(chunk.hash)
            : JSON.stringify(chunk.embedding);
        if (vector === undefined) {
          throw new Error(`No vector for a chunk of ${path}`);
        }
        await tx.execute({
          sql: `INSERT INTO doc_chunks (scope, path, chunk, heading, text, hash,
                  embedding, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, vector32(?), ?)`,
          args: [
            scope,
            path,
            i,
            chunk.heading,
            chunk.text,
            chunk.hash,
            vector,
            ts,
          ],
        });
      }
      await tx.execute({
        sql: `INSERT INTO doc_files (scope, path, hash, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(scope, path) DO UPDATE SET
                hash = excluded.hash, updated_at = excluded.updated_at`,
        args: [scope, path, hash, ts],
      });
    });
  }

  async remove(scope: string, path: string): Promise<void> {
    await this.db.transaction(async tx => {
      await tx.execute({
        sql: 'DELETE FROM doc_chunks WHERE scope = ? AND path = ?',
        args: [scope, path],
      });
      await tx.execute({
        sql: 'DELETE FROM doc_files WHERE scope = ? AND path = ?',
        args: [scope, path],
      });
    });
  }

  /** The closest chunks to `embedding` in a scope, nearest first. */
  async search(
    scope: string,
    embedding: number[],
    limit = 5
  ): Promise<DocHit[]> {
    // Another model's vectors can't be compared
    if ((await this.dimensions()) !== embedding.length) return [];
    const vector = JSON.stringify(embedding);
    const columns = `path, heading, text,
      vector_distance_cos(embedding, vector32(?)) AS distance`;
    const exact = {
      sql: `SELECT ${columns} FROM doc_chunks WHERE scope = ?
            ORDER BY distance ASC LIMIT ?`,
      args: [vector, scope, limit],
    };
    const size = await this.db.execute({
      sql: 'SELECT COUNT(*) AS n FROM doc_chunks WHERE scope = ?',
      args: [scope],
    });
    let result;
    if (Number(size.rows[0]!['n']) <= this.exactLimit) {
      result = await this.db.execute(exact);
    } else {
      result = await this.db.execute({
        sql: `SELECT ${columns}
              FROM vector_top_k('doc_chunks_vector', vector32(?), ?) AS near
              JOIN doc_chunks ON doc_chunks.id = near.id
              WHERE scope = ? ORDER BY distance ASC LIMIT ?`,
        args: [vector, vector, limit * OVERSAMPLE, scope, limit],
      });
      // The index spans every project: when others crowd this one out of
      // the neighbours, look at all of its chunks after all
      if (result.rows.length < limit) result = await this.db.execute(exact);
    }
    return result.rows.map(row => ({
      path: str(row, 'path'),
      heading: str(row, 'heading'),
      text: str(row, 'text'),
      distance: Number(row['distance']),
    }));
  }

  /** The vector size of the index. */
  private async dimensions(): Promise<number> {
    const result = await this.db.execute(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'doc_chunks'"
    );
    const sql = str(result.rows[0]!, 'sql');
    return Number(/F32_BLOB\((\d+)\)/.exec(sql)?.[1]);
  }

  /**
   * A vector index holds one size. Another embedding model with another size
   * rebuilds it, and every file is indexed again.
   */
  private async fit(dims: number): Promise<void> {
    if (!Number.isInteger(dims) || dims < 1) {
      throw new Error(`Not a vector size: ${dims}`);
    }
    if ((await this.dimensions()) === dims) return;
    const result = await this.db.execute(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'doc_chunks'"
    );
    const table = str(result.rows[0]!, 'sql').replace(
      /F32_BLOB\(\d+\)/,
      `F32_BLOB(${dims})`
    );
    await this.db.transaction(async tx => {
      await tx.execute('DROP TABLE doc_chunks');
      await tx.execute('DELETE FROM doc_files');
      await tx.execute(table);
      await tx.execute(
        `CREATE INDEX doc_chunks_vector
           ON doc_chunks (libsql_vector_idx(embedding, 'metric=cosine'))`
      );
    });
  }
}

async function vectorsOf(
  tx: Executor,
  scope: string,
  path: string
): Promise<Map<string, string>> {
  const result = await tx.execute({
    sql: `SELECT hash, vector_extract(embedding) AS vector FROM doc_chunks
          WHERE scope = ? AND path = ?`,
    args: [scope, path],
  });
  return new Map(
    result.rows.map(row => [str(row, 'hash'), str(row, 'vector')])
  );
}
