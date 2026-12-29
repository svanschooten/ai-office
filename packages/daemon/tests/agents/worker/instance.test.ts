import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import {
  MessageBus,
  DefaultMessageBus,
} from '@svanschooten/ai-office-core/message-bus';
import type { Message } from '@svanschooten/ai-office-core/message';
import { MessagePriority } from '@svanschooten/ai-office-core/types';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { WaitRepository } from '../../../src/store/repositories/waits';
import { eventually } from '../../../../../tests/helpers/eventually';
import { workerDeps } from '../../../../../tests/helpers/office';
import { createMessagingTools } from '../../../src/agents/worker/messaging-tools';
/** One of a worker's messaging tools, built as the worker builds it. */
const messagingTool = (
  worker: unknown,
  id: keyof ReturnType<typeof createMessagingTools>
): any => createMessagingTools((worker as any).messagingContext())[id]();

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
      const last = messages[messages.length - 1] as
        { content?: unknown } | string;
      const prompt = String(typeof last === 'string' ? last : last.content);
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
        'task_block',
        'task_list_mine',
        'task_start',
        'task_submit',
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

    it('grants only the communication and task tools without an allowlist', async () => {
      expect(await initializeWith(undefined)).toEqual([
        'mark_handled',
        'notify_worker',
        'respond',
        'task_block',
        'task_list_mine',
        'task_start',
        'task_submit',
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
    await (worker as any).stopTurns();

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
    await (worker as any).stopTurns();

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
    await (workerWithProject as any).stopTurns();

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
    // Kept in the task's own thread (it belongs to no project)
    const history = await office.conversations.list('worker-1', 'dm-1');
    expect(history.map(h => h.role)).toEqual(['user', 'assistant']);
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
    await (worker as any).stopTurns();
    for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) {
      await messageBus.publish(message({ id, intent: 'inform' }));
    }
    await vi.waitFor(async () =>
      expect(await worker.getMessageQueue()).toHaveLength(5)
    );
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
    await (worker as any).stopTurns();
    await messageBus.publish(message({ id: 'keep', intent: 'inform' }));
    await messageBus.publish(message({ id: 'skip', intent: 'inform' }));
    await vi.waitFor(async () =>
      expect(await worker.getMessageQueue()).toHaveLength(2)
    );
    stubModel(worker, async () => {
      await messagingTool(worker, 'mark_handled').execute({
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
      messagingTool(worker, 'respond').execute({
        messageId: 'not-mine',
        response: 'hi',
      })
    ).rejects.toThrow('not found');
  });

  it('does not answer a reply, so two workers cannot thank each other for ever', async () => {
    const sent: Message[] = [];
    messageBus.register('worker:worker-2', async m => {
      sent.push(m);
    });
    await worker.initialize();
    await office.messages.insert({
      id: 'thanks',
      from: 'worker:worker-2',
      to: 'worker:worker-1',
      intent: 'response',
      subject: 'Re: T1',
      markdown: 'Thanks!',
      replyTo: 'earlier',
      createdAt: new Date().toISOString(),
    });
    const answer = await messagingTool(worker, 'respond').execute({
      messageId: 'thanks',
      response: 'You too!',
    });
    expect(answer.message).toContain('Not sent');
    expect(sent).toEqual([]);
    expect(await statusOf('thanks')).toBe('completed');
  });

  it('answers a submission only by deciding on its task', async () => {
    const lead = create({ ...mockConfig, current_project: 'p1' });
    (lead as any).board = {
      list: async () => [{ id: 'T1', status: 'review' }],
    };
    await lead.initialize();
    await office.messages.insert({
      id: 'sub-1',
      from: 'worker:worker-2',
      to: 'worker:worker-1',
      intent: 'inform',
      subject: 'Task T1 submitted: Poem',
      markdown: 'Done.',
      metadata: { taskId: 'T1' },
      createdAt: new Date().toISOString(),
    });
    (lead as any).currentTurn = {
      mail: new Set(['sub-1']),
      submissions: new Map([['sub-1', { taskId: 'T1', waitsIn: 'review' }]]),
      handled: new Set(),
      responded: new Set(),
      asked: [],
      marked: false,
      actions: [],
      ran: new Set(),
      lost: new Set(),
    };
    try {
      await expect(
        messagingTool(lead, 'respond').execute({
          messageId: 'sub-1',
          response: 'Nice, but shorter?',
        })
      ).rejects.toThrow('answer a submission by deciding on T1');
      const marked = await messagingTool(lead, 'mark_handled').execute({
        messageIds: ['sub-1'],
      });
      expect(marked.handled).toEqual([]);
      expect(marked.note).toContain('T1 still waits in review');
    } finally {
      (lead as any).currentTurn = null;
      await lead.terminate().catch(() => undefined);
    }
  });

  it('keeps a blocked task in the inbox until the manager decides on it', async () => {
    const lead = create({ ...mockConfig, current_project: 'p1' });
    const board = [{ id: 'T3', status: 'blocked' }];
    (lead as any).board = {
      list: async () => board,
      mayHandBack: () => true,
    };
    await lead.initialize();
    await office.messages.insert({
      id: 'blk-1',
      from: 'worker:worker-2',
      to: 'worker:worker-1',
      intent: 'inform',
      subject: 'Task T3 blocked: Poem',
      markdown:
        'Task T3 is blocked: its owner ended 3 turns without handing it in.',
      metadata: { taskId: 'T3' },
      createdAt: new Date().toISOString(),
    });
    (lead as any).currentTurn = {
      mail: new Set(['blk-1']),
      submissions: new Map([['blk-1', { taskId: 'T3', waitsIn: 'blocked' }]]),
      handled: new Set(),
      responded: new Set(),
      asked: [],
      marked: false,
      actions: [],
      ran: new Set(),
      lost: new Set(),
    };
    try {
      await expect(
        messagingTool(lead, 'respond').execute({
          messageId: 'blk-1',
          response: 'Why?',
        })
      ).rejects.toThrow('T3 is still blocked');
      const mark = messagingTool(lead, 'mark_handled');
      const marked = await mark.execute({ messageIds: ['blk-1'] });
      expect(marked.handled).toEqual([]);
      expect(marked.note).toContain("status 'ready'");
      // Handed back: the block is dealt with
      board[0]!.status = 'ready';
      expect((await mark.execute({ messageIds: ['blk-1'] })).handled).toEqual([
        'blk-1',
      ]);
    } finally {
      (lead as any).currentTurn = null;
      await lead.terminate().catch(() => undefined);
    }
  });

  it('carries on a task it started in a turn on other mail', async () => {
    const coder = create({ ...mockConfig, current_project: 'p1' });
    const carried: string[] = [];
    (coder as any).board = {
      mine: async () => [
        { id: 'T1', status: 'in_progress' },
        { id: 'T2', status: 'review' },
      ],
      carryOn: async (_actor: unknown, taskId: string) => {
        carried.push(taskId);
      },
    };
    // A turn on a question, with no task of its own
    await (coder as any).unfinished.carryOn(undefined, { asked: [] });
    expect(carried).toEqual(['T1']);
    // A turn that waits for an answer is woken by it
    await (coder as any).unfinished.carryOn(undefined, {
      asked: [{ requestId: 'q' }],
    });
    expect(carried).toEqual(['T1']);
  });

  it('carries on its other tasks when one of them fails to', async () => {
    const coder = create({ ...mockConfig, current_project: 'p1' });
    const carried: string[] = [];
    (coder as any).board = {
      mine: async () => [
        { id: 'T1', status: 'in_progress' },
        { id: 'T2', status: 'in_progress' },
      ],
      carryOn: async (_actor: unknown, taskId: string) => {
        if (taskId === 'T1') throw new Error('The project is completed');
        carried.push(taskId);
      },
    };
    await (coder as any).unfinished.carryOn(undefined, { asked: [] });
    expect(carried).toEqual(['T2']);
  });

  it('asks the user one question at a time', async () => {
    // As the CEO keeps a question: waiting for the user
    messageBus.register('ceo', async m => {
      await office.messages.receive('ceo', m, 'awaiting_user');
    });
    await worker.initialize();
    const ask = messagingTool(worker, 'ask_user');
    expect(
      (await ask.execute({ question: 'Should Bailey write T3?' })).message
    ).toContain('Question sent');
    // The office stores a message as it is sent; this bus delivers later
    await eventually(async () =>
      expect(
        await office.messages.openQuestions('worker:worker-1')
      ).toHaveLength(1)
    );
    const second = await ask.execute({
      question: 'Should Bailey write T3 while T2 is in review?',
    });
    expect(second.success).toBe(false);
    expect(second.message).toContain(
      "Not sent: the user hasn't answered your question"
    );
    expect(second.message).toContain('Should Bailey write T3?');
    // Answered: the next question goes out
    const [open] = await office.messages.openQuestions('worker:worker-1');
    await office.messages.setStatus(open!.id, 'completed');
    expect(
      (await ask.execute({ question: 'Is T4 still needed?' })).message
    ).toContain('Question sent');
  });

  it('asks a colleague one question at a time, and says a thing once', async () => {
    await worker.initialize();
    const ask = messagingTool(worker, 'ask_worker');
    const notify = messagingTool(worker, 'notify_worker');
    // A question of an earlier turn is still open
    await new WaitRepository(office.db).add({
      requestId: 'q1',
      agent: 'worker:worker-1',
      peer: 'worker:worker-2',
      deadline: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString(),
    });
    expect(
      (await ask.execute({ workerId: 'worker-2', message: 'Done yet?' }))
        .response
    ).toContain('You already asked worker:worker-2 (message q1)');
    expect(
      (await ask.execute({ workerId: 'worker-4', message: 'Free?' })).response
    ).toContain('Question sent');

    await notify.execute({ workerId: 'worker-3', message: 'T1 is yours.' });
    await expect(
      notify.execute({ workerId: 'worker-3', message: ' T1 is  yours.' })
    ).rejects.toThrow('You already sent');
    await notify.execute({ workerId: 'worker-3', message: 'T2 too.' });
  });

  it('stops a turn that keeps rewriting the same file', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-rewrite-'));
    const writer = create({ ...mockConfig, root_directory: root }, {});
    (writer as any).now.position = {
      ...mockPosition,
      tools: { allowed: ['read_file', 'write_file'] },
    };
    const setup = vi
      .spyOn(writer as any, 'setupMastraAgent')
      .mockImplementation(() => {});
    try {
      await writer.initialize();
      const tools = (setup.mock.calls[0]![0] as any).tools;
      const write = (content: string, file = 'poem.md') =>
        tools.write_file.execute({ path: file, content }, {});
      expect(await write('one')).toEqual({ success: true });
      expect((await write('two')).note).toContain(
        'Replaced the existing poem.md'
      );
      await write('three');
      await expect(write('four', './poem.md')).rejects.toThrow(
        'already wrote ./poem.md 3 times'
      );
      // Another file is not a loop, nor is adding to one
      await write('other', 'other.md');
      for (const line of ['a', 'b', 'c', 'd']) {
        await tools.write_file.execute(
          { path: 'other.md', content: line, mode: 'append' },
          {}
        );
      }
      expect(fs.readFileSync(path.join(root, 'poem.md'), 'utf8')).toBe('three');
    } finally {
      await writer.terminate().catch(() => undefined);
      fs.rmSync(root, { recursive: true, force: true });
    }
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

    it('give the board a way to run a command again, without a network', async () => {
      const ended = {
        stdout: '',
        stderr: '',
        exitCode: 1,
        truncated: false,
        timedOut: false,
      };
      const run = vi.fn(async (_request: object) => ended);
      const service = new ExecutionService({ runner: 'auto' } as any);
      vi.spyOn(service, 'runner').mockResolvedValue({ kind: 'docker', run });
      const noteRun = vi.fn();
      const instance = new WorkerInstance(
        { ...mockConfig, current_project: 'p1' } as any,
        {
          ...mockPosition,
          execution: { network: 'egress' },
          tools: {
            ...allowed,
            execute_command: { allowed_commands: ['node'] },
          },
        } as any,
        mockDb,
        workerDeps(messageBus, { execution: service })
      );
      (instance as any).board = { noteRun };
      const setup = vi
        .spyOn(instance as any, 'setupMastraAgent')
        .mockImplementation(() => {});
      await instance.initialize();
      const { tools } = setup.mock.calls[0]![0] as any;
      await tools.execute_command.execute({ command: 'node --test' }, {});
      await tools.execute_code.execute(
        { language: 'javascript', code: '1' },
        {}
      );

      expect(noteRun).toHaveBeenCalledTimes(2);
      const again = noteRun.mock.calls[0]![2];
      expect(await again()).toMatchObject({ exitCode: 1, offline: true });
      const [first, , second] = run.mock.calls.map(([request]) => request);
      expect(first).toMatchObject({ network: 'egress' });
      expect(second).toEqual({ ...first, network: 'none', signal: undefined });
      // In the folder the project is in by then
      instance.useFolder('/moved/here');
      await again();
      expect(run.mock.calls.at(-1)![0]).toMatchObject({
        workspace: '/moved/here',
        network: 'none',
      });
      // A script is not run again
      expect(noteRun.mock.calls[1]![2]).toBeUndefined();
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
