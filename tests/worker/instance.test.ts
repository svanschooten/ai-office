import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkerInstance } from '../../src/worker/instance';
import { EventBus } from '../../src/shared/event-bus';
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
  let eventBus: EventBus;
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
    eventBus = new EventBus();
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
    };
    worker = new WorkerInstance(
      mockConfig as any,
      mockPosition as any,
      mockDb,
      eventBus
    );
  });

  it('should initialize correctly', async () => {
    await worker.initialize();
    expect(worker.getStatus()).toBe('idle');
  });

  it('should enqueue message when project event received', async () => {
    await worker.initialize();

    // Prevent immediate processing so we can inspect the queue
    // @ts-ignore
    vi.spyOn(worker, 'processQueue').mockImplementation(() =>
      Promise.resolve()
    );

    // Simulate event
    await eventBus.publish({
      type: `worker:worker-1:project`,
      sender: 'ceo',
      payload: {
        projectId: 'project-1',
        task: 'Build something',
      },
    });

    const queue = worker.getMessageQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.projectId).toBe('project-1');
  });

  it('should handle priority in worker queue', async () => {
    await worker.initialize();

    // Prevent immediate processing so we can inspect the queue
    // @ts-ignore
    vi.spyOn(worker, 'processQueue').mockImplementation(() =>
      Promise.resolve()
    );

    await eventBus.publish({
      type: `worker:worker-1:project`,
      sender: 'ceo',
      payload: {
        projectId: 'project-low',
        priority: MessagePriority.LOW,
      },
    });
    await eventBus.publish({
      type: `worker:worker-1:project`,
      sender: 'ceo',
      payload: {
        projectId: 'project-high',
        priority: MessagePriority.HIGH,
      },
    });

    const queue = worker.getMessageQueue();
    expect(queue).toHaveLength(2);
    expect(queue[0].payload.projectId).toBe('project-high');
    expect(queue[1].payload.projectId).toBe('project-low');
  });

  it('should terminate correctly', async () => {
    await worker.initialize();
    await worker.terminate();
    expect(worker.getStatus()).toBe('terminated');
  });
});
