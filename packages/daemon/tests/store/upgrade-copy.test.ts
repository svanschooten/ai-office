import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../../src/store/database';
import type { Migration } from '../../src/store/migrations';

const step = (version: number, ...statements: string[]): Migration => ({
  version,
  name: `step ${version}`,
  statements,
});
const ONE = step(1, 'CREATE TABLE notes (text TEXT)');
const TWO = step(2, 'ALTER TABLE notes ADD COLUMN two TEXT');
const THREE = step(3, 'ALTER TABLE notes ADD COLUMN three TEXT');
const BROKEN = step(3, 'ALTER TABLE nothing ADD COLUMN three TEXT');

let folder: string;
let file: string;

beforeEach(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-upgrade-'));
  file = path.join(folder, 'office.db');
  const db = await Database.open(file, [ONE]);
  await db.execute("INSERT INTO notes VALUES ('before')");
  await db.close();
});
afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});

const upgrade = async (...migrations: Migration[]) => {
  const db = new Database(file);
  try {
    await db.migrate(migrations);
  } finally {
    await db.close();
  }
};
const copies = () =>
  fs.readdirSync(folder).filter(name => name.includes('upgrad'));

describe('the copy before an upgrade', () => {
  it('is one the older version can use, and the next upgrade replaces it', async () => {
    await upgrade(ONE, TWO);
    expect(copies()).toEqual(['office.db.before-upgrade-from-1']);
    const old = await Database.open(`${file}.before-upgrade-from-1`, [ONE]);
    expect((await old.execute('SELECT * FROM notes')).rows).toMatchObject([
      { text: 'before' },
    ]);
    await old.close();
    fs.rmSync(`${file}.before-upgrade-from-1-wal`, { force: true });
    fs.rmSync(`${file}.before-upgrade-from-1-shm`, { force: true });

    await upgrade(ONE, TWO, THREE);
    expect(copies()).toEqual(['office.db.before-upgrade-from-2']);
  });

  it('has what was only in the log, as after a crash', async () => {
    // Left open, so that its log stays beside the file
    const crashed = new Database(file);
    await crashed.execute("INSERT INTO notes VALUES ('last')");
    expect(fs.statSync(`${file}-wal`).size).toBeGreaterThan(0);
    await upgrade(ONE, TWO);
    await crashed.close();
    const copy = fs.readFileSync(`${file}.before-upgrade-from-1`);
    expect(copy.includes('last')).toBe(true);
  });

  it('is not made without an upgrade', async () => {
    await upgrade(ONE);
    expect(copies()).toEqual([]);
  });

  it('is kept while an upgrade that failed halfway is tried again', async () => {
    await expect(upgrade(ONE, TWO, BROKEN)).rejects.toThrow();
    const good = fs.readFileSync(`${file}.before-upgrade-from-1`);
    await upgrade(ONE, TWO, THREE);
    expect(copies()).toEqual(['office.db.before-upgrade-from-1']);
    expect(fs.readFileSync(`${file}.before-upgrade-from-1`)).toEqual(good);
    // That one is done, so the next makes its own
    await upgrade(ONE, TWO, THREE, step(4, 'CREATE TABLE four (x)'));
    expect(copies()).toEqual(['office.db.before-upgrade-from-3']);
  });

  it('is made anew after the user put the old one back', async () => {
    await expect(upgrade(ONE, TWO, BROKEN)).rejects.toThrow();
    // As in a folder of its own, since this process still has the old one open
    const home = path.join(folder, 'home');
    fs.mkdirSync(home);
    const copied = `${file}.before-upgrade-from-1`;
    fs.copyFileSync(copied, path.join(home, path.basename(copied)));
    fs.copyFileSync(copied, path.join(home, 'office.db'));
    fs.copyFileSync(
      `${file}.upgrading`,
      path.join(home, 'office.db.upgrading')
    );
    file = path.join(home, 'office.db');
    const db = await Database.open(file, [ONE]);
    await db.execute("INSERT INTO notes VALUES ('worked on')");
    await db.close();
    await upgrade(ONE, TWO, THREE);
    const copy = fs.readFileSync(`${file}.before-upgrade-from-1`);
    expect(copy.includes('worked on')).toBe(true);
  });

  it('stops the upgrade when it fails, with nothing changed', async () => {
    // Something the copy can't replace
    const inTheWay = `${file}.before-upgrade-from-1.partial`;
    fs.mkdirSync(inTheWay);
    await expect(upgrade(ONE, TWO)).rejects.toThrow(
      /needs \d+ MB free in .*Nothing was changed, and the version you had still works/
    );
    fs.rmdirSync(inTheWay);
    expect(copies()).toEqual([]);
    const db = await Database.open(file, [ONE]);
    expect(await db.version()).toBe(1);
    await db.close();
  });
});
