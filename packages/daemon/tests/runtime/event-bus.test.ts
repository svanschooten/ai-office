import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import { EventBus, emitSafely } from '../../src/runtime/event-bus';
import { Logger } from '@svanschooten/ai-office-core/logger';

describe('EventBus', () => {
  let store: OfficeDatabase;
  let bus: EventBus;

  beforeEach(async () => {
    store = new OfficeDatabase(':memory:');
    await store.initializeSchema();
    bus = new EventBus(store.events);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await store.close();
  });

  const event = {
    type: 'project.paused' as const,
    actor: 'user',
    projectId: 'p1',
    data: {},
  };

  it('commits the event before telling subscribers', async () => {
    const seen: number[] = [];
    bus.subscribe(async e => {
      // The event is already in the database when listeners run
      const stored = await store.events.list({ after: e.seq - 1 });
      seen.push(stored[0]!.seq);
    });
    const committed = await bus.emit(event);
    await vi.waitFor(() => expect(seen).toEqual([committed.seq]));
  });

  it('keeps going when a subscriber fails, and unsubscribes', async () => {
    const error = vi.spyOn(Logger, 'error').mockImplementation(() => {});
    const good = vi.fn();
    bus.subscribe(() => {
      throw new Error('boom');
    });
    const unsubscribe = bus.subscribe(good);
    await bus.emit(event);
    expect(good).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalled();

    unsubscribe();
    await bus.emit(event);
    expect(good).toHaveBeenCalledTimes(1);
  });

  it('notifies nobody and rejects when the commit fails', async () => {
    const failing = new EventBus({
      append: () => Promise.reject(new Error('disk full')),
    });
    const listener = vi.fn();
    failing.subscribe(listener);
    await expect(failing.emit(event)).rejects.toThrow('disk full');
    expect(listener).not.toHaveBeenCalled();
  });

  it('emitSafely logs instead of throwing', async () => {
    const error = vi.spyOn(Logger, 'error').mockImplementation(() => {});
    emitSafely({ emit: () => Promise.reject(new Error('nope')) }, event);
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
  });
});
