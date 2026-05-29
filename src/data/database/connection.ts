import { createClient, Client } from '@libsql/client';
import * as path from 'path';
import * as fs from 'fs';
import * as YAML from 'yaml';
import { WorkerState, WorkerStatus } from '../../shared/types';
import { WorkerSchema } from '../config/schemas';
import { z } from 'zod';

type WorkerConfig = z.infer<typeof WorkerSchema>;

/**
 * Database manager for per-worker databases
 */
export class WorkerDatabase {
  private client: Client;

  /**
   * Create a new worker database connection
   * @param dbPath Path to the SQLite database file
   */
  constructor(dbPath: string) {
    /**
     * Ensure the directory for the database exists
     */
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
    // Enable WAL mode for better concurrency
    await this.client.execute('PRAGMA journal_mode=WAL');
    // Recommended settings for WAL mode
    await this.client.execute('PRAGMA synchronous=NORMAL');
    // Set a busy timeout to avoid immediate SQLITE_BUSY errors
    await this.client.execute('PRAGMA busy_timeout=5000');

    await this.client.batch(
      [
        /**
         * Worker state table
         */
        `CREATE TABLE IF NOT EXISTS worker_state (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        current_project TEXT,
        awaiting_input BOOLEAN DEFAULT 0,
        last_question TEXT,
        config TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
        /**
         * Conversation history
         */
        `CREATE TABLE IF NOT EXISTS conversation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        metadata TEXT
      )`,
        /**
         * Project queue
         */
        `CREATE TABLE IF NOT EXISTS project_queue (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        priority INTEGER DEFAULT 0,
        status TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
        /**
         * Event log (worker-specific)
         */
        `CREATE TABLE IF NOT EXISTS event_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      ],
      'write'
    );
  }

  /**
   * Close the database connection
   */
  async close(): Promise<void> {
    await this.client.close();
  }

  /**
   * Save or update worker state
   * @param id Worker ID
   * @param state Partial worker state to update
   * @param config Optional full worker configuration to store
   */
  async updateState(
    id: string,
    state: Partial<Omit<WorkerState, 'id' | 'updatedAt'>>,
    config?: WorkerConfig
  ): Promise<void> {
    const currentState = await this.getState(id);

    if (!currentState) {
      // Insert new state
      await this.client.execute({
        sql: `INSERT INTO worker_state (id, status, current_project, awaiting_input, last_question, config)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [
          id,
          state.status || 'active',
          state.currentProject || null,
          state.awaitingInput ? 1 : 0,
          state.lastQuestion || null,
          config ? JSON.stringify(config) : null,
        ],
      });
    } else {
      // Update existing state
      const updates: string[] = [];
      const args: any[] = [];

      if (state.status) {
        updates.push('status = ?');
        args.push(state.status);
      }
      if (state.currentProject !== undefined) {
        updates.push('current_project = ?');
        args.push(state.currentProject);
      }
      if (state.awaitingInput !== undefined) {
        updates.push('awaiting_input = ?');
        args.push(state.awaitingInput ? 1 : 0);
      }
      if (state.lastQuestion !== undefined) {
        updates.push('last_question = ?');
        args.push(state.lastQuestion);
      }
      if (config !== undefined) {
        updates.push('config = ?');
        args.push(config ? JSON.stringify(config) : null);
      }

      if (updates.length > 0) {
        updates.push('updated_at = CURRENT_TIMESTAMP');
        args.push(id);
        await this.client.execute({
          sql: `UPDATE worker_state SET ${updates.join(', ')} WHERE id = ?`,
          args,
        });
      }
    }
  }

  /**
   * Get worker state
   * @param id Worker ID
   */
  async getState(
    id: string
  ): Promise<(WorkerState & { config?: WorkerConfig }) | null> {
    const result = await this.client.execute({
      sql: 'SELECT * FROM worker_state WHERE id = ?',
      args: [id],
    });

    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    return {
      id: row.id as string,
      status: row.status as WorkerStatus,
      currentProject: row.current_project as string,
      awaitingInput: row.awaiting_input === 1,
      lastQuestion: row.last_question as string,
      config: row.config ? JSON.parse(row.config as string) : undefined,
      updatedAt: row.updated_at as string,
    };
  }

  /**
   * Log an event to the worker's event log
   * @param type Event type
   * @param payload Event payload
   */
  async logEvent(type: string, payload: any): Promise<void> {
    await this.client.execute({
      sql: 'INSERT INTO event_log (type, payload) VALUES (?, ?)',
      args: [type, JSON.stringify(payload)],
    });
  }

  /**
   * Add a message to conversation history
   * @param role Message role (user, assistant, system)
   * @param content Message content
   * @param metadata Optional metadata
   */
  async addConversationMessage(
    role: string,
    content: string,
    metadata?: any
  ): Promise<void> {
    await this.client.execute({
      sql: 'INSERT INTO conversation_history (role, content, metadata) VALUES (?, ?, ?)',
      args: [role, content, metadata ? JSON.stringify(metadata) : null],
    });
  }

  /**
   * Get conversation history
   */
  async getConversationHistory(): Promise<any[]> {
    const result = await this.client.execute(
      'SELECT * FROM conversation_history ORDER BY timestamp ASC'
    );
    return result.rows.map(row => ({
      ...row,
      metadata: row.metadata ? JSON.parse(row.metadata as string) : null,
    }));
  }

  /**
   * Export the event log
   * @param format Export format
   */
  async exportEventLog(format: 'json' | 'yaml'): Promise<string> {
    const result = await this.client.execute(
      'SELECT * FROM event_log ORDER BY timestamp ASC'
    );
    const logs = result.rows.map(row => ({
      ...row,
      payload: JSON.parse(row.payload as string),
    }));

    if (format === 'json') {
      return JSON.stringify(logs, null, 2);
    } else {
      return YAML.stringify(logs);
    }
  }
}
