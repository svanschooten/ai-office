/**
 * Lets one daemon at a time run on a home folder. A process number on file
 * can't tell: after a crash the number may belong to another program, and in
 * a container the daemon is always number 1. The system drops this lock when
 * the process that holds it ends, however it ends.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createClient, type Client } from '@libsql/client';

export interface HomeLock {
  release(): void;
}

/**
 * Take the lock in `file`; undefined when another process has it. It is an
 * open write transaction on an empty database, since Node has no file locks
 * of its own and SQLite has them on every system.
 */
export async function lockHome(file: string): Promise<HomeLock | undefined> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let client: Client | undefined;
  try {
    client = createClient({ url: `file:${file}` });
    const held = client;
    const transaction = await client.transaction('write');
    return {
      release: () => {
        transaction.close();
        held.close();
      },
    };
  } catch (error) {
    client?.close();
    if ((error as { code?: unknown }).code === 'SQLITE_BUSY') return undefined;
    throw new Error(`Could not lock ${file}: ${(error as Error).message}`, {
      cause: error,
    });
  }
}
