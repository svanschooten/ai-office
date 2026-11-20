/**
 * One-off import of the pre-office.db stores: `ceo.db` and one `worker.db`
 * per worker under `<data>/workers/<id>/`. Project file hashes and LanceDB
 * vectors are not imported: the sync engine re-indexes on start.
 */
import { createClient, Client, Row } from '@libsql/client';
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../core/logger';
import type { MessageStatus, InboxMessage } from '../core/message-bus';
import type { AgentMessage, Project } from '../core/types';
import type { OfficeDatabase } from './office-database';
import type { WorkerConfig } from './repositories/workers';

export interface LegacySources {
  /** The old central database, `<home>/ceo.db`. */
  ceoDb: string;
  /** The folder holding `<id>/worker.db` files. */
  workersDir: string;
}

export interface ImportSummary {
  projects: number;
  workers: number;
  queued: number;
  inbox: number;
  questions: number;
  conversations: number;
}

/** Whether there is anything to import. */
export function hasLegacyData(sources: LegacySources): boolean {
  return fs.existsSync(sources.ceoDb) || fs.existsSync(sources.workersDir);
}

async function tables(client: Client): Promise<Set<string>> {
  const result = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  return new Set(result.rows.map(row => row['name'] as string));
}

async function rows(client: Client, table: string, order: string) {
  const result = await client.execute(
    `SELECT * FROM ${table} ORDER BY ${order}`
  );
  return result.rows;
}

function text(row: Row, column: string): string {
  const value = row[column];
  return value === null || value === undefined ? '' : String(value);
}

function timestamp(row: Row, column: string): string {
  const value = row[column];
  if (value === null || value === undefined) return new Date(0).toISOString();
  const s = String(value);
  // SQLite CURRENT_TIMESTAMP is "YYYY-MM-DD HH:MM:SS" in UTC
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)
    ? `${s.replace(' ', 'T')}.000Z`
    : s;
}

function toQueued(row: Row): AgentMessage {
  return {
    id: text(row, 'id'),
    type: text(row, 'type'),
    sender: text(row, 'sender'),
    payload: JSON.parse(text(row, 'payload') || 'null'),
    priority: Number(row['priority'] ?? 50),
    createdAt: timestamp(row, 'created_at'),
  };
}

function toInbox(row: Row): InboxMessage {
  const metadata = row['metadata'];
  return {
    id: text(row, 'id'),
    from: text(row, 'from_address') as InboxMessage['from'],
    to: text(row, 'to_address') as InboxMessage['to'],
    intent: text(row, 'intent') as InboxMessage['intent'],
    subject: text(row, 'subject'),
    markdown: text(row, 'markdown'),
    replyTo: row['reply_to'] ? text(row, 'reply_to') : undefined,
    status: (text(row, 'status') || 'pending') as MessageStatus,
    metadata: metadata ? JSON.parse(String(metadata)) : undefined,
    createdAt: timestamp(row, 'created_at'),
    receivedAt: timestamp(row, 'received_at'),
  };
}

async function importCeo(
  store: OfficeDatabase,
  file: string,
  summary: ImportSummary
): Promise<void> {
  const client = createClient({ url: `file:${file}` });
  try {
    const have = await tables(client);
    if (have.has('projects')) {
      for (const row of await rows(client, 'projects', 'rowid')) {
        const updatedAt = timestamp(row, 'updated_at');
        const project: Project = {
          id: text(row, 'id'),
          name: text(row, 'name') || undefined,
          description: text(row, 'description'),
          status: text(row, 'status') as Project['status'],
          rootDirectory: text(row, 'path'),
          // The old schema didn't keep the creation time
          createdAt: updatedAt,
          updatedAt,
        };
        await store.projects.save(project);
        summary.projects++;
      }
    }
    if (have.has('message_queue')) {
      for (const row of await rows(client, 'message_queue', 'rowid')) {
        await store.queue.enqueue('ceo', toQueued(row));
        summary.queued++;
      }
    }
    if (have.has('inbox')) {
      for (const row of await rows(client, 'inbox', 'rowid')) {
        await store.inbox.add('user', toInbox(row));
        summary.inbox++;
      }
    }
    if (have.has('questions')) {
      for (const row of await rows(client, 'questions', 'rowid')) {
        await store.questions.add({
          id: text(row, 'id'),
          senderId: text(row, 'sender_id'),
          senderName: text(row, 'sender_name'),
          text: text(row, 'text'),
          projectId: row['project_id'] ? text(row, 'project_id') : undefined,
        });
        summary.questions++;
      }
    }
  } finally {
    client.close();
  }
}

async function importWorker(
  store: OfficeDatabase,
  workerId: string,
  file: string,
  summary: ImportSummary
): Promise<void> {
  const client = createClient({ url: `file:${file}` });
  try {
    const have = await tables(client);
    if (!have.has('worker_state')) return;
    const state = (
      await client.execute({
        sql: 'SELECT * FROM worker_state WHERE id = ?',
        args: [workerId],
      })
    ).rows[0];
    if (state?.['config'] === null || state?.['config'] === undefined) return;

    const config = JSON.parse(String(state['config'])) as WorkerConfig;
    await store.workers.saveConfig(config, text(state, 'status') as never);
    await store.workers.updateState(workerId, {
      awaitingInput: Number(state['awaiting_input']) === 1,
      lastQuestion: state['last_question']
        ? text(state, 'last_question')
        : null,
    });
    summary.workers++;

    if (have.has('conversation_history')) {
      for (const row of await rows(client, 'conversation_history', 'id')) {
        const metadata = row['metadata'];
        await store.conversations.append(
          workerId,
          text(row, 'role'),
          text(row, 'content'),
          metadata ? JSON.parse(String(metadata)) : undefined
        );
        summary.conversations++;
      }
    }
    if (have.has('message_queue')) {
      for (const row of await rows(client, 'message_queue', 'rowid')) {
        await store.queue.enqueue(workerId, toQueued(row));
        summary.queued++;
      }
    }
    if (have.has('inbox')) {
      for (const row of await rows(client, 'inbox', 'rowid')) {
        await store.inbox.add(workerId, toInbox(row));
        summary.inbox++;
      }
    }
  } finally {
    client.close();
  }
}

/**
 * Copy the legacy stores into office.db. Run once, on a new office.db. The
 * legacy files are left in place.
 */
export async function importLegacyData(
  store: OfficeDatabase,
  sources: LegacySources
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    projects: 0,
    workers: 0,
    queued: 0,
    inbox: 0,
    questions: 0,
    conversations: 0,
  };
  if (fs.existsSync(sources.ceoDb)) {
    await importCeo(store, sources.ceoDb, summary);
  }
  if (fs.existsSync(sources.workersDir)) {
    for (const workerId of fs.readdirSync(sources.workersDir).sort()) {
      const file = path.join(sources.workersDir, workerId, 'worker.db');
      if (!fs.existsSync(file)) continue;
      try {
        await importWorker(store, workerId, file, summary);
      } catch (error) {
        Logger.warn(`Legacy import: skipped worker ${workerId}`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  Logger.info('Imported legacy data into office.db', { ...summary });
  return summary;
}
