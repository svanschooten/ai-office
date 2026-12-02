import type { Migration } from './index';

/**
 * Bounded context (ticket 035): a rolling summary per worker and thread of
 * the conversation that no longer fits in the prompt.
 */
export const migration007: Migration = {
  version: 7,
  name: 'summaries',
  statements: [
    `CREATE TABLE conversation_summaries (
      worker_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      through_seq INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (worker_id, thread_id)
    )`,
  ],
};
