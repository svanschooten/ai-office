import { createClient, Client, InStatement, ResultSet } from '@libsql/client';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import {
  DatabaseError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { MIGRATIONS, Migration } from './migrations';
import { copyBeforeUpgrade, upgradeDone } from './upgrade-copy';

/** How long a statement waits for a lock another process holds. */
const BUSY_TIMEOUT = 'PRAGMA busy_timeout=5000';

/** Something that runs SQL: the database or an open transaction. */
export interface Executor {
  execute(statement: InStatement): Promise<ResultSet>;
}

/**
 * The office database: one libSQL file in WAL mode. All SQL lives in
 * `src/store/`; the rest of the code uses the repositories.
 */
export class Database implements Executor {
  private readonly client: Client;
  private queue: Promise<unknown> = Promise.resolve();
  private reader: Promise<Client> | undefined;

  /**
   * @param file Path to the database file, or ':memory:'
   * @param options.readOnly Change neither the file nor its log, not even when
   *   the process ends: only for a file that exists
   */
  constructor(
    readonly file: string,
    { readOnly = false }: { readOnly?: boolean } = {}
  ) {
    if (file !== ':memory:' && !readOnly) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    this.client = createClient({
      url: readOnly ? readOnlyUrl(file) : `file:${file}`,
    });
  }

  /** Open a database and bring its schema up to date. */
  static async open(
    file: string,
    migrations: readonly Migration[] = MIGRATIONS
  ): Promise<Database> {
    const db = new Database(file);
    await db.migrate(migrations);
    return db;
  }

  /**
   * Reads on a connection of their own, which wait for no transaction and
   * can't write. They see what is committed when they run: not what was only
   * asked for before them. For a look that is taken again when something
   * changes, such as the scheduler's; read what a write depends on with
   * `execute` or in its transaction.
   */
  readonly reads: Executor = {
    execute: async statement => {
      // Each connection to ':memory:' is a database of its own
      if (this.file === ':memory:') return this.execute(statement);
      this.reader ??= openReader(this.file).catch(error => {
        this.reader = undefined; // So the next read tries again
        throw error;
      });
      return (await this.reader).execute(statement);
    },
  };

  /** Run one statement. Statements and transactions run one at a time. */
  execute(statement: InStatement): Promise<ResultSet> {
    return this.serialize(() => this.client.execute(statement));
  }

  /**
   * Run `fn` in a write transaction. Inside `fn`, use `tx` only: calling the
   * database itself would wait for the transaction and deadlock.
   */
  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      const tx = await this.client.transaction('write');
      try {
        const result = await fn(tx);
        await tx.commit();
        return result;
      } catch (error) {
        await tx.rollback();
        throw error;
      } finally {
        tx.close();
      }
    });
  }

  /**
   * A transaction whose deleted and replaced text is overwritten in the file.
   * Every change of a table with such text goes through it, as others leave
   * copies when they move rows.
   */
  async erasing<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    const result = await this.transaction(async tx => {
      // Here, as the client may open another connection for a transaction
      await tx.execute('PRAGMA secure_delete=ON');
      return fn(tx);
    });
    // The log beside the file has the old text until it is emptied
    await this.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    return result;
  }

  /**
   * One connection, one statement at a time: an in-memory database can't
   * run a statement while a transaction holds its only connection.
   */
  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The schema version (`PRAGMA user_version`). */
  async version(): Promise<number> {
    const result = await this.execute('PRAGMA user_version');
    return Number(result.rows[0]?.['user_version'] ?? 0);
  }

  /**
   * Apply every migration newer than the current version, each in its own
   * transaction together with the version bump.
   *
   * A new database (version 0) is created in one transaction: every
   * migration, then `onCreate`. If any of it fails, the database stays at
   * version 0 and the next open tries again.
   */
  async migrate(
    migrations: readonly Migration[] = MIGRATIONS,
    onCreate?: (tx: Executor) => Promise<void>
  ): Promise<void> {
    await this.execute('PRAGMA journal_mode=WAL');
    // What is done stays done when the power fails: else a call that was sent,
    // or work that was finished just before, could be done again
    await this.execute('PRAGMA synchronous=FULL');
    await this.execute(BUSY_TIMEOUT);
    await this.execute('PRAGMA foreign_keys=ON');

    const current = await this.version();
    const latest = migrations.at(-1)?.version ?? 0;
    if (current > latest) {
      throw new DatabaseError(
        `${this.file} has schema version ${current}, newer than this build supports (${latest})`
      );
    }
    if (current === 0) {
      await this.transaction(async tx => {
        for (const migration of migrations) {
          await applyMigration(tx, migration);
        }
        if (onCreate !== undefined) await onCreate(tx);
      });
      return;
    }
    const onDisk = this.file !== ':memory:';
    if (onDisk && current < latest) {
      await copyBeforeUpgrade(this.file, current, () => this.foldLog());
    }
    for (const migration of migrations) {
      if (migration.version <= current) continue;
      await this.transaction(tx => applyMigration(tx, migration));
    }
    if (onDisk) {
      upgradeDone(this.file);
      if (current < latest) await this.giveBack();
    }
  }

  /** Make the file smaller when an upgrade left most of it empty. */
  private async giveBack(): Promise<void> {
    const pragma = async (name: string) =>
      Number((await this.execute(`PRAGMA ${name}`)).rows[0]?.[name] ?? 0);
    const [free, all] = [
      await pragma('freelist_count'),
      await pragma('page_count'),
    ];
    if (free * 2 <= all) return;
    try {
      await this.execute('VACUUM');
      await this.foldLog();
    } catch (error) {
      // It works as well at its old size, which SQLite uses again
      Logger.warn('Could not make the database smaller', {
        error: errorMessage(error),
      });
    }
  }

  /** Put all of the log beside the file into it. */
  async foldLog(): Promise<void> {
    const result = await this.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    if (Number(result.rows[0]?.['busy'] ?? 0) !== 0) {
      throw new Error('another program is using the database');
    }
  }

  async close(): Promise<void> {
    await this.queue;
    try {
      (await this.reader)?.close();
    } finally {
      this.client.close();
    }
  }
}

/**
 * A connection that can't write, by SQLite's own `mode=ro`. The client knows no
 * such parameter, so SQLite's URL goes to it encoded, as the path.
 */
function readOnlyUrl(file: string): string {
  // SQLite takes no host name: a Windows share goes in the path
  const url = pathToFileURL(file).href.replace(/^file:\/\/(?!\/)/, 'file:////');
  return `file:${encodeURIComponent(`${url}?mode=ro`)}`;
}

async function openReader(file: string): Promise<Client> {
  // One connection, as these settings are the connection's
  const client = createClient({ url: `file:${file}`, concurrency: 1 });
  await client.execute(BUSY_TIMEOUT);
  await client.execute('PRAGMA query_only=ON');
  return client;
}

async function applyMigration(tx: Executor, migration: Migration) {
  for (const statement of migration.statements) {
    await tx.execute(statement);
  }
  await tx.execute(`PRAGMA user_version = ${migration.version}`);
}
