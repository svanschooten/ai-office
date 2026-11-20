import type { Database } from '../database';
import { now, str } from './rows';

export interface DocHit {
  path: string;
  text: string;
  /** Cosine distance: 0 is identical. */
  distance: number;
}

/**
 * Indexed project documents: a hash per file and embedded chunks. The scope
 * is the project's root directory.
 */
export class DocRepository {
  constructor(private readonly db: Database) {}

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

  /** Replace a file's chunks and hash in one transaction. */
  async put(
    scope: string,
    path: string,
    hash: string,
    chunks: { text: string; embedding: number[] }[]
  ): Promise<void> {
    const ts = now();
    await this.db.transaction(async tx => {
      await tx.execute({
        sql: 'DELETE FROM doc_chunks WHERE scope = ? AND path = ?',
        args: [scope, path],
      });
      for (const [i, chunk] of chunks.entries()) {
        await tx.execute({
          sql: `INSERT INTO doc_chunks (scope, path, chunk, text, dims, embedding, updated_at)
                VALUES (?, ?, ?, ?, ?, vector32(?), ?)`,
          args: [
            scope,
            path,
            i,
            chunk.text,
            chunk.embedding.length,
            JSON.stringify(chunk.embedding),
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

  /** The closest chunks to `embedding`, nearest first. */
  async search(
    scope: string,
    embedding: number[],
    limit = 5
  ): Promise<DocHit[]> {
    const result = await this.db.execute({
      sql: `SELECT path, text, vector_distance_cos(embedding, vector32(?)) AS distance
            FROM doc_chunks WHERE scope = ? AND dims = ?
            ORDER BY distance ASC LIMIT ?`,
      args: [JSON.stringify(embedding), scope, embedding.length, limit],
    });
    return result.rows.map(row => ({
      path: str(row, 'path'),
      text: str(row, 'text'),
      distance: Number(row['distance']),
    }));
  }
}
