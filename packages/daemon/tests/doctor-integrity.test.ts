import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { createClient } from '@libsql/client';
import type { Check } from '@svanschooten/ai-office-core/diagnosis';
import { diagnose } from '../src/doctor';
import { OfficeDatabase } from '../src/store/office-database';

let base: string;
let home: string;
let file: string;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-integrity-'));
  home = path.join(base, 'home');
  fs.mkdirSync(home);
  file = path.join(home, 'office.db');
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

const run = () => diagnose({ home, env: {} });
const named = async (name: string) => (await run()).find(c => c.name === name);

/** A real office database, all of it in the one file. */
async function healthy(target: string, ...statements: string[]) {
  const database = new OfficeDatabase(target);
  await database.initializeSchema();
  for (const statement of statements) await database.db.execute(statement);
  await database.db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  await database.close();
}

/** `diagnose()` in a process of its own, from the sources. */
async function runInProcess(): Promise<Check[]> {
  const root = path.resolve(__dirname, '../../..');
  const doctor = path.resolve(__dirname, '../src/doctor.ts');
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--import',
      'tsx',
      '-e',
      `require(${JSON.stringify(doctor)})
         .diagnose({ home: ${JSON.stringify(home)}, env: {} })
         .then(checks => console.log(JSON.stringify(checks)))`,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: path.join(root, 'tsconfig.base.json'),
      },
    }
  );
  return JSON.parse(stdout) as Check[];
}

const digest = (target: string) =>
  fs.existsSync(target)
    ? createHash('sha256').update(fs.readFileSync(target)).digest('hex')
    : undefined;

describe('doctor: database integrity', () => {
  it('says that a healthy database is not damaged', async () => {
    await healthy(file);

    expect(await named('database integrity')).toEqual({
      name: 'database integrity',
      status: 'ok',
      message: 'Not damaged',
    });
  });

  it('says nothing without a database', async () => {
    const checks = await run();

    expect(checks.map(c => c.name)).not.toContain('database integrity');
    expect(checks.find(c => c.name === 'database')).toMatchObject({
      status: 'ok',
      message: 'Created at the first start',
    });
    expect(fs.existsSync(file)).toBe(false);
  });

  it('fails for a damaged copy, and still runs the other checks', async () => {
    const source = path.join(base, 'source.db');
    await healthy(source);
    const bytes = fs.readFileSync(source);
    // Everything after the first pages, which hold the start of the schema
    bytes.fill(0x5a, 3 * 4096);
    fs.writeFileSync(file, bytes);
    const before = digest(file);

    const checks = await run();

    const check = checks.find(c => c.name === 'database integrity')!;
    expect(check.status).toBe('fail');
    expect(check.message).toContain('The database is damaged');
    expect(check.message).toContain('ai-office stop');
    expect(check.message).toContain('backup');
    expect(checks.map(c => c.name)).toEqual(
      expect.arrayContaining(['database', 'disk space', 'permissions'])
    );
    expect(digest(file)).toBe(before);
  });

  it('fails for a file that is no database', async () => {
    fs.writeFileSync(file, 'not a database '.repeat(1000));

    expect(await named('database integrity')).toMatchObject({
      status: 'fail',
      message: expect.stringContaining('file is not a database'),
    });
  });

  it('gives only the first few remarks of SQLite', async () => {
    // Rows that break a rule added behind SQLite's back: a remark for each
    await healthy(
      file,
      'CREATE TABLE loose (a INTEGER)',
      `INSERT INTO loose WITH RECURSIVE n(i) AS
         (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
         SELECT NULL FROM n`
    );
    const client = createClient({ url: `file:${file}` });
    await client.execute('PRAGMA writable_schema=ON');
    await client.execute(
      "UPDATE sqlite_schema SET sql = 'CREATE TABLE loose (a INTEGER NOT NULL)' WHERE name = 'loose'"
    );
    await client.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    client.close();

    const check = (await named('database integrity'))!;

    expect(check.status).toBe('fail');
    expect(check.message.match(/NULL value in loose\.a/g)).toHaveLength(3);
    expect(check.message).toContain('and more');
  });

  // In a process that ends by itself: libsql closes some connections only then,
  // and a writable one would move the log into the file at that moment
  it.each(['ok', 'fail'])(
    'leaves the file and its log as they are (%s), also after the process ends',
    async status => {
      // A name that has to be encoded in a URL
      home = path.join(base, 'my home #1 100%?');
      if (process.platform === 'win32') home = path.join(base, 'my home #1');
      fs.mkdirSync(home);
      file = path.join(home, 'office.db');
      const source = path.join(base, 'source.db');
      await healthy(source);
      const database = new OfficeDatabase(source);
      await database.db.execute('CREATE TABLE late (a)');
      // As after a crash: what was written last is only in the log
      fs.copyFileSync(source, file);
      fs.copyFileSync(`${source}-wal`, `${file}-wal`);
      await database.close();
      if (status === 'fail') {
        const bytes = fs.readFileSync(file);
        bytes.fill(0x5a, 3 * 4096);
        fs.writeFileSync(file, bytes);
      }
      expect(fs.statSync(`${file}-wal`).size).toBeGreaterThan(0);
      const before = [digest(file), digest(`${file}-wal`)];

      const checks = await runInProcess();

      expect(checks.find(c => c.name === 'database integrity')).toMatchObject({
        status,
      });
      expect([digest(file), digest(`${file}-wal`)]).toEqual(before);
    },
    60_000
  );

  it('checks the database of a running office', async () => {
    const database = new OfficeDatabase(file);
    await database.initializeSchema();
    try {
      const checks = await diagnose({ home, env: {}, database });
      expect(checks.find(c => c.name === 'database integrity')).toMatchObject({
        status: 'ok',
      });
      // Still usable afterwards
      await expect(database.db.version()).resolves.toBeGreaterThan(0);
    } finally {
      await database.close();
    }
  });

  it('reports a locked database and goes on', async () => {
    // Alone from the start: an earlier connection would keep it from locking
    const holder = createClient({ url: `file:${file}` });
    try {
      await holder.execute('PRAGMA locking_mode=EXCLUSIVE');
      await holder.execute('PRAGMA journal_mode=WAL');
      await holder.execute('CREATE TABLE held (a)');

      const checks = await run();

      expect(checks.find(c => c.name === 'database integrity')).toMatchObject({
        status: 'warn',
        message: expect.stringContaining('locked'),
      });
      expect(checks.map(c => c.name)).toContain('disk space');
    } finally {
      holder.close();
    }
  }, 30_000);

  it('reports a database that can not be opened and goes on', async () => {
    // A folder in its place: unreadable also for root, unlike chmod 000
    fs.mkdirSync(file);

    const checks = await run();

    expect(checks.find(c => c.name === 'database')).toMatchObject({
      status: 'fail',
      message: expect.stringContaining("Can't be read"),
    });
    expect(checks.find(c => c.name === 'database integrity')).toMatchObject({
      status: 'warn',
      message: expect.stringContaining('Could not be checked'),
    });
    expect(checks.map(c => c.name)).toContain('disk space');
  });
});
