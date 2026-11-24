import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { MessageBus, DefaultMessageBus } from '../../../src/core/message-bus';
import { MessagePriority } from '../../../src/core/types';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { workerDeps } from '../../helpers/office';

/** An execution service with a stubbed docker runner. */
function withRunner(): ExecutionService {
  const service = new ExecutionService({ runner: 'auto' } as any);
  vi.spyOn(service, 'runner').mockResolvedValue({
    kind: 'docker',
    run: vi.fn(),
  });
  return service;
}

describe('WorkerInstance', () => {
  let worker: WorkerInstance;
  let messageBus: MessageBus;
  let mockDb: any;

  const mockConfig = {
    id: 'worker-1',
    name: 'Worker 1',
    status: 'idle' as const,
    root_directory: '.',
    backend: 'ollama',
    model: 'llama3',
  };

  const mockPosition = {
    id: 'coder',
    title: 'Coder',
    description: 'Writes code',
    system_prompt: 'You are a coder.',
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
      transition: vi.fn().mockResolvedValue('idle'),
      status: vi.fn().mockResolvedValue('idle'),
      getState: vi.fn().mockResolvedValue(null),
      close: vi.fn().mockResolvedValue(undefined),
      addToInbox: vi.fn().mockResolvedValue(undefined),
      updateInboxMessageStatus: vi.fn().mockResolvedValue(undefined),
    };
    worker = new WorkerInstance(
      mockConfig as any,
      mockPosition as any,
      mockDb,
      workerDeps(messageBus)
    );
  });

  it('should initialize correctly', async () => {
    await worker.initialize();
    expect(await worker.getStatus()).toBe('idle');
  });

  describe('tool allowlist', () => {
    const initializeWith = async (tools: any, execution?: ExecutionService) => {
      const w = new WorkerInstance(
        mockConfig as any,
        { ...mockPosition, tools } as any,
        mockDb,
        workerDeps(messageBus, { execution: execution })
      );
      const spy = vi
        .spyOn(w as any, 'setupMastraAgent')
        .mockImplementation(() => {});
      await w.initialize();
      return Object.keys(spy.mock.calls[0]![0].tools).sort();
    };

    it('only builds the tools the position allows', async () => {
      const writerTools = await initializeWith({
        allowed: ['read_file', 'write_file'],
      });
      expect(writerTools).toEqual([
        'notify_worker',
        'read_file',
        'respond',
        'write_file',
      ]);
      expect(writerTools).not.toContain('execute_command');
      expect(writerTools).not.toContain('execute_code');
    });

    it('grants execution tools only when listed', async () => {
      const tools = await initializeWith(
        { allowed: ['execute_code', 'execute_command'] },
        withRunner()
      );
      expect(tools).toContain('execute_code');
      expect(tools).toContain('execute_command');
    });

    it('grants only the communication tools without an allowlist', async () => {
      expect(await initializeWith(undefined)).toEqual([
        'notify_worker',
        'respond',
      ]);
    });

    it('fails the spawn for an unknown tool', async () => {
      await expect(initializeWith({ allowed: ['nonsense'] })).rejects.toThrow(
        'Unknown tool'
      );
    });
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
    expect(mockDb.transition).toHaveBeenCalledWith('terminate');
  });

  it('should register for project address if provided', async () => {
    const configWithProject = {
      ...mockConfig,
      current_project: 'project-x',
    };
    const workerWithProject = new WorkerInstance(
      configWithProject as any,
      mockPosition as any,
      mockDb,
      workerDeps(messageBus)
    );

    await workerWithProject.initialize();

    // Prevent immediate processing
    // @ts-ignore
    vi.spyOn(workerWithProject, 'processQueue').mockImplementation(() =>
      Promise.resolve()
    );

    // Test project address
    await messageBus.publish({
      id: 'project-msg',
      from: 'ceo',
      to: 'project:project-x',
      intent: 'inform',
      subject: 'Project Update',
      markdown: 'Hello project',
      createdAt: new Date().toISOString(),
    });

    const queue = workerWithProject.getMessageQueue();
    expect(queue).toHaveLength(1);
    expect(queue.some(m => m.id === 'project-msg')).toBe(true);
  });

  it('should unregister from all addresses on terminate', async () => {
    const configWithProject = {
      ...mockConfig,
      current_project: 'project-x',
    };
    const workerWithProject = new WorkerInstance(
      configWithProject as any,
      mockPosition as any,
      mockDb,
      workerDeps(messageBus)
    );

    await workerWithProject.initialize();

    // @ts-ignore
    const spy = vi.spyOn(workerWithProject, 'handleIncomingMessage');

    await workerWithProject.terminate();

    await messageBus.publish({
      id: 'msg-after-terminate',
      from: 'ceo',
      to: 'worker:worker-1',
      intent: 'inform',
      subject: 'test',
      markdown: 'test',
      createdAt: new Date().toISOString(),
    });

    await messageBus.publish({
      id: 'project-msg-after',
      from: 'ceo',
      to: 'project:project-x',
      intent: 'inform',
      subject: 'test',
      markdown: 'test',
      createdAt: new Date().toISOString(),
    });

    expect(spy).not.toHaveBeenCalled();
  });

  it('should handle Direct Message immediately bypassing the queue', async () => {
    await worker.initialize();

    // Mock handlePeerMessage to verify it's called
    // @ts-ignore
    const peerSpy = vi
      .spyOn(worker, 'handlePeerMessage')
      .mockResolvedValue(undefined);

    // Spy on enqueueMessage to ensure it's NOT called for Direct Messages
    const enqueueSpy = vi.spyOn(worker, 'enqueueMessage');

    await messageBus.publish({
      id: 'dm-1',
      from: 'worker-2' as any,
      to: 'worker:worker-1' as any,
      intent: 'request',
      subject: 'Direct Message',
      markdown: 'What are you doing?',
      createdAt: new Date().toISOString(),
    });

    expect(peerSpy).toHaveBeenCalled();
    expect(enqueueSpy).not.toHaveBeenCalled();
  });

  it('should not enqueue or respond to unsolicited responses', async () => {
    mockDb.addConversationMessage = vi.fn().mockResolvedValue(undefined);
    await worker.initialize();

    // @ts-ignore
    const peerSpy = vi.spyOn(worker, 'handlePeerMessage');
    const enqueueSpy = vi.spyOn(worker, 'enqueueMessage');

    await messageBus.publish({
      id: 'resp-1',
      from: 'worker-2' as any,
      to: 'worker:worker-1' as any,
      intent: 'response',
      subject: 'Re: test',
      markdown: 'Some answer',
      replyTo: 'unknown-id',
      createdAt: new Date().toISOString(),
    });

    expect(peerSpy).not.toHaveBeenCalled();
    expect(enqueueSpy).not.toHaveBeenCalled();
    expect(mockDb.addConversationMessage).toHaveBeenCalledWith(
      'user',
      expect.stringContaining('Response from worker-2')
    );
  });

  describe('execution tools', () => {
    const allowed = {
      allowed: ['read_file', 'execute_code', 'execute_command'],
    };
    const toolsFor = async (execution?: ExecutionService) => {
      const instance = new WorkerInstance(
        mockConfig as any,
        { ...mockPosition, tools: allowed } as any,
        mockDb,
        workerDeps(messageBus, { execution: execution })
      );
      const setup = vi
        .spyOn(instance as any, 'setupMastraAgent')
        .mockImplementation(() => {});
      await instance.initialize();
      return Object.keys((setup.mock.calls[0]![0] as any).tools);
    };

    it('are disabled without a sandbox runner', async () => {
      expect(await toolsFor()).not.toContain('execute_code');
      const disabled = new ExecutionService({
        runner: 'disabled',
      } as any);
      const tools = await toolsFor(disabled);
      expect(tools).not.toContain('execute_code');
      expect(tools).not.toContain('execute_command');
      expect(tools).toContain('read_file');
    });

    it('are available with a sandbox runner', async () => {
      const tools = await toolsFor(withRunner());
      expect(tools).toContain('execute_code');
      expect(tools).toContain('execute_command');
    });

    it('do not detect a runner for positions without execution tools', async () => {
      const service = withRunner();
      const instance = new WorkerInstance(
        mockConfig as any,
        { ...mockPosition, tools: { allowed: ['read_file'] } } as any,
        mockDb,
        workerDeps(messageBus, { execution: service })
      );
      vi.spyOn(instance as any, 'setupMastraAgent').mockImplementation(
        () => {}
      );
      await instance.initialize();
      expect(service.runner).not.toHaveBeenCalled();
    });
  });
});
