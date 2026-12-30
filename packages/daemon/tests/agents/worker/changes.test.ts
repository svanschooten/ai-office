import { describe, expect, it } from 'vitest';
import {
  WorkerChanges,
  type ChangesHost,
  type WorkerSetup,
} from '../../../src/agents/worker/changes';

/** Changes of a worker whose agent can fail to be built. */
function setUp() {
  const world = { memory: 'British', fails: false, unread: false, agent: '' };
  const now = {
    config: { id: 'w', name: 'Ann', current_project: 'p' },
    memory: '',
  } as unknown as WorkerSetup;
  const changes = new WorkerChanges(now, {
    buildAgent: async () => {
      if (world.fails) throw new Error('no prompt');
      world.agent = now.memory;
    },
    messageTemplates: () => ({ revision: 1 }),
    memory: async () => world.memory,
    outside: async () => {
      if (world.unread) throw new Error('no connections');
      return '';
    },
  } as unknown as ChangesHost);
  return { world, changes };
}

describe('what the office remembers, for a hired worker', () => {
  it('refuses each turn until its agent is without a removed fact', async () => {
    const { world, changes } = setUp();
    await changes.build([]);
    expect(world.agent).toBe('British');

    Object.assign(world, { memory: '', fails: true });
    await expect(changes.applyAll()).rejects.toThrow('no prompt');
    await expect(changes.applyAll()).rejects.toThrow('no prompt');

    world.fails = false;
    await changes.applyAll();
    expect(world.agent).toBe('');
  });

  it('sees a removed fact again when its connections could not be read', async () => {
    const { world, changes } = setUp();
    await changes.build([]);
    Object.assign(world, { memory: '', unread: true });
    await expect(changes.build([])).rejects.toThrow('no connections');

    world.unread = false;
    await changes.applyAll();
    expect(world.agent).toBe('');
  });
});
