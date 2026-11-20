import { createClient, Client } from '@libsql/client';
import * as path from 'path';
import * as fs from 'fs';

export class ProjectDatabase {
  private client: Client;

  constructor(projectRoot: string) {
    const aiOfficeDir = path.join(projectRoot, '.ai-office');
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const dbPath = path.join(aiOfficeDir, 'project.db');
    this.client = createClient({
      url: `file:${dbPath}`,
    });
  }

  async close(): Promise<void> {
    this.client.close();
  }

  async initializeSchema(): Promise<void> {
    await this.client.execute(`
      CREATE TABLE IF NOT EXISTS file_hashes (
        file_path TEXT PRIMARY KEY,
        hash TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  async getStoredHash(filePath: string): Promise<string | null> {
    const result = await this.client.execute({
      sql: 'SELECT hash FROM file_hashes WHERE file_path = ?',
      args: [filePath],
    });
    const row = result.rows[0];
    if (row) {
      return row.hash as string;
    }
    return null;
  }

  async updateHash(filePath: string, hash: string): Promise<void> {
    await this.client.execute({
      sql: 'INSERT OR REPLACE INTO file_hashes (file_path, hash, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)',
      args: [filePath, hash],
    });
  }

  async removeHash(filePath: string): Promise<void> {
    await this.client.execute({
      sql: 'DELETE FROM file_hashes WHERE file_path = ?',
      args: [filePath],
    });
  }

  async getAllStoredFiles(): Promise<string[]> {
    const result = await this.client.execute(
      'SELECT file_path FROM file_hashes'
    );
    return result.rows.map(row => row.file_path as string);
  }
}
