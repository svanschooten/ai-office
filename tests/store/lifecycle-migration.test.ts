import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Database } from '../../src/store/database';
import { MIGRATIONS } from '../../src/store/migrations';

describe('migration 003 (lifecycle)', () => {
  it('renames the old project, team and worker states', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-'));
    try {
      const file = path.join(dir, 'office.db');
      const old = await Database.open(file, MIGRATIONS.slice(0, 2));
      const project = (id: string, status: string) =>
        old.execute({
          sql: `INSERT INTO projects (id, status, root_directory, created_at, updated_at)
                VALUES (?, ?, '/w', 'now', 'now')`,
          args: [id, status],
        });
      await project('a', 'approved');
      await project('d', 'deleted');
      await project('e', 'executing');
      const team = (id: string, status: string, projectId: string) =>
        old.execute({
          sql: `INSERT INTO teams (id, project_id, status, analysis, created_at, updated_at)
                VALUES (?, ?, ?, '{}', 'now', 'now')`,
          args: [id, projectId, status],
        });
      await team('t1', 'awaiting_approval', 'a');
      await team('t2', 'forming', 'd');
      await team('t3', 'planning', 'e');
      await old.execute(
        `INSERT INTO workers (id, name, position, status, config, created_at, updated_at)
         VALUES ('w1', 'Ada', 'coder', 'active', '{}', 'now', 'now'),
                ('w2', 'Bob', 'coder', 'paused', '{}', 'now', 'now')`
      );
      await old.close();

      const db = await Database.open(file);
      const statuses = async (table: string) =>
        (
          await db.execute(`SELECT id, status FROM ${table} ORDER BY id`)
        ).rows.map(r => `${r['id']}:${r['status']}`);
      expect(await statuses('projects')).toEqual([
        'a:staffing',
        'd:cancelled',
        'e:executing',
      ]);
      expect(await statuses('teams')).toEqual([
        't1:proposed',
        't2:approved',
        't3:active',
      ]);
      expect(await statuses('workers')).toEqual(['w1:idle', 'w2:paused']);
      await db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
