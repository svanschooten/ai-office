import { createClient, Client } from '@libsql/client';
import * as path from 'path';
import * as fs from 'fs';
import { ProjectId, ProjectStatus, AgentMessage } from '../../shared/types';
import { InboxMessage, MessageStatus } from '../../shared/message-bus';
import { getAIOfficeHome } from '../../shared/paths';

/**
 * Minimal project data stored in the central CEO database
 */
export interface CEOProjectRecord {
  id: ProjectId;
  name: string;
  description: string;
  status: ProjectStatus;
  path: string;
  updatedAt: string;
}

/**
 * Database manager for the central CEO database (~/.ai-office/ceo.db)
 */
export class OfficeDatabase {
  private client: Client;

  /**
   * Create a new CEO database connection
   * @param dbPath Optional path to the SQLite database file, defaults to ~/.ai-office/ceo.db
   */
  constructor(dbPath?: string) {
    const defaultDbPath = path.join(getAIOfficeHome(), 'ceo.db');
    const finalPath = dbPath || defaultDbPath;

    /**
     * Ensure the directory for the database exists
     */
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.client = createClient({
      url: `file:${finalPath}`,
    });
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

    // Migration: Rename tasks table to projects if it exists
    const tables = await this.client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='tasks'"
    );

    if (tables.rows.length > 0) {
      // Check if projects table already exists to avoid conflict
      const projectsTable = await this.client.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='projects'"
      );
      if (projectsTable.rows.length === 0) {
        await this.client.execute('ALTER TABLE tasks RENAME TO projects');
      }
    }

    await this.client.execute(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        path TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await this.client.execute(`
      CREATE TABLE IF NOT EXISTS message_queue (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        sender TEXT NOT NULL,
        payload TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await this.client.execute(`
      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        text TEXT NOT NULL,
        project_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await this.client.execute(`
      CREATE TABLE IF NOT EXISTS inbox (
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
      )
    `);

    // Migration: Add description column if it doesn't exist
    const tableInfo = await this.client.execute('PRAGMA table_info(projects)');
    const hasDescription = tableInfo.rows.some(
      row => row['name'] === 'description'
    );

    if (!hasDescription) {
      await this.client.execute(
        "ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT ''"
      );
    }
  }

  /**
   * Close the database connection
   */
  async close(): Promise<void> {
    await this.client.close();
  }

  /**
   * Upsert a project record
   */
  async upsertProject(
    project: Omit<CEOProjectRecord, 'updatedAt'>
  ): Promise<void> {
    await this.client.execute({
      sql: `INSERT INTO projects (id, name, description, status, path, updated_at)
            VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              description = excluded.description,
              status = excluded.status,
              path = excluded.path,
              updated_at = CURRENT_TIMESTAMP`,
      args: [
        project.id,
        project.name,
        project.description,
        project.status,
        project.path,
      ],
    });
  }

  /**
   * Get all projects from the database
   */
  async getAllProjects(): Promise<CEOProjectRecord[]> {
    const result = await this.client.execute('SELECT * FROM projects');
    return result.rows.map(row => ({
      id: row['id'] as unknown as ProjectId,
      name: row['name'] as string,
      description: row['description'] as string,
      status: row['status'] as unknown as ProjectStatus,
      path: row['path'] as string,
      updatedAt: row['updated_at'] as string,
    }));
  }

  /**
   * Get a single project by ID
   */
  async getProject(id: ProjectId): Promise<CEOProjectRecord | null> {
    const result = await this.client.execute({
      sql: 'SELECT * FROM projects WHERE id = ?',
      args: [id],
    });

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    return {
      id: row['id'] as unknown as ProjectId,
      name: row['name'] as string,
      description: row['description'] as string,
      status: row['status'] as unknown as ProjectStatus,
      path: row['path'] as string,
      updatedAt: row['updated_at'] as string,
    };
  }

  /**
   * Delete a project record
   */
  async deleteProject(id: ProjectId): Promise<void> {
    await this.client.execute({
      sql: 'DELETE FROM projects WHERE id = ?',
      args: [id],
    });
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
   * Add a question to the inbox
   */
  async addQuestion(question: {
    id: string;
    senderId: string;
    senderName: string;
    text: string;
    projectId?: string;
  }): Promise<void> {
    await this.client.execute({
      sql: `INSERT INTO questions (id, sender_id, sender_name, text, project_id)
            VALUES (?, ?, ?, ?, ?)`,
      args: [
        question.id,
        question.senderId,
        question.senderName,
        question.text,
        question.projectId || null,
      ],
    });
  }

  /**
   * Get all questions
   */
  async getQuestions(): Promise<any[]> {
    const result = await this.client.execute(
      'SELECT * FROM questions ORDER BY created_at DESC'
    );
    return result.rows.map(row => ({
      id: row['id'] as string,
      senderId: row['sender_id'] as string,
      senderName: row['sender_name'] as string,
      text: row['text'] as string,
      projectId: row['project_id'] as string,
      createdAt: row['created_at'] as string,
    }));
  }

  /**
   * Delete a question
   */
  async deleteQuestion(id: string): Promise<void> {
    await this.client.execute({
      sql: 'DELETE FROM questions WHERE id = ?',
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
