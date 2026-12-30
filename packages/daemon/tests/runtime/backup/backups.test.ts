import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gunzipSync, gzipSync } from 'zlib';
import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadOfficeConfig,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { Backups } from '../../../src/runtime/backup/backups';
import { SIGN_INS } from '../../../src/store/backup-copy';
import { OfficeDatabase } from '../../../src/store/office-database';

const KEY = 'sk-canary-0123456789';

let work: string;
let folder: string | undefined;
let config: OfficeConfig;
let database: OfficeDatabase;
let backups: Backups;
let now: Date;
let projects: string[];

beforeEach(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-backups-test-'));
  folder = path.join(work, 'backups');
  fs.mkdirSync(folder);
  config = loadOfficeConfig({ home: path.join(work, 'home'), env: {} });
  database = new OfficeDatabase(config.paths.officeDb);
  await database.initializeSchema();
  projects = [];
  now = new Date('2026-12-30T21:45:00Z');
  backups = new Backups({
    paths: config.paths,
    settings: () => ({ ...config.global.backups, folder }),
    office: async () => '3f9a00aa77',
    projects: () => projects,
    keys: () => config.secrets.held(),
    now: () => now,
  });
});

afterEach(async () => {
  await database.close();
  fs.rmSync(work, { recursive: true, force: true });
});

const addProject = (id: string) =>
  database.db.execute({
    sql: `INSERT INTO projects (id, name, status, root_directory, created_at, updated_at)
          VALUES (?, ?, 'in_progress', ?, ?, ?)`,
    args: [id, id, `/work/${id}`, now.toISOString(), now.toISOString()],
  });

/** The database in a backup, opened as a restore would. */
async function opened(name: string) {
  const file = path.join(work, 'opened.db');
  const packed = fs.readFileSync(path.join(folder!, name));
  fs.writeFileSync(file, gunzipSync(packed));
  return createClient({ url: `file:${file}` });
}

describe('Backups', () => {
  it('copies the office while it is written to', async () => {
    await addProject('p1');
    const made = backups.make();
    await addProject('p2');
    const backup = await made;

    expect(backup).toMatchObject({
      name: 'ai-office-3f9a00aa-2026-12-30T214500Z.db.gz',
      madeAt: '2026-12-30T21:45:00.000Z',
      usable: true,
    });
    expect(backup.projects).toContainEqual({ name: 'p1', folder: '/work/p1' });
    const { name, madeAt, bytes, removed, ...rest } = backup;
    expect(removed).toEqual([]);
    expect((await backups.list()).items).toEqual([
      { name, madeAt, bytes, own: true },
    ]);
    expect(await backups.check(name)).toEqual({ name, madeAt, bytes, ...rest });
    // Nothing half done is left beside it
    expect(fs.readdirSync(folder!)).toEqual([backup.name]);
  });

  it('has every table, index and trigger', async () => {
    const { name } = await backups.make();
    const all = `SELECT type, name FROM sqlite_master
                 WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`;
    const names = (rows: { type?: unknown; name?: unknown }[]) =>
      rows.map(row => `${String(row.type)} ${String(row.name)}`);
    const live = names((await database.db.execute(all)).rows);
    const copy = await opened(name);
    const copied = names((await copy.execute(all)).rows);
    copy.close();

    expect(copied.filter(each => !live.includes(each))).toEqual([
      'table backup_about',
      'table backup_files',
    ]);
    expect(live.filter(each => !copied.includes(each))).toEqual([
      'table libsql_vector_meta_shadow',
    ]);
  });

  // What refers to a row that isn't in the backup stops a restore
  it('leaves out every table that refers to one it leaves out', async () => {
    const { rows } = await database.db.execute(
      `SELECT t.name AS name, f."table" AS refers
       FROM sqlite_master t, pragma_foreign_key_list(t.name) f
       WHERE t.type = 'table'`
    );
    expect(rows).toContainEqual({ name: 'phones', refers: 'auth_sessions' });
    const copied = rows.filter(
      ({ name, refers }) =>
        SIGN_INS.includes(String(refers)) && !SIGN_INS.includes(String(name))
    );
    expect(copied).toEqual([]);
  });

  it('holds no key, wherever one can be, and says which are missing', async () => {
    const { paths, secrets } = config;
    fs.writeFileSync(
      paths.backendsFile,
      `# api_key: ${KEY}-comment\nbackends:\n  mine:\n    type: openai-compatible\n    url: http://me:${KEY}-url@localhost:1/v1?key=${KEY}-query\n    api_key: ${KEY}-literal\n`
    );
    fs.appendFileSync(
      paths.configFile,
      `\nexecution:\n  env:\n    TOKEN: ${KEY}-env\n`
    );
    secrets.setBackendKey('openai', `${KEY}-stored`);
    secrets.setSignIn('gmail', {
      client_id: 'id',
      client_secret: `${KEY}-client`,
      service: 'gmail',
      refresh_token: `${KEY}-refresh`,
      scopes: [],
    });
    for (const file of [
      path.join(paths.configDir, 'backends.yaml.before-trials'),
      path.join(paths.home, 'credentials'),
      path.join(paths.positionsDir, 'notes.txt'),
    ]) {
      fs.writeFileSync(file, `${KEY}-left`);
    }
    await database.db.execute(
      `INSERT INTO api_tokens (id, name, hash, scopes, created_at)
       VALUES ('t1', 'phone', '${KEY}-hash', '[]', '2026-12-30')`
    );
    await database.db.execute(
      `INSERT INTO auth_sessions (id, hash, token_id, created_at, last_used_at, expires_at)
       VALUES ('s1', '${KEY}-session', 't1', 'x', 'x', 'x')`
    );
    await database.db.execute(
      `INSERT INTO phones (id, session_id, endpoint, p256dh, auth, created_at)
       VALUES ('p1', 's1', 'https://push.example/${KEY}', 'k', '${KEY}-auth', 'x')`
    );

    await database.connections.add({
      id: 'maps',
      url: `https://maps.example/mcp?key=${KEY}-address`,
      local: false,
      checkedAt: 'x',
      createdAt: 'x',
    });

    const backup = await backups.make();

    const text = gunzipSync(fs.readFileSync(path.join(folder!, backup.name)));
    expect(text.includes(KEY)).toBe(false);
    // It does have what is around them
    expect(text.includes('http://localhost:1/v1')).toBe(true);
    expect(text.includes('https://maps.example/mcp')).toBe(true);
    expect(backup.keys).toEqual([
      'backend openai',
      'Google sign-in of gmail',
      'execution.env.TOKEN',
      'backends.mine.url',
      'backends.mine.api_key',
      'connection maps, the part of its address after ?',
    ]);
  });

  it('has the files of the office, by name', async () => {
    const { paths } = config;
    fs.mkdirSync(path.join(paths.home, 'benchmarks', 'run'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(paths.home, 'benchmarks', 'run.json'), '{}');
    fs.mkdirSync(paths.playbooksDir, { recursive: true });
    fs.writeFileSync(path.join(paths.playbooksDir, 'tea.md'), '# Tea');
    fs.symlinkSync('/etc/hostname', path.join(paths.playbooksDir, 'link.md'));
    const { name } = await backups.make();
    const copy = await opened(name);
    const files = (await copy.execute('SELECT name FROM backup_files')).rows
      .map(row => row['name'])
      .filter(file => !String(file).startsWith('positions/'));
    copy.close();
    expect(files).toEqual(
      expect.arrayContaining([
        'config/config.yaml',
        'config/backends.yaml',
        'config/names.txt',
        'playbooks/tea.md',
        'benchmarks/run.json',
      ])
    );
    expect(files).not.toContain('playbooks/link.md');
  });

  it('says that a damaged backup is damaged', async () => {
    const { name } = await backups.make();
    const file = path.join(folder!, name);
    const whole = fs.readFileSync(file);
    fs.writeFileSync(file, whole.subarray(0, whole.length / 2));
    await expect(backups.check(name)).rejects.toThrow('is damaged');
    const bytes = gunzipSync(whole);
    bytes.fill(7, 4096, 12_288);
    fs.writeFileSync(file, gzipSync(bytes));
    await expect(backups.check(name)).rejects.toThrow('is damaged');
  });

  it('takes the name of a backup, never a path', async () => {
    fs.writeFileSync(path.join(work, 'other.gz'), 'x');
    for (const name of ['../other.gz', 'other.gz', '']) {
      await expect(backups.check(name)).rejects.toThrow('not found');
    }
  });

  it('leaves nothing behind when it fails, and can be tried again', async () => {
    fs.writeFileSync(config.paths.backendsFile, 'backends: [broken');
    await expect(backups.make()).rejects.toThrow('not valid YAML');
    expect(fs.readdirSync(folder!)).toEqual([]);
    fs.rmSync(config.paths.backendsFile);
    await backups.make();
    await expect(backups.make()).rejects.toThrow('just now');
  });

  it('does not make a folder that is gone, as its disk may be', async () => {
    fs.rmdirSync(folder!);
    await expect(backups.make()).rejects.toThrow('Is its disk connected?');
    expect(fs.existsSync(folder!)).toBe(false);
    folder = undefined;
    expect(await backups.list()).toEqual({ folder: undefined, items: [] });
    await expect(backups.make()).rejects.toThrow('No folder is set');
  });

  it('removes what is not to be kept, but nothing it did not make', async () => {
    const others = [
      'ai-office-00000000-2020-01-01T000000Z.db.gz',
      'ai-office-3f9a00aa-2020-01-01T000000Z.db.gz.partial',
      'holiday.jpg',
    ];
    for (const name of others) fs.writeFileSync(path.join(folder!, name), 'x');
    config.global.backups = { ...config.global.backups, keep: 'last', last: 2 };
    const made: string[] = [];
    for (let day = 1; day <= 3; day++) {
      now = new Date(Date.UTC(2026, 11, day, 12));
      const { name, removed } = await backups.make();
      expect(removed).toEqual(day === 3 ? [made[0]] : []);
      made.push(name);
    }
    expect(fs.readdirSync(folder!).sort()).toEqual(
      [...others, ...made.slice(1)].sort()
    );
  });

  it("makes none in or around a project's folder", async () => {
    for (const project of [folder!, work, path.join(folder!, 'shop')]) {
      projects = [project];
      await expect(backups.make()).rejects.toThrow('the folder of a project');
    }
    expect(fs.readdirSync(folder!)).toEqual([]);
  });
});
