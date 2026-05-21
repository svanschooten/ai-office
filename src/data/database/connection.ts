import { createClient, Client } from '@libsql/client';
import * as path from 'path';
import * as fs from 'fs';

/**
 * Database manager for per-worker databases
 */
export class WorkerDatabase {
  private client: Client;

  constructor(dbPath: string) {
    // Ensure directory exists
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.client = createClient({
      url: `file:${dbPath}`,
    });
  }

  /**
   * Get the libSQL client
   */
  getClient(): Client {
    return this.client;
  }

  /**
   * Initialize the database schema
   */
  async initializeSchema(): Promise<void> {
    await this.client.batch([
      // Worker state table
      `CREATE TABLE IF NOT EXISTS worker_state (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        current_task TEXT,
        awaiting_input BOOLEAN DEFAULT 0,
        last_question TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      // Conversation history
      `CREATE TABLE IF NOT EXISTS conversation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        metadata TEXT
      )`,
      // Task queue
      `CREATE TABLE IF NOT EXISTS task_queue (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        priority INTEGER DEFAULT 0,
        status TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      // Event log (worker-specific)
      `CREATE TABLE IF NOT EXISTS event_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    ], "write");
  }

  /**
   * Close the database connection
   */
  async close(): Promise<void> {
    await this.client.close();
  }
}
