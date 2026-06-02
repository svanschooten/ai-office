import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  MessageQueue,
  MessageQueuePersistence,
} from '../../src/shared/message-queue';
import { AgentMessage, MessagePriority } from '../../src/shared/types';

describe('MessageQueue', () => {
  let queue: MessageQueue;
  let mockPersistence: MessageQueuePersistence;

  beforeEach(() => {
    mockPersistence = {
      enqueueMessage: vi.fn().mockResolvedValue(undefined),
      dequeueMessage: vi.fn().mockResolvedValue(undefined),
      getMessages: vi.fn().mockResolvedValue([]),
    };
    queue = new MessageQueue(mockPersistence);
  });

  it('should enqueue and sort messages by priority', async () => {
    const msg1: AgentMessage = {
      id: '1',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.NORMAL,
      createdAt: new Date('2026-05-29T10:00:00Z').toISOString(),
    };
    const msg2: AgentMessage = {
      id: '2',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.HIGH,
      createdAt: new Date('2026-05-29T10:01:00Z').toISOString(),
    };

    await queue.enqueue(msg1);
    await queue.enqueue(msg2);

    const messages = queue.getAll();
    expect(messages[0].id).toBe('2'); // High priority first
    expect(messages[1].id).toBe('1');
  });

  it('should sort messages with same priority by creation time', async () => {
    const msg1: AgentMessage = {
      id: '1',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.NORMAL,
      createdAt: new Date('2026-05-29T10:00:00Z').toISOString(),
    };
    const msg2: AgentMessage = {
      id: '2',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.NORMAL,
      createdAt: new Date('2026-05-29T10:01:00Z').toISOString(),
    };

    await queue.enqueue(msg2);
    await queue.enqueue(msg1);

    const messages = queue.getAll();
    expect(messages[0].id).toBe('1'); // Earliest first
    expect(messages[1].id).toBe('2');
  });

  it('should peek and dequeue messages', async () => {
    const msg: AgentMessage = {
      id: '1',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.NORMAL,
      createdAt: new Date().toISOString(),
    };

    await queue.enqueue(msg);
    expect(queue.peek()).toEqual(msg);

    await queue.dequeue();
    expect(queue.isEmpty()).toBe(true);
    expect(mockPersistence.dequeueMessage).toHaveBeenCalledWith('1');
  });

  it('should initialize from persistence', async () => {
    const msg: AgentMessage = {
      id: 'persisted',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    };
    (mockPersistence.getMessages as any).mockResolvedValue([msg]);

    await queue.initialize();
    expect(queue.getAll()).toHaveLength(1);
    expect(queue.getAll()[0].id).toBe('persisted');
  });

  it('should work without persistence', async () => {
    const queueNoPersist = new MessageQueue();
    const msg: AgentMessage = {
      id: '1',
      type: 'TASK',
      sender: 'user',
      payload: {},
      priority: MessagePriority.NORMAL,
      createdAt: new Date().toISOString(),
    };

    await queueNoPersist.enqueue(msg);
    expect(queueNoPersist.getAll()).toHaveLength(1);
    await queueNoPersist.dequeue();
    expect(queueNoPersist.isEmpty()).toBe(true);
  });
});
