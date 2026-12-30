/**
 * The database of a backup, made ready for an office (ADR-037). A backup isn't
 * trusted: others may reach the folder it was in. So its rows go into a new
 * database that this version makes itself. What else the file defines, such as
 * a trigger that would allow a tool again, is never used.
 */
import { createClient } from '@libsql/client';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { DatabaseError } from '@svanschooten/ai-office-core/errors';
import { quoted, SIGN_INS } from './backup-copy';
import { Database, type Executor } from './database';
import { MIGRATIONS } from './migrations';
import { now, optStr, str } from './repositories/rows';

/** Documents are read again: their folders may be newer than the backup. */
const MADE_AGAIN = ['doc_files', 'doc_chunks'];

/** Work that would go on by itself. The other states wait for the user. */
const AT_WORK = ['analyzing', 'staffing', 'planning', 'executing'];

/** Without what follows the `?`, which a backup leaves out. */
const address = (url: string) => url.split('?', 1)[0]!;

/** The files of the office in the backup `from`, by their name in it. */
export async function filesInBackup(
  from: string
): Promise<Map<string, string>> {
  const client = createClient({ url: `file:${from}`, concurrency: 1 });
  try {
    const { rows } = await client.execute(
      'SELECT name, content FROM backup_files ORDER BY name'
    );
    return new Map(rows.map(row => [str(row, 'name'), str(row, 'content')]));
  } finally {
    client.close();
  }
}

/** Make the new database `to` with the rows of the backup `from`. */
export async function restoreDatabase(
  from: string,
  schema: number,
  to: string
): Promise<void> {
  const migrations = MIGRATIONS.filter(({ version }) => version <= schema);
  if (migrations.length === 0) throw new DatabaseError('it has no version');
  await (await Database.open(to, migrations)).close();
  // One connection: what is attached to one isn't there on another
  const client = createClient({ url: `file:${to}`, concurrency: 1 });
  try {
    await client.execute('PRAGMA trusted_schema=OFF');
    // Tables are filled in the order of their names
    await client.execute('PRAGMA foreign_keys=OFF');
    await client.execute({
      sql: 'ATTACH ? AS backup',
      args: [`${pathToFileURL(path.resolve(from)).href}?mode=ro`],
    });
    const tx = await client.transaction('write');
    try {
      await copyRows(tx);
      await tx.commit();
    } finally {
      tx.close();
    }
  } finally {
    client.close();
  }
  // Brought up to date here, so that a failure costs nothing
  await (await Database.open(to)).close();
}

async function columnsOf(
  tx: Executor,
  schema: 'main' | 'backup',
  table: string
): Promise<string[]> {
  const { rows } = await tx.execute(
    `PRAGMA ${schema}.table_info(${quoted(table)})`
  );
  return rows.map(row => str(row, 'name'));
}

async function copyRows(tx: Executor): Promise<void> {
  const tablesOf = async (schema: 'main' | 'backup') => {
    const { rows } = await tx.execute(
      `SELECT name FROM ${schema}.sqlite_master
       WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name`
    );
    return rows.map(row => str(row, 'name'));
  };
  const own = (await tablesOf('main')).filter(
    name =>
      !name.startsWith('sqlite_') &&
      !name.startsWith('doc_chunks_') &&
      name !== 'libsql_vector_meta_shadow'
  );
  const there = new Set(await tablesOf('backup'));
  for (const name of own) {
    if (SIGN_INS.includes(name) || MADE_AGAIN.includes(name)) continue;
    const columns = await columnsOf(tx, 'main', name);
    const given = there.has(name) ? await columnsOf(tx, 'backup', name) : [];
    if (!columns.every(column => given.includes(column))) {
      throw new DatabaseError(`its table ${name} is not that of an office`);
    }
    const list = columns.map(quoted).join(', ');
    await tx.execute(`DELETE FROM main.${quoted(name)}`);
    await tx.execute(
      `INSERT INTO main.${quoted(name)} (${list})
       SELECT ${list} FROM backup.${quoted(name)}`
    );
  }
  // Else a number that was used and removed is given out again
  if (there.has('sqlite_sequence')) {
    await tx.execute('DELETE FROM main.sqlite_sequence');
    await tx.execute({
      sql: `INSERT INTO main.sqlite_sequence (name, seq)
            SELECT name, seq FROM backup.sqlite_sequence
            WHERE name IN (SELECT value FROM json_each(?))`,
      args: [JSON.stringify(own.filter(name => !MADE_AGAIN.includes(name)))],
    });
  }
}

export interface KnownConnection {
  url: string;
  keyEnv: string | undefined;
}

/** The connections of an office, as they are now. */
export async function connectionsIn(
  file: string
): Promise<Map<string, KnownConnection>> {
  const db = new Database(file, { readOnly: true });
  try {
    const { rows } = await db.execute(
      'SELECT id, url, key_env FROM connections'
    );
    return new Map(
      rows.map(row => [
        str(row, 'id'),
        { url: address(str(row, 'url')), keyEnv: optStr(row, 'key_env') },
      ])
    );
  } finally {
    await db.close();
  }
}

export interface Settled {
  /** Projects that were at work, and are paused now. */
  projects: string[];
  /** Routines that were on, and are paused now. */
  routines: string[];
  /** How many calls of connections waited, and are closed now. */
  calls: number;
  /** How many messages waited for the CEO, which answers them now. */
  forCeo: number;
  /** Connections whose key goes to the same address as it did. */
  sameConnections: string[];
  /** Connections that named a variable for their key, and no longer do. */
  withoutVariable: string[];
}

/**
 * Let nothing go on by itself in a restored database. `known` are the
 * connections of the office before the restore.
 */
export async function settleRestored(
  db: Database,
  known: ReadonlyMap<string, KnownConnection>
): Promise<Settled> {
  const settled = await db.transaction(async tx => {
    const at = now();
    const states = AT_WORK.map(state => `'${state}'`).join(', ');
    const projects = await tx.execute(
      `SELECT id, name FROM projects WHERE status IN (${states}) ORDER BY created_at`
    );
    await tx.execute({
      sql: `UPDATE projects SET paused_from = status, status = 'paused',
              pause_reason = 'restored', updated_at = ?
            WHERE status IN (${states})`,
      args: [at],
    });
    const routines = await tx.execute(
      "SELECT name FROM routines WHERE status = 'on' ORDER BY number"
    );
    await tx.execute(
      "UPDATE routines SET status = 'paused', next_at = NULL WHERE status = 'on'"
    );
    // Its files may be newer now: resuming all after a crash leaves it out
    await tx.execute({
      sql: `UPDATE projects SET pause_reason = 'restored', updated_at = ?
            WHERE status = 'paused' AND pause_reason = 'recovered_after_crash'`,
      args: [at],
    });
    // They may have been sent after the backup was made
    const calls = await tx.execute({
      sql: `UPDATE connection_calls SET state = 'closed', question = NULL,
              note = 'the office was restored from a backup', updated_at = ?
            WHERE state IN ('waiting', 'sending', 'asks')`,
      args: [at],
    });
    const forCeo = await tx.execute(
      `SELECT count(*) AS n FROM messages WHERE to_addr = 'ceo'
       AND status IN ('pending', 'reserved', 'processing')`
    );
    await tx.execute('UPDATE connection_tools SET ask = 1 WHERE enabled = 1');
    const connections = await tx.execute(
      'SELECT id, url, key_env FROM connections ORDER BY id'
    );
    const same: string[] = [];
    const withoutVariable: string[] = [];
    for (const row of connections.rows) {
      const id = str(row, 'id');
      const before = known.get(id);
      const stays = before?.url === address(str(row, 'url'));
      if (stays) same.push(id);
      const variable = optStr(row, 'key_env');
      if (variable === undefined) continue;
      if (stays && before.keyEnv === variable) continue;
      await tx.execute({
        sql: 'UPDATE connections SET key_env = NULL WHERE id = ?',
        args: [id],
      });
      withoutVariable.push(id);
    }
    // It was made while the office ran, which isn't a crash. And no folder is
    // put back to a save point because that was going on then
    await tx.execute(
      "UPDATE office_state SET value = '0' WHERE key = 'running'"
    );
    await tx.execute(
      "UPDATE office_state SET value = '' WHERE key LIKE 'restoring:%'"
    );
    return {
      projects: projects.rows.map(r => optStr(r, 'name') ?? str(r, 'id')),
      routines: routines.rows.map(row => str(row, 'name')),
      calls: calls.rowsAffected,
      forCeo: Number(forCeo.rows[0]!['n']),
      sameConnections: same,
      withoutVariable,
    };
  });
  return settled;
}
