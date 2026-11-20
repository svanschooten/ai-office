import * as lancedb from '@lancedb/lancedb';
import * as path from 'path';
import * as fs from 'fs';
import { Logger } from '../core/logger';

export interface VectorDocument {
  id: string;
  text: string;
  vector: number[];
  metadata: Record<string, any>;
}

export class VectorStore {
  private db: lancedb.Connection | null = null;
  private dbPromise: Promise<lancedb.Connection> | null = null;
  private tableName = 'wiki_embeddings';

  constructor(private projectRoot: string) {}

  private async getDb(): Promise<lancedb.Connection> {
    if (this.db) return this.db;
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = (async () => {
      const dbPath = path.join(this.projectRoot, '.ai-office', 'lancedb');
      if (!fs.existsSync(dbPath)) {
        fs.mkdirSync(dbPath, { recursive: true });
      }
      this.db = await lancedb.connect(dbPath);
      return this.db;
    })();

    return this.dbPromise;
  }

  private tablePromise: Promise<lancedb.Table> | null = null;

  private async getTable(
    db: lancedb.Connection,
    initialDoc?: VectorDocument
  ): Promise<lancedb.Table | null> {
    if (this.tablePromise) return this.tablePromise;

    const tableNames = await db.tableNames();
    if (tableNames.includes(this.tableName)) {
      return db.openTable(this.tableName);
    }

    if (!initialDoc) {
      return null;
    }

    this.tablePromise = (async () => {
      try {
        return await db.createTable(this.tableName, [initialDoc as any]);
      } catch (error: any) {
        if (error.message?.includes('already exists')) {
          return await db.openTable(this.tableName);
        }
        throw error;
      } finally {
        this.tablePromise = null;
      }
    })();

    return this.tablePromise;
  }

  /** Wait for in-flight connection setup and release the connection. */
  async close(): Promise<void> {
    const db = this.db ?? (await this.dbPromise?.catch(() => null)) ?? null;
    this.db = null;
    this.dbPromise = null;
    this.tablePromise = null;
    db?.close();
  }

  async upsert(doc: VectorDocument): Promise<void> {
    const db = await this.getDb();
    const table = await this.getTable(db, doc);

    if (!table) {
      throw new Error(`Failed to create or open table ${this.tableName}`);
    }

    // LanceDB doesn't have a direct upsert by ID in the same way,
    // typically you delete and add or use merge if supported.
    await table.delete(`id = '${doc.id}'`);
    await table.add([doc as any]);
  }

  async delete(id: string): Promise<void> {
    const db = await this.getDb();
    try {
      const table = await this.getTable(db);
      if (table) {
        await table.delete(`id = '${id}'`);
      }
    } catch (error) {
      Logger.error(`Error deleting document with ID ${id}: ${error}`);
      // If table doesn't exist, nothing to delete
      return;
    }
  }

  async search(vector: number[], limit: number = 5): Promise<VectorDocument[]> {
    const db = await this.getDb();
    try {
      const table = await this.getTable(db);
      if (!table) {
        return [];
      }
      const results = await table.search(vector).limit(limit).toArray();
      return results as unknown as VectorDocument[];
    } catch (error) {
      Logger.error(`Error searching document: ${error}`);
      // If table doesn't exist, no results
      return [];
    }
  }
}
