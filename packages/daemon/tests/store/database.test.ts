import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Database } from '../../src/store/database';
import { MIGRATIONS, Migration } from '../../src/store/migrations';
import { ProjectRepository } from '../../src/store/repositories/projects';

describe('Database migrations', () => {
  const dirs: string[] = [];
  const tmpFile = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-db-'));
    dirs.push(dir);
    return path.join(dir, 'office.db');
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('has consecutive migration versions starting at 1', () => {
    expect(MIGRATIONS.map(m => m.version)).toEqual(
      MIGRATIONS.map((_, i) => i + 1)
    );
  });

  it('migrates an empty database to the latest version', async () => {
    const db = await Database.open(':memory:');
    expect(await db.version()).toBe(MIGRATIONS.at(-1)!.version);
    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    );
    const names = tables.rows.map(r => r['name']);
    for (const table of [
      'projects',
      'teams',
      'team_slots',
      'workers',
      'conversations',
      'messages',
      'doc_files',
      'doc_chunks',
    ]) {
      expect(names).toContain(table);
    }
    await db.close();
  });

  it('is idempotent and keeps data across reopen', async () => {
    const file = tmpFile();
    const first = await Database.open(file);
    await first.execute(
      "INSERT INTO messages (id, thread_id, from_addr, to_addr, lane, intent, subject, markdown, available_at, created_at, updated_at) VALUES ('q', 'q', 's', 'user', 'mail', 'request', 'Question', 't', 'now', 'now', 'now')"
    );
    await first.close();

    const second = await Database.open(file);
    const rows = await second.execute('SELECT id FROM messages');
    expect(rows.rows.map(r => r['id'])).toEqual(['q']);
    await second.close();
  });

  it('gets smaller without the vector index of before, and keeps the rest', async () => {
    const file = tmpFile();
    const before = await Database.open(file, MIGRATIONS.slice(0, 39));
    const vector = `[${Array.from({ length: 384 }, (_, i) => i / 384).join()}]`;
    for (let i = 0; i < 40; i++) {
      await before.execute({
        sql: `INSERT INTO doc_chunks (scope, path, chunk, heading, text, hash, embedding, updated_at)
              VALUES ('/a', 'x.md', ?, '', ?, 'h', vector32(?), 'now')`,
        args: [i, `text ${i}`, vector],
      });
    }
    await before.close();
    const size = fs.statSync(file).size;

    const db = await Database.open(file);
    const rows = await db.execute('SELECT count(*) AS n FROM doc_chunks');
    expect(rows.rows[0]!['n']).toBe(40);
    const whole = await db.execute('PRAGMA integrity_check');
    expect(whole.rows[0]!['integrity_check']).toBe('ok');
    const index = await db.execute(
      "SELECT name FROM sqlite_master WHERE name LIKE 'doc_chunks_vector%'"
    );
    expect(index.rows).toEqual([]);
    await db.close();
    expect(fs.statSync(file).size).toBeLessThan(size / 2);
  });

  it('reads what is committed without waiting for a transaction', async () => {
    const db = await Database.open(tmpFile());
    const versions = async () =>
      (await db.reads.execute('SELECT n FROM seen')).rows.map(r => r['n']);
    await db.execute('CREATE TABLE seen (n)');
    await db.execute('INSERT INTO seen VALUES (1)');
    await db.transaction(async tx => {
      await tx.execute('INSERT INTO seen VALUES (2)');
      // Through the database itself this would never return
      expect(await versions()).toEqual([1]);
    });
    expect(await versions()).toEqual([1, 2]);
    await expect(
      db.reads.execute('INSERT INTO seen VALUES (3)')
    ).rejects.toThrow(/readonly/);
    await db.close();
  });

  it('reads the same database when it is in memory', async () => {
    const db = await Database.open(':memory:');
    await db.execute('CREATE TABLE seen (n)');
    await db.execute('INSERT INTO seen VALUES (1)');
    const { rows } = await db.reads.execute('SELECT n FROM seen');
    expect(rows.map(r => r['n'])).toEqual([1]);
    await db.close();
  });

  it('applies only newer migrations, each atomically', async () => {
    const file = tmpFile();
    const v1: Migration = {
      version: 1,
      name: 'one',
      statements: ['CREATE TABLE a (x)'],
    };
    const broken: Migration = {
      version: 2,
      name: 'two',
      statements: ['CREATE TABLE b (x)', 'NOT SQL'],
    };
    const db = await Database.open(file, [v1]);
    await expect(db.migrate([v1, broken])).rejects.toThrow();
    // The failed migration left no trace and no version bump
    expect(await db.version()).toBe(1);
    const b = await db.execute(
      "SELECT name FROM sqlite_master WHERE name = 'b'"
    );
    expect(b.rows).toHaveLength(0);
    await db.close();
  });

  it('creates a new database in one transaction with onCreate', async () => {
    const file = tmpFile();
    const db = new Database(file);
    await expect(
      db.migrate(undefined, async tx => {
        await tx.execute(
          "INSERT INTO messages (id, thread_id, from_addr, to_addr, lane, intent, subject, markdown, available_at, created_at, updated_at) VALUES ('q', 'q', 's', 'user', 'mail', 'request', 'Question', 't', 'now', 'now', 'now')"
        );
        throw new Error('import failed');
      })
    ).rejects.toThrow('import failed');
    // Nothing was created, so the next open starts over
    expect(await db.version()).toBe(0);
    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    );
    expect(tables.rows).toHaveLength(0);

    let ran = false;
    await db.migrate(undefined, async () => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(await db.version()).toBe(MIGRATIONS.at(-1)?.version);
    await db.close();
  });

  it('takes ambiguities from the analyses stored before', async () => {
    const db = await Database.open(
      tmpFile(),
      MIGRATIONS.filter(m => m.version < 22)
    );
    for (const [id, analysis] of [
      ['some', JSON.stringify({ ambiguities: ['The "tone"', 'Size'] })],
      ['empty', '{"ambiguities":[]}'],
      ['without', '{}'],
      ['none', null],
    ] as const) {
      await db.execute({
        sql: `INSERT INTO projects (id, description, status, root_directory, analysis, created_at, updated_at)
          VALUES (?, 'd', 'proposed', '/x', ?, 'now', 'now')`,
        args: [id, analysis],
      });
    }
    await db.migrate();
    const projects = await new ProjectRepository(db).list();
    expect(new Map(projects.map(p => [p.id, p.ambiguities]))).toEqual(
      new Map<string, string[] | undefined>([
        ['some', ['The "tone"', 'Size']],
        ['empty', undefined],
        ['without', undefined],
        ['none', undefined],
      ])
    );
    await db.close();
  });

  it('takes a name that no analysis gave for the one of the user', async () => {
    const db = await Database.open(
      tmpFile(),
      MIGRATIONS.filter(m => m.version < 23)
    );
    for (const [id, name, analysis] of [
      ['ceo', 'Shop', '{"formal_name":"Shop"}'],
      ['user', 'Mine', '{"formal_name":"Shop"}'],
      ['before', 'Mine', null],
      ['unnamed', null, null],
      ['empty', '', '{"formal_name":"Shop"}'],
      ['broken', 'Mine', '{'],
    ] as const) {
      await db.execute({
        sql: `INSERT INTO projects (id, name, description, status, root_directory, analysis, created_at, updated_at)
          VALUES (?, ?, 'd', 'proposed', '/x', ?, 'now', 'now')`,
        args: [id, name, analysis],
      });
    }
    await db.migrate();
    const projects = await new ProjectRepository(db).list();
    expect(
      projects
        .filter(p => p.namedByUser)
        .map(p => p.id)
        .sort()
    ).toEqual(['before', 'broken', 'user']);
    await db.close();
  });

  it('refuses a database from a newer build', async () => {
    const db = await Database.open(tmpFile());
    await db.execute('PRAGMA user_version = 999');
    await expect(db.migrate()).rejects.toThrow('newer than this build');
    await db.close();
  });

  it('uses WAL mode for file databases', async () => {
    const db = await Database.open(tmpFile());
    // Each change is on the disk before the office goes on
    const { rows } = await db.execute('PRAGMA synchronous');
    expect(rows[0]?.['synchronous']).toBe(2);
    const mode = await db.execute('PRAGMA journal_mode');
    expect(mode.rows[0]?.['journal_mode']).toBe('wal');
    await db.close();
  });

  it('serializes statements around a transaction', async () => {
    const db = await Database.open(':memory:');
    await db.execute('CREATE TABLE t (x)');
    const tx = db.transaction(async t => {
      await t.execute('INSERT INTO t VALUES (1)');
      await new Promise(r => setTimeout(r, 10));
      await t.execute('INSERT INTO t VALUES (2)');
    });
    // Runs after the transaction instead of failing on the busy connection
    const count = db.execute('SELECT count(*) AS n FROM t');
    await tx;
    expect(Number((await count).rows[0]?.['n'])).toBe(2);
    await db.close();
  });
});
