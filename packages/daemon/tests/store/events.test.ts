import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import { GENESIS_HASH } from '@svanschooten/ai-office-core/events';

describe('EventRepository', () => {
  let store: OfficeDatabase;

  beforeEach(async () => {
    store = new OfficeDatabase(':memory:');
    await store.initializeSchema();
    await store.events.append({
      type: 'project.created',
      actor: 'user',
      projectId: 'p1',
      data: { name: 'Site', rootDirectory: '/x' },
    });
    await store.events.append({
      type: 'team.proposed',
      actor: 'ceo',
      projectId: 'p1',
      data: { teamId: 't1', positions: ['coder'] },
    });
    await store.events.append({
      type: 'worker.hired',
      actor: 'ceo',
      workerId: 'w1',
      projectId: 'p2',
      data: { name: 'Ada', position: 'coder' },
    });
  });

  afterEach(async () => {
    await store.close();
  });

  it('chains events in sequence order', async () => {
    const events = await store.events.list();
    expect(events.map(e => e.seq)).toEqual([1, 2, 3]);
    expect(events[0]!.prevHash).toBe(GENESIS_HASH);
    expect(events[1]!.prevHash).toBe(events[0]!.hash);
    expect(events[2]!.prevHash).toBe(events[1]!.hash);
    expect(events[2]).toMatchObject({
      type: 'worker.hired',
      workerId: 'w1',
      data: { name: 'Ada', position: 'coder' },
    });
  });

  it('filters by sequence, type, project and worker', async () => {
    const seqs = async (q: Parameters<typeof store.events.list>[0]) =>
      (await store.events.list(q)).map(e => e.seq);
    expect(await seqs({ after: 1 })).toEqual([2, 3]);
    expect(await seqs({ types: ['team.proposed', 'worker.hired'] })).toEqual([
      2, 3,
    ]);
    expect(await seqs({ projectId: 'p1' })).toEqual([1, 2]);
    expect(await seqs({ workerId: 'w1' })).toEqual([3]);
    expect(await seqs({ limit: 1 })).toEqual([1]);
  });

  it('lists newest first, from before a sequence number', async () => {
    const seqs = async (q: Parameters<typeof store.events.list>[0]) =>
      (await store.events.list(q)).map(e => e.seq);
    expect(await seqs({ newestFirst: true })).toEqual([3, 2, 1]);
    expect(await seqs({ newestFirst: true, limit: 2 })).toEqual([3, 2]);
    expect(await seqs({ newestFirst: true, before: 3 })).toEqual([2, 1]);
    expect(await seqs({ before: 3, after: 1 })).toEqual([2]);
    // `latest` alone keeps the newest, in sequence order
    expect(await seqs({ latest: true, limit: 2 })).toEqual([2, 3]);
  });

  it('verifies an intact log', async () => {
    const result = await store.events.verify();
    const events = await store.events.list();
    expect(result).toEqual({ ok: true, count: 3, head: events[2]!.hash });
  });

  it('detects edited data', async () => {
    await store.db.execute(
      `UPDATE events SET data = '{"name":"Evil","rootDirectory":"/x"}' WHERE seq = 1`
    );
    expect(await store.events.verify()).toMatchObject({
      ok: false,
      seq: 1,
      reason: 'hash does not match content',
    });
  });

  it('detects a recomputed row that no longer links to the next', async () => {
    await store.db.execute(
      `UPDATE events SET hash = '${'f'.repeat(64)}' WHERE seq = 2`
    );
    expect(await store.events.verify()).toMatchObject({ ok: false, seq: 2 });
  });

  it('detects a removed event', async () => {
    await store.db.execute('DELETE FROM events WHERE seq = 2');
    expect(await store.events.verify()).toMatchObject({
      ok: false,
      seq: 2,
      reason: 'event 2 is missing',
    });
  });

  it('detects edited metadata columns', async () => {
    await store.db.execute(`UPDATE events SET actor = 'user' WHERE seq = 3`);
    expect(await store.events.verify()).toMatchObject({ ok: false, seq: 3 });
  });

  it('detects a row inserted before the start of the chain', async () => {
    for (const seq of [0, -5]) {
      await store.db.execute({
        sql: `INSERT INTO events (seq, ts, type, actor, data, prev_hash, hash)
              VALUES (?, 'x', 'project.deleted', 'forged', '{}', 'a', 'b')`,
        args: [seq],
      });
    }
    expect(await store.events.verify()).toMatchObject({
      ok: false,
      seq: -5,
      reason: 'event before the start of the chain',
    });
  });

  it('hashes data as stored, so non-plain values still verify', async () => {
    const event = await store.events.append({
      type: 'project.updated',
      actor: 'user',
      projectId: 'p1',
      data: { fields: [new Date(0) as unknown as string] },
    });
    expect(event.data).toEqual({ fields: ['1970-01-01T00:00:00.000Z'] });
    expect(await store.events.verify()).toMatchObject({ ok: true, count: 4 });
  });

  it('verifies across batches', async () => {
    const result = await store.events.verify(2);
    expect(result).toMatchObject({ ok: true, count: 3 });
  });
});

describe('OfficeDatabase.openExisting', () => {
  it('reads without migrating, and reports no events table', async () => {
    const fs = await import('fs');
    const os = await import('os');
    const path = await import('path');
    const { Database } = await import('../../src/store/database');
    const { MIGRATIONS } = await import('../../src/store/migrations');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-events-'));
    try {
      const file = path.join(dir, 'office.db');
      const v1 = await Database.open(file, MIGRATIONS.slice(0, 1));
      await v1.close();

      const store = OfficeDatabase.openExisting(file);
      expect(await store.events.exists()).toBe(false);
      expect(await store.db.version()).toBe(1);
      await store.close();

      expect(() =>
        OfficeDatabase.openExisting(path.join(dir, 'no.db'))
      ).toThrow('No office database');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
