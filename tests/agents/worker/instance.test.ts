import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { MessageBus, DefaultMessageBus } from '../../../src/core/message-bus';
import type { Message } from '../../../src/core/message';
import { MessagePriority } from '../../../src/core/types';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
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

/** A promise with its resolve function. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
}

function message(fields: Partial<Message> & { id: string }): Message {
  return {
    from: 'ceo',
    to: 'worker:worker-1',
    intent: 'delegate',
    subject: 'task',
    markdown: fields.id,
    createdAt: new Date().toISOString(),
    ...fields,
  };
}

describe('WorkerInstance', () => {
  let worker: WorkerInstance;
  let messageBus: MessageBus;
  let office: OfficeDatabase;
  let mockDb: WorkerStore;

  const mockConfig = {
    id: 'worker-1',
    name: 'Worker 1',
    position: 'coder',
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

  const create = (config: object = mockConfig, extra = {}) =>
    new WorkerInstance(
      config as any,
      mockPosition as any,
      mockDb,
      workerDeps(messageBus, extra)
    );

  /** Replace the model call; returns the prompts it was given. */
  const stubModel = (
    w: WorkerInstance,
    impl: (prompt: string) => Promise<{ text: string }> = async () => ({
      text: 'done',
    })
  ) => {
    const prompts: string[] = [];
    vi.spyOn(w as any, 'generate').mockImplementation((async (
      messages: unknown[]
    ) => {
      const prompt = String(messages[messages.length - 1]);
      prompts.push(prompt);
      return impl(prompt);
    }) as any);
    return prompts;
  };

  const statusOf = async (id: string) =>
    (await office.messages.get(id))?.status;

  beforeEach(async () => {
    messageBus = new DefaultMessageBus();
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    mockDb = new WorkerStore(office, 'worker-1');
    worker = create();
  });

  afterEach(async () => {
    await worker.terminate().catch(() => undefined);
    await office.close();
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
        workerDeps(messageBus, { execution })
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
        'mark_handled',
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
        'mark_handled',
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

  it('queues a message from the bus for a turn', async () => {
    await worker.initialize();
    (worker as any).stopTurns();

    await messageBus.publish(
      message({ id: 'msg-1', metadata: { projectId: 'project-1' } })
    );

    const queue = await vi.waitFor(async () => {
      const queued = await worker.getMessageQueue();
      expect(queued).toHaveLength(1);
      return queued;
    });
    expect(queue[0]!.payload.metadata.projectId).toBe('project-1');
  });

  it('orders its queue by priority', async () => {
    await worker.initialize();
    (worker as any).stopTurns();

    await messageBus.publish(
      message({ id: 'msg-low', priority: MessagePriority.LOW })
    );
    await messageBus.publish(
      message({ id: 'msg-high', priority: MessagePriority.HIGH })
    );

    await vi.waitFor(async () => {
      const queue = await worker.getMessageQueue();
      expect(queue.map(m => m.id)).toEqual(['msg-high', 'msg-low']);
    });
  });

  it('should terminate correctly', async () => {
    await worker.initialize();
    await worker.terminate();
    expect(await worker.getStatus()).toBe('terminated');
  });

  it('should register for project address if provided', async () => {
    const workerWithProject = create({
      ...mockConfig,
      current_project: 'project-x',
    });
    await workerWithProject.initialize();
    (workerWithProject as any).stopTurns();

    await messageBus.publish(
      message({
        id: 'project-msg',
        to: 'project:project-x',
        intent: 'inform',
      })
    );

    await vi.waitFor(async () => {
      const queue = await workerWithProject.getMessageQueue();
      expect(queue.map(m => m.id)).toEqual(['project-msg']);
    });
  });

  it('should unregister from all addresses on terminate', async () => {
    const workerWithProject = create({
      ...mockConfig,
      current_project: 'project-x',
    });
    await workerWithProject.initialize();
    const spy = vi.spyOn(workerWithProject, 'handleIncomingMessage');

    await workerWithProject.terminate();

    await messageBus.publish(message({ id: 'msg-after', intent: 'inform' }));
    await messageBus.publish(
      message({ id: 'project-after', to: 'project:project-x' })
    );

    expect(spy).not.toHaveBeenCalled();
  });

  it('answers a request in a turn, and acknowledges it', async () => {
    const replies: Message[] = [];
    messageBus.register('worker:worker-2', async m => {
      replies.push(m);
    });
    await worker.initialize();
    const prompts = stubModel(worker, async () => ({ text: 'Busy coding' }));

    await messageBus.publish(
      message({
        id: 'dm-1',
        from: 'worker:worker-2',
        intent: 'request',
        subject: 'Direct Message',
        markdown: 'What are you doing?',
      })
    );
    await worker.waitForQueue();

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('What are you doing?');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      intent: 'response',
      replyTo: 'dm-1',
      markdown: 'Busy coding',
    });
    expect(await statusOf('dm-1')).toBe('completed');
    const history = await mockDb.getConversationHistory();
    expect(history.map(h => h.role)).toEqual(['user', 'assistant']);
  });

  it('hands a reply to the ask_worker call waiting for it', async () => {
    await worker.initialize();
    const prompts = stubModel(worker);
    const answer = deferred<string>();
    (worker as any).pendingRequests.set('req-1', answer.resolve);

    await messageBus.publish(
      message({
        id: 'resp-1',
        from: 'worker:worker-2',
        intent: 'response',
        replyTo: 'req-1',
        markdown: 'Here you go',
      })
    );
    await worker.waitForQueue();

    expect(await answer.promise).toBe('Here you go');
    expect(await statusOf('resp-1')).toBe('completed');
    expect(prompts).toHaveLength(0);
  });

  it('reads an unsolicited reply as mail in a turn', async () => {
    await worker.initialize();
    const prompts = stubModel(worker);

    await messageBus.publish(
      message({
        id: 'resp-2',
        from: 'worker:worker-2',
        intent: 'response',
        subject: 'Re: test',
        markdown: 'Some answer',
        replyTo: 'unknown-id',
      })
    );
    await worker.waitForQueue();

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('## Inbox: 1 new message');
    expect(prompts[0]).toContain('Some answer');
    expect(await statusOf('resp-2')).toBe('completed');
  });

  it('reads a burst of mail in one turn', async () => {
    await worker.initialize();
    (worker as any).stopTurns();
    for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) {
      await messageBus.publish(message({ id, intent: 'inform' }));
    }
    const prompts = stubModel(worker);
    await (worker as any).startTurns();
    await worker.waitForQueue();

    expect(prompts).toHaveLength(1);
    for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) {
      expect(await statusOf(id)).toBe('completed');
    }
  });

  it('queues mail it did not mark handled again', async () => {
    await worker.initialize();
    (worker as any).stopTurns();
    await messageBus.publish(message({ id: 'keep', intent: 'inform' }));
    await messageBus.publish(message({ id: 'skip', intent: 'inform' }));
    stubModel(worker, async () => {
      await (worker as any).createMarkHandledTool().execute({
        messageIds: ['keep'],
      });
      return { text: 'ok' };
    });
    await (worker as any).startTurns();
    await worker.waitForQueue();

    expect(await statusOf('keep')).toBe('completed');
    const skipped = await office.messages.get('skip');
    expect(skipped).toMatchObject({
      status: 'pending',
      attempts: 0,
      deferrals: 1,
    });
    expect(new Date(skipped!.availableAt).getTime()).toBeGreaterThan(
      Date.now()
    );
  });

  it('runs a message that arrives mid-turn once, after the current one (C3)', async () => {
    await worker.initialize();
    const first = deferred<{ text: string }>();
    const started = deferred<void>();
    const order: string[] = [];
    stubModel(worker, async prompt => {
      const id = prompt.includes('msg-low') ? 'low' : 'high';
      order.push(id);
      if (id === 'low') {
        started.resolve();
        return first.promise;
      }
      return { text: 'high done' };
    });

    await messageBus.publish(
      message({ id: 'msg-low', priority: MessagePriority.LOW })
    );
    await started.promise;
    await messageBus.publish(
      message({ id: 'msg-high', priority: MessagePriority.HIGH })
    );
    first.resolve({ text: 'low done' });
    await worker.waitForQueue();

    expect(order).toEqual(['low', 'high']);
    expect(await statusOf('msg-low')).toBe('completed');
    expect(await statusOf('msg-high')).toBe('completed');
  });

  it('gives up on a message that keeps failing, and tells the user', async () => {
    worker = create(mockConfig, {
      turns: { maxAttempts: 2, backoffBaseMs: 1, backoffMaxMs: 1 },
    });
    await worker.initialize();
    const prompts = stubModel(worker, async () => {
      throw new Error('model is broken');
    });

    await messageBus.publish(message({ id: 'doomed', subject: 'Build it' }));
    await vi.waitFor(
      async () => {
        expect(await statusOf('doomed')).toBe('dead');
      },
      { timeout: 5000 }
    );

    expect(prompts).toHaveLength(2);
    const dead = await office.messages.get('doomed');
    expect(dead).toMatchObject({ attempts: 2, lastError: 'model is broken' });
    const inbox = await office.getInbox();
    expect(inbox).toContainEqual(
      expect.objectContaining({
        to: 'user',
        subject: 'Undeliverable: Build it',
        from: 'worker:worker-1',
      })
    );
    await worker.terminate();
  });

  it('responds only to messages it received', async () => {
    await worker.initialize();
    await office.messages.insert({
      id: 'not-mine',
      from: 'ceo',
      to: 'worker:other',
      intent: 'request',
      subject: 'For someone else',
      markdown: 'secret',
      createdAt: new Date().toISOString(),
    });
    await expect(
      (worker as any)
        .createRespondTool()
        .execute({ messageId: 'not-mine', response: 'hi' })
    ).rejects.toThrow('not found');
  });

  it('refuses tool calls once terminated', async () => {
    const setup = vi
      .spyOn(worker as any, 'setupMastraAgent')
      .mockImplementation(() => {});
    await worker.initialize();
    const tools = (setup.mock.calls[0]![0] as any).tools;
    await worker.terminate();
    await expect(
      tools.notify_worker.execute({ workerId: 'ceo', message: 'late' }, {})
    ).rejects.toThrow('terminated');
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
        workerDeps(messageBus, { execution })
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
