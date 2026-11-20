import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import { GENESIS_HASH } from '../../src/core/events';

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

  it('verifies across batches', async () => {
    const result = await store.events.verify(2);
    expect(result).toMatchObject({ ok: true, count: 3 });
  });
});
