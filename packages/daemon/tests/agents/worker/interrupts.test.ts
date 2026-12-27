import { eventually } from '../../../../../tests/helpers/eventually';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import type { Message } from '@svanschooten/ai-office-core/message';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { EventBus } from '../../../src/runtime/event-bus';
import { Scheduler } from '../../../src/runtime/scheduler';
import { TurnInterrupted } from '../../../src/runtime/interrupts';
import type { RunRequest } from '../../../src/runtime/execution/types';
import { workerDeps } from '../../../../../tests/helpers/office';
import {
  FakeBackend,
  FakeReply,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';

const tool = (name: string, args: unknown): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});

describe('interrupting a worker', () => {
  let office: OfficeDatabase;
  let events: EventBus;
  let scheduler: Scheduler;
  let bus: DefaultMessageBus;
  let backend: FakeBackend;
  let root: string;
  /** Commands the fake sandbox was asked to run. */
  let runs: RunRequest[];
  const workers: WorkerInstance[] = [];

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-interrupt-'));
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    events = new EventBus(office.events);
    bus = new DefaultMessageBus();
    backend = await fakeBackend();
    scheduler = new Scheduler();
    scheduler.listen(events);
    runs = [];
  });

  afterEach(async () => {
    for (const w of workers.splice(0)) await w.terminate();
    scheduler.close();
    await office.close();
    await backend.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** A sandbox whose programs run until they are interrupted. */
  const sandbox = {
    config: {},
    runner: async () => ({
      kind: 'docker' as const,
      run: (request: RunRequest) => {
        runs.push(request);
        return new Promise(resolve => {
          request.signal?.addEventListener('abort', () =>
            resolve({
              stdout: '',
              stderr: 'Killed: interrupted',
              exitCode: null,
              truncated: false,
              timedOut: false,
            })
          );
        });
      },
    }),
  };

  const hire = async (id = 'alice', limits?: object) => {
    const worker = new WorkerInstance(
      {
        id,
        name: id,
        position: 'coder',
        root_directory: root,
        backend: 'fake',
        model: 'm1',
        current_project: 'p1',
      } as any,
      {
        id: 'coder',
        system_prompt: 'You are a coder.',
        tools: {
          allowed: ['write_file', 'execute_command'],
          execute_command: { allowed_commands: ['sleep'] },
        },
        limits,
      } as any,
      new WorkerStore(office, id, events),
      workerDeps(bus, {
        scheduler,
        events,
        models: backend.models,
        execution: sandbox as any,
      })
    );
    await worker.initialize();
    workers.push(worker);
    return worker;
  };

  const send = (id: string, fields: Partial<Message> = {}) =>
    bus.publish({
      id,
      from: 'ceo',
      to: 'worker:alice',
      intent: 'delegate',
      subject: id,
      markdown: id,
      createdAt: new Date().toISOString(),
      ...fields,
    });

  const answer = () =>
    send('answer', {
      intent: 'response',
      subject: 'Re: Question',
      markdown: 'Use port 8080',
    });

  const message = (id: string) => office.messages.get(id);
  const completed = (id: string) =>
    eventually(async () =>
      expect((await message(id))?.status).toBe('completed')
    );

  /** Holds the model's answer until released. */
  const held = (reply: FakeReply) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    return { reply: gate.then(() => reply), release };
  };

  it('pauses mid-turn without running what the model asked for', async () => {
    const write = held(
      tool('write_file', { path: 'out.txt', content: 'hello' })
    );
    backend.reply = () => write.reply;
    const alice = await hire();
    await send('t1');
    await eventually(() => expect(backend.requests).toHaveLength(1));

    await alice.pause();
    write.release();

    expect(await alice.getStatus()).toBe('paused');
    expect(alice.isGenerating).toBe(false);
    expect(fs.existsSync(path.join(root, 'out.txt'))).toBe(false);
    expect(await message('t1')).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastError: 'interrupted',
    });
    await alice.waitForQueue();
    expect(backend.requests).toHaveLength(1);

    backend.reply = () => ({ text: 'done' });
    await alice.resume();
    await completed('t1');
    expect(backend.requests[1]!.messages).toContain('Interrupted');
  });

  it('kills a running program when terminated during a tool call', async () => {
    backend.reply = () => tool('execute_command', { command: 'sleep' });
    const alice = await hire();
    await send('t1');
    await eventually(() => expect(runs).toHaveLength(1));

    await alice.terminate();

    expect(runs[0]!.signal?.aborted).toBe(true);
    expect(backend.requests).toHaveLength(1);
    expect(await alice.getStatus()).toBe('terminated');
    expect((await message('t1'))?.status).toBe('pending');
  });

  it('stops when its project is paused', async () => {
    backend.reply = () => tool('execute_command', { command: 'sleep' });
    await hire();
    await send('t1');
    await eventually(() => expect(runs).toHaveLength(1));
    // What happens next is not the point: nothing more is run
    scheduler['options'].admission = () => 'inactive';

    await events.emit({
      type: 'project.status_changed',
      actor: 'user',
      projectId: 'p1',
      data: { from: 'executing', to: 'paused' },
    });

    await eventually(() => expect(runs[0]!.signal?.aborted).toBe(true));
    await workers[0]!.waitForQueue();
    expect((await message('t1'))?.status).toBe('pending');
    expect(backend.requests).toHaveLength(1);
  });

  it('puts an urgent answer in at the next step', async () => {
    backend.reply = async () => {
      if (backend.requests.length > 1) return { text: 'using 8080' };
      await answer();
      await eventually(async () =>
        expect(await message('answer')).toBeDefined()
      );
      return tool('write_file', { path: 'a.txt', content: 'a' });
    };
    await hire();
    await send('t1');
    await completed('t1');

    expect(backend.requests).toHaveLength(2);
    expect(backend.requests[0]!.messages).not.toContain('Use port 8080');
    expect(backend.requests[1]!.messages).toContain('Urgent: new input');
    expect(backend.requests[1]!.messages).toContain('Use port 8080');
    // Dealt with in this turn
    await completed('answer');
  });

  it('answers it before the turn ends, also in the last step', async () => {
    backend.reply = async () => {
      if (backend.requests.length > 1) return { text: 'noted' };
      await answer();
      await eventually(async () =>
        expect(await message('answer')).toBeDefined()
      );
      return { text: 'finished' };
    };
    await hire();
    await send('t1');
    await completed('t1');

    expect(backend.requests).toHaveLength(2);
    expect(backend.requests[1]!.messages).toContain('Use port 8080');
    await completed('answer');
  });

  it('adds only so many urgent messages to one turn', async () => {
    const ids = ['u1', 'u2', 'u3', 'u4', 'u5'];
    backend.reply = async () => {
      if (backend.requests.length > 1) return { text: 'done' };
      for (const id of ids) {
        await send(id, { from: 'user', intent: 'inform', markdown: id });
      }
      await eventually(async () => expect(await message('u5')).toBeDefined());
      return { text: 'step' };
    };
    await hire();
    await send('t1');
    for (const id of ids) await completed(id);

    // The turn took three; the other two came in a turn of their own
    const [, injected, nextTurn] = backend.requests.map(r => r.messages);
    expect(injected).toContain('u3');
    expect(injected).not.toContain('u4');
    expect(nextTurn).toContain('## Inbox: 2 new messages');
  });

  it('takes pause and resume as control messages', async () => {
    const alice = await hire();
    await send('c1', { lane: 'control', subject: 'pause', from: 'user' });
    await eventually(async () =>
      expect(await alice.getStatus()).toBe('paused')
    );
    await send('c2', { lane: 'control', subject: 'resume', from: 'user' });
    await eventually(async () => expect(await alice.getStatus()).toBe('idle'));
    expect(backend.requests).toHaveLength(0);
  });

  it('ignores control from another worker', async () => {
    const alice = await hire();
    await send('c1', {
      lane: 'control',
      subject: 'terminate',
      from: 'worker:bob',
    });
    await alice.waitForQueue();
    expect(await alice.getStatus()).toBe('idle');
  });

  it('puts a turn aside that is stopped just as its call returns', async () => {
    const alice = await hire();
    vi.spyOn((alice as any).mastraAgent, 'generate').mockImplementation((async (
      _messages: unknown,
      options: { abortSignal: AbortSignal }
    ) => {
      // Paused while the answer comes back: it must not count as done
      void alice.pause();
      await eventually(() => expect(options.abortSignal.aborted).toBe(true));
      return { text: 'half done', finishReason: 'stop', steps: [] };
    }) as any);
    await send('t1', { intent: 'request' });
    await eventually(async () =>
      expect(await alice.getStatus()).toBe('paused')
    );
    await alice.waitForQueue();

    expect(await message('t1')).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastError: 'interrupted',
    });
    // No answer went out for the unfinished request
    expect(await office.messages.mailbox('ceo')).toEqual([]);
  });

  it('does not start a turn once paused, even if chosen before', async () => {
    const alice = await hire();
    await new WorkerStore(office, 'alice').transition('pause');
    await expect(
      (alice as any).runTurn({ id: 'turn-1', mail: [], questions: {} })
    ).rejects.toBeInstanceOf(TurnInterrupted);
    expect(backend.requests).toHaveLength(0);
  });

  it('keeps the step ceiling over the whole turn, urgent input included', async () => {
    scheduler.close();
    scheduler = new Scheduler({
      budgets: {
        turnLimits: { maxSteps: 2 },
        exhausted: async () => false,
        record: async () => undefined,
        blockedUntil: async () => undefined,
      } as any,
    });
    scheduler.listen(events);
    backend.reply = async () => {
      if (backend.requests.length === 1) {
        return tool('write_file', { path: 'a.txt', content: 'a' });
      }
      if (backend.requests.length === 2) {
        await answer();
        await eventually(async () =>
          expect(await message('answer')).toBeDefined()
        );
      }
      return { text: 'finished' };
    };
    await hire();
    await send('t1');
    await completed('t1');
    await completed('answer');

    // Two steps in the first turn; the answer waited for a turn of its own
    expect(backend.requests).toHaveLength(3);
    expect(backend.requests[1]!.messages).not.toContain('Use port 8080');
    expect(backend.requests[2]!.messages).not.toContain('Urgent: new input');
    expect(backend.requests[2]!.messages).toContain('Use port 8080');
  });

  describe('before the last step of a turn', () => {
    const LAST = 'this is its last step';
    /** Steps that never end by themselves, on a task from the board. */
    const run = async (
      limits: object,
      tasks: { id: string; status: string }[]
    ) => {
      let call = 0;
      backend.reply = async () =>
        tool('write_file', { path: `f${++call}.txt`, content: 'x' });
      const alice = await hire('alice', limits);
      const carryOn = vi.fn().mockResolvedValue(undefined);
      (alice as any).board = {
        mine: async () => tasks,
        list: async () => tasks,
        carryOn,
        noteWrite: async () => undefined,
      };
      await send('t1', { metadata: { taskId: 'T1' } });
      await completed('t1');
      return {
        told: backend.requests.map(r => r.messages.includes(LAST)),
        last: backend.requests.at(-1)!.messages,
        carryOn,
      };
    };

    it('tells the worker to hand in, and the board that it was cut short', async () => {
      const { told, last, carryOn } = await run({ max_task_steps: 3 }, [
        { id: 'T1', status: 'ready' },
        { id: 'T2', status: 'in_progress' },
        { id: 'T3', status: 'ready' },
      ]);
      expect(told).toEqual([false, false, true]);
      // Its own task, though never marked as begun, and the one it began
      expect(last).toContain('Your open tasks: T1, T2.');
      expect(last).toContain('call task_submit now');
      expect(carryOn).toHaveBeenCalledWith(expect.anything(), 'T1', true);
    });

    it('knows it from the tokens left too', async () => {
      scheduler.close();
      scheduler = new Scheduler({
        budgets: {
          // A call of the fake backend takes 10
          turnLimits: { maxTokens: 35 },
          exhausted: async () => false,
          record: async () => undefined,
          blockedUntil: async () => undefined,
        } as any,
      });
      scheduler.listen(events);
      const { told } = await run({}, [{ id: 'T1', status: 'in_progress' }]);
      expect(told.filter(Boolean)).toHaveLength(1);
      expect(told.at(-1)).toBe(true);
    });

    it('says nothing when there is nothing to hand in', async () => {
      const { told } = await run({ max_task_steps: 2 }, [
        { id: 'T1', status: 'review' },
      ]);
      expect(told).toEqual([false, false]);
    });
  });

  it("takes a turn's steps from the position's limits", async () => {
    let call = 0;
    backend.reply = async () =>
      tool('write_file', { path: `f${++call}.txt`, content: 'x' });
    await hire('alice', { max_task_steps: 3, max_message_steps: 1 });
    await send('t1');
    // A task turn stops at its 3 steps, not the 1 of a message turn
    await completed('t1');
    expect(backend.requests).toHaveLength(3);
  });

  it('gives a turn that only answers messages its own, smaller limit', async () => {
    let call = 0;
    backend.reply = async () =>
      tool('write_file', { path: `f${++call}.txt`, content: 'x' });
    await hire('alice', { max_task_steps: 3, max_message_steps: 2 });
    await send('n1', { intent: 'inform' });
    await completed('n1');
    expect(backend.requests).toHaveLength(2);
  });
});
