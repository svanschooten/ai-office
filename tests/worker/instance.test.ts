import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkerInstance } from '../../src/worker/instance';
import { MessageBus, DefaultMessageBus } from '../../src/shared/message-bus';
import { MessagePriority } from '../../src/shared/types';
import * as loader from '../../src/data/config/loader';

vi.mock('../../src/data/config/loader', () => ({
  loadBackendsConfig: vi.fn().mockReturnValue({
    backends: {
      ollama: { type: 'ollama' },
    },
  }),
}));

describe('WorkerInstance', () => {
  let worker: WorkerInstance;
  let messageBus: MessageBus;
  let mockDb: any;

  const mockConfig = {
    id: 'worker-1',
    name: 'Worker 1',
    status: 'idle' as const,
  };

  const mockPosition = {
    id: 'coder',
    title: 'Coder',
    description: 'Writes code',
  };

  beforeEach(() => {
    messageBus = new DefaultMessageBus();
    mockDb = {
      initializeSchema: vi.fn().mockResolvedValue(undefined),
      enqueueMessage: vi.fn().mockResolvedValue(undefined),
      dequeueMessage: vi.fn().mockResolvedValue(undefined),
      getMessages: vi.fn().mockResolvedValue([]),
      updateWorkerStatus: vi.fn().mockResolvedValue(undefined),
      getWorker: vi.fn().mockResolvedValue(mockConfig),
      updateState: vi.fn().mockResolvedValue(undefined),
      getState: vi.fn().mockResolvedValue(null),
      close: vi.fn().mockResolvedValue(undefined),
      addToInbox: vi.fn().mockResolvedValue(undefined),
      updateInboxMessageStatus: vi.fn().mockResolvedValue(undefined),
    };
    worker = new WorkerInstance(
      mockConfig as any,
      mockPosition as any,
      mockDb,
      messageBus
    );
  });

  it('should initialize correctly', async () => {
    await worker.initialize();
    expect(worker.getStatus()).toBe('idle');
  });

  it('should enqueue message when message received via bus', async () => {
    await worker.initialize();

    // Prevent immediate processing so we can inspect the queue
    // @ts-ignore
    vi.spyOn(worker, 'processQueue').mockImplementation(() =>
      Promise.resolve()
    );

    // Simulate Message Bus message
    await messageBus.publish({
      id: 'msg-1',
      from: 'ceo',
      to: 'worker:worker-1',
      intent: 'delegate',
      subject: 'project',
      markdown: 'Build something',
      metadata: { projectId: 'project-1' },
      createdAt: new Date().toISOString(),
    });

    const queue = worker.getMessageQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.metadata.projectId).toBe('project-1');
  });

  it('should handle priority in worker queue', async () => {
    await worker.initialize();

    // Prevent immediate processing so we can inspect the queue
    // @ts-ignore
    vi.spyOn(worker, 'processQueue').mockImplementation(() =>
      Promise.resolve()
    );

    await messageBus.publish({
      id: 'msg-low',
      from: 'ceo',
      to: 'worker:worker-1',
      intent: 'delegate',
      subject: 'project',
      markdown: 'Low priority',
      metadata: { projectId: 'project-low' },
      priority: MessagePriority.LOW,
      createdAt: new Date().toISOString(),
    });
    await messageBus.publish({
      id: 'msg-high',
      from: 'ceo',
      to: 'worker:worker-1',
      intent: 'delegate',
      subject: 'project',
      markdown: 'High priority',
      metadata: { projectId: 'project-high' },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });

    const queue = worker.getMessageQueue();
    expect(queue).toHaveLength(2);
    expect(queue[0].payload.metadata.projectId).toBe('project-high');
    expect(queue[1].payload.metadata.projectId).toBe('project-low');
  });

  it('should terminate correctly', async () => {
    await worker.initialize();
    await worker.terminate();
    expect(worker.getStatus()).toBe('terminated');
  });
});
