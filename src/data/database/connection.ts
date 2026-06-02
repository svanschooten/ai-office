import { createClient, Client } from '@libsql/client';
import * as path from 'path';
import * as fs from 'fs';
import * as YAML from 'yaml';
import { WorkerState, WorkerStatus, AgentMessage } from '../../shared/types';
import { InboxMessage, MessageStatus } from '../../shared/message-bus';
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
         * Agent message queue
         */
        `CREATE TABLE IF NOT EXISTS message_queue (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        sender TEXT NOT NULL,
        payload TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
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
        /**
         * Durable inbox for Message Bus
         */
        `CREATE TABLE IF NOT EXISTS inbox (
        id TEXT PRIMARY KEY,
        from_address TEXT NOT NULL,
        to_address TEXT NOT NULL,
        intent TEXT NOT NULL,
        subject TEXT NOT NULL,
        markdown TEXT NOT NULL,
        reply_to TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        metadata TEXT,
        created_at TEXT NOT NULL,
        received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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

  /**
   * Add a message to the queue
   */
  async enqueueMessage(message: AgentMessage): Promise<void> {
    await this.client.execute({
      sql: `INSERT INTO message_queue (id, type, sender, payload, priority, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        message.id,
        message.type,
        message.sender,
        JSON.stringify(message.payload),
        message.priority,
        message.createdAt,
      ],
    });
  }

  /**
   * Get all messages in the queue, sorted by priority and creation time
   */
  async getMessages(): Promise<AgentMessage[]> {
    const result = await this.client.execute(
      'SELECT * FROM message_queue ORDER BY priority DESC, created_at ASC'
    );
    return result.rows.map(row => ({
      id: row['id'] as string,
      type: row['type'] as string,
      sender: row['sender'] as string,
      payload: JSON.parse(row['payload'] as string),
      priority: row['priority'] as number,
      createdAt: row['created_at'] as string,
    }));
  }

  /**
   * Remove a message from the queue
   */
  async dequeueMessage(id: string): Promise<void> {
    await this.client.execute({
      sql: 'DELETE FROM message_queue WHERE id = ?',
      args: [id],
    });
  }

  /**
   * Add a message to the inbox
   */
  async addToInbox(message: InboxMessage): Promise<void> {
    await this.client.execute({
      sql: `INSERT INTO inbox (id, from_address, to_address, intent, subject, markdown, reply_to, status, metadata, created_at, received_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        message.id,
        message.from,
        message.to,
        message.intent,
        message.subject,
        message.markdown,
        message.replyTo || null,
        message.status,
        message.metadata ? JSON.stringify(message.metadata) : null,
        message.createdAt,
        message.receivedAt,
      ],
    });
  }

  /**
   * Get all messages in the inbox
   */
  async getInbox(): Promise<InboxMessage[]> {
    const result = await this.client.execute(
      'SELECT * FROM inbox ORDER BY received_at DESC'
    );
    return result.rows.map(row => ({
      id: row['id'] as string,
      from: row['from_address'] as any,
      to: row['to_address'] as any,
      intent: row['intent'] as any,
      subject: row['subject'] as string,
      markdown: row['markdown'] as string,
      replyTo: (row['reply_to'] as string) || undefined,
      status: row['status'] as MessageStatus,
      metadata: row['metadata']
        ? JSON.parse(row['metadata'] as string)
        : undefined,
      createdAt: row['created_at'] as string,
      receivedAt: row['received_at'] as string,
    }));
  }

  /**
   * Update the status of an inbox message
   */
  async updateInboxMessageStatus(
    id: string,
    status: MessageStatus
  ): Promise<void> {
    await this.client.execute({
      sql: 'UPDATE inbox SET status = ? WHERE id = ?',
      args: [status, id],
    });
  }
}
