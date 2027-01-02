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
import type { ProjectState } from '@svanschooten/ai-office-core/lifecycle';
import { quoted, SIGN_INS } from './backup-copy';
import { Database, type Executor } from './database';
import { MIGRATIONS } from './migrations';
import { comesAlong } from './repositories/office-state';
import { now, optStr, str } from './repositories/rows';

/** Documents are read again: their folders may be newer than the backup. */
const MADE_AGAIN = ['doc_files', 'doc_chunks'];

/**
 * States in which a project has no team and waits for the user. In any other,
 * also one that is added later, it would go on by itself.
 */
const AT_REST = [
  'draft',
  'proposed',
  'completed',
  'archived',
  'paused',
  'failed',
  'cancelled',
] as const satisfies readonly ProjectState[];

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

export interface ProjectInBackup {
  id: string;
  name: string;
  folder: string;
  /** Where its text may go. */
  textRule: string | undefined;
}

export interface RoutineInBackup {
  name: string;
  folder: string;
}

/** The projects and routines in the backup `from`, without archived ones. */
export async function foldersInBackup(
  from: string
): Promise<{ projects: ProjectInBackup[]; routines: RoutineInBackup[] }> {
  const client = createClient({ url: `file:${from}`, concurrency: 1 });
  try {
    const projects = await client.execute(
      "SELECT * FROM projects WHERE status <> 'archived' ORDER BY created_at"
    );
    const routines = await client.execute(
      'SELECT name, root_directory FROM routines ORDER BY number'
    );
    return {
      projects: projects.rows.map(row => ({
        id: str(row, 'id'),
        name: optStr(row, 'name') ?? str(row, 'id'),
        folder: str(row, 'root_directory'),
        textRule: optStr(row, 'text_rule'),
      })),
      routines: routines.rows.map(row => ({
        name: str(row, 'name'),
        folder: str(row, 'root_directory'),
      })),
    };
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
  /** The tools that are on. */
  tools: string[];
}

/** The connections of an office, as they are now. */
export async function connectionsIn(
  file: string
): Promise<Map<string, KnownConnection>> {
  const db = new Database(file, { readOnly: true });
  try {
    const { rows } = await db.execute(
      'SELECT id, url, key_env FROM connections ORDER BY id'
    );
    const { rows: tools } = await db.execute(
      'SELECT connection, name FROM connection_tools WHERE enabled = 1 ORDER BY name'
    );
    return new Map(
      rows.map(row => [
        str(row, 'id'),
        {
          url: address(str(row, 'url')),
          keyEnv: optStr(row, 'key_env'),
          tools: tools
            .filter(tool => str(tool, 'connection') === str(row, 'id'))
            .map(tool => str(tool, 'name')),
        },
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
 * connections of the office before the restore, and `held` the ids of projects
 * whose folder they may not have.
 */
export async function settleRestored(
  db: Database,
  known: ReadonlyMap<string, KnownConnection>,
  held: readonly string[] = []
): Promise<Settled> {
  const settled = await db.transaction(async tx => {
    const at = now();
    const states = AT_REST.map(state => `'${state}'`).join(', ');
    // A proposed one starts at the user's yes to its team
    const toPause = `(status NOT IN (${states}) OR
      (status = 'proposed' AND id IN (SELECT value FROM json_each(?))))`;
    const projects = await tx.execute({
      sql: `SELECT id, name FROM projects WHERE ${toPause} ORDER BY created_at`,
      args: [JSON.stringify(held)],
    });
    await tx.execute({
      sql: `UPDATE projects SET paused_from = status, status = 'paused',
              pause_reason = 'restored', updated_at = ?
            WHERE ${toPause}`,
      args: [at, JSON.stringify(held)],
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
    const state = await tx.execute('SELECT key FROM office_state');
    for (const key of state.rows.map(row => str(row, 'key'))) {
      if (comesAlong(key)) continue;
      await tx.execute({
        sql: 'DELETE FROM office_state WHERE key = ?',
        args: [key],
      });
    }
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

export interface WorkOfOffice {
  /** What the office remembers of its user, by number. */
  memory: Map<number, string>;
  /** Those hired, with the version of their position they work from. */
  workers: Map<string, { name: string; version: string | undefined }>;
}

/** Of the database of an office, or of a backup; also of an older one. */
export async function workOfOffice(file: string): Promise<WorkOfOffice> {
  const db = new Database(file, { readOnly: true });
  try {
    const { rows: tables } = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    );
    const has = (name: string) => tables.some(row => str(row, 'name') === name);
    const rowsOf = async (table: string, sql: string) =>
      has(table) ? (await db.execute(sql)).rows : [];
    const facts = await rowsOf(
      'memory_facts',
      'SELECT number, text FROM memory_facts'
    );
    const hired = await rowsOf(
      'workers',
      "SELECT id, name, config FROM workers WHERE status != 'terminated' ORDER BY created_at, id"
    );
    return {
      memory: new Map(
        facts.map(row => [Number(row['number']), str(row, 'text')])
      ),
      workers: new Map(
        hired.map(row => [
          str(row, 'id'),
          {
            name: str(row, 'name'),
            version: (
              JSON.parse(str(row, 'config')) as { template_version?: string }
            ).template_version,
          },
        ])
      ),
    };
  } finally {
    await db.close();
  }
}
