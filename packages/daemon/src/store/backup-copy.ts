/**
 * A copy of the office's database for a backup (ADR-037), made while the
 * office runs. `VACUUM INTO` copies the search index over documents too, which
 * is most of the file and comes out damaged. This copies the tables, and
 * leaves out what is made again.
 */
import { createClient, type InValue, type Row } from '@libsql/client';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { DatabaseError } from '@svanschooten/ai-office-core/errors';
import { str } from './repositories/rows';
import type { Executor } from './database';

/** Who may sign in: after a restore nobody but the user, with a new token. */
const SIGN_INS = ['api_tokens', 'auth_sessions'];

export interface BackupContent {
  /** The office's files by their name in the backup. */
  files: ReadonlyMap<string, string>;
  /** What the backup says of itself; it gets whose keys were left out. */
  about: (withoutKeys: string[]) => Record<string, unknown>;
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Let the office do something else: a statement keeps its thread busy. */
const breathe = () => new Promise(resolve => setImmediate(resolve));

/** What SQLite and the vector index keep for themselves. */
function isOwn(row: Row): boolean {
  const name = str(row, 'name');
  return (
    name.startsWith('sqlite_') ||
    name === 'libsql_vector_meta_shadow' ||
    str(row, 'tbl_name').endsWith('_vector_shadow') ||
    /libsql_vector_idx/i.test(str(row, 'sql'))
  );
}

/**
 * Copy the database at `from` into the new file `to`, as it is at one moment.
 * The office goes on writing meanwhile, and `from` is opened to read only.
 */
export async function copyForBackup(
  from: string,
  to: string,
  content: BackupContent
): Promise<void> {
  // One connection: what is attached to one isn't there on another
  const client = createClient({ url: `file:${to}`, concurrency: 1 });
  try {
    await client.execute({
      sql: 'ATTACH ? AS live',
      args: [`${pathToFileURL(path.resolve(from)).href}?mode=ro`],
    });
    // Deferred, as it only reads the office's own database
    const tx = await client.transaction('deferred');
    try {
      const withoutKeys = await copyTables(tx);
      await addContent(tx, content.files, content.about(withoutKeys));
      await tx.commit();
    } finally {
      tx.close();
    }
  } finally {
    client.close();
  }
}

/**
 * Copy one table. What follows the `?` in the address of a connection may be
 * a key. It is left out here: taken out afterwards, it could still be in the
 * file.
 */
async function copyRows(tx: Executor, name: string): Promise<string[]> {
  const table = quoted(name);
  if (name !== 'connections') {
    await tx.execute(`INSERT INTO main.${table} SELECT * FROM live.${table}`);
    return [];
  }
  const { rows } = await tx.execute(`PRAGMA live.table_info(${table})`);
  const columns = rows.map(row => quoted(str(row, 'name')));
  const values = columns.map(column =>
    column === '"url"'
      ? "CASE instr(url, '?') WHEN 0 THEN url ELSE substr(url, 1, instr(url, '?') - 1) END"
      : column
  );
  await tx.execute(
    `INSERT INTO main.${table} (${columns.join(', ')})
     SELECT ${values.join(', ')} FROM live.${table}`
  );
  const shortened = await tx.execute(
    `SELECT id FROM live.${table} WHERE instr(url, '?') > 0 ORDER BY id`
  );
  return shortened.rows.map(
    row => `connection ${str(row, 'id')}, the part of its address after ?`
  );
}

/** Whose keys were left out. */
async function copyTables(tx: Executor): Promise<string[]> {
  const withoutKeys: string[] = [];
  const schema = (
    await tx.execute(
      `SELECT type, name, tbl_name, sql FROM live.sqlite_master
       WHERE sql IS NOT NULL ORDER BY rowid`
    )
  ).rows.filter(row => !isOwn(row));
  const tables = schema.filter(row => str(row, 'type') === 'table');
  for (const table of tables) {
    await tx.execute(str(table, 'sql'));
    const name = str(table, 'name');
    if (SIGN_INS.includes(name)) continue;
    await breathe();
    withoutKeys.push(...(await copyRows(tx, name)));
  }
  // Else a number that was used and removed is given out again
  const counters = await tx.execute(
    "SELECT 1 FROM live.sqlite_master WHERE name = 'sqlite_sequence'"
  );
  if (counters.rows.length > 0) {
    await tx.execute('DELETE FROM main.sqlite_sequence');
    await tx.execute(
      'INSERT INTO main.sqlite_sequence SELECT * FROM live.sqlite_sequence'
    );
  }
  // After the rows, as a trigger would run for each
  for (const other of schema.filter(row => str(row, 'type') !== 'table')) {
    await breathe();
    await tx.execute(str(other, 'sql'));
  }
  const version = await tx.execute('PRAGMA live.user_version');
  await tx.execute(
    `PRAGMA main.user_version = ${Number(version.rows[0]!['user_version'])}`
  );
  return withoutKeys;
}

async function addContent(
  tx: Executor,
  files: BackupContent['files'],
  about: Record<string, unknown>
): Promise<void> {
  await tx.execute(
    'CREATE TABLE backup_files (name TEXT PRIMARY KEY, content TEXT NOT NULL)'
  );
  for (const [name, content] of files) {
    const args: InValue[] = [name, content];
    await tx.execute({ sql: 'INSERT INTO backup_files VALUES (?, ?)', args });
  }
  await tx.execute('CREATE TABLE backup_about (about TEXT NOT NULL)');
  await tx.execute({
    sql: 'INSERT INTO backup_about VALUES (?)',
    args: [JSON.stringify(about)],
  });
}

export interface BackupCopy {
  about: unknown;
  /** The version of the office's schema. */
  schema: number;
  files: string[];
  projects: { name: string | undefined; folder: string }[];
}

/** Read a copy back, and throw when any of it is damaged. */
export async function readBackupCopy(file: string): Promise<BackupCopy> {
  const client = createClient({ url: `file:${file}`, concurrency: 1 });
  try {
    const whole = await client.execute('PRAGMA integrity_check(3)');
    const problems = whole.rows.map(row => str(row, 'integrity_check'));
    if (problems.join() !== 'ok') throw new DatabaseError(problems.join('; '));
    const [about, version, files, projects] = [
      await client.execute('SELECT about FROM backup_about'),
      await client.execute('PRAGMA user_version'),
      await client.execute('SELECT name FROM backup_files ORDER BY name'),
      await client.execute(
        "SELECT name, root_directory FROM projects WHERE status <> 'archived' ORDER BY created_at"
      ),
    ];
    return {
      about: JSON.parse(str(about.rows[0]!, 'about')),
      schema: Number(version.rows[0]!['user_version']),
      files: files.rows.map(row => str(row, 'name')),
      projects: projects.rows.map(row => ({
        name: row['name'] === null ? undefined : str(row, 'name'),
        folder: str(row, 'root_directory'),
      })),
    };
  } finally {
    client.close();
  }
}
