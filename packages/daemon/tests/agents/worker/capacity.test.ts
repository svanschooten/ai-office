import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { BackendLimiters } from '../../../src/runtime/backend-limiter';
import { Scheduler } from '../../../src/runtime/scheduler';
import { workerDeps } from '../../../../../tests/helpers/office';

describe('workers on a busy backend', () => {
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let bus: DefaultMessageBus;
  const workers: WorkerInstance[] = [];

  beforeEach(async () => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    bus = new DefaultMessageBus();
    scheduler = new Scheduler({
      limiters: new BackendLimiters(() => ({ max_concurrent: 1 })),
    });
  });

  afterEach(async () => {
    for (const w of workers.splice(0)) await w.terminate();
    scheduler.close();
    await office.close();
  });

  const hire = async (
    id: string,
    generate: (options: any) => Promise<void>
  ) => {
    const worker = new WorkerInstance(
      {
        id,
        name: id,
        position: 'coder',
        root_directory: '.',
        backend: 'ollama',
        model: 'llama3',
      } as any,
      { id: 'coder', system_prompt: 'You are a coder.', tools: {} } as any,
      new WorkerStore(office, id),
      workerDeps(bus, { scheduler })
    );
    await worker.initialize();
    vi.spyOn((worker as any).mastraAgent, 'generate').mockImplementation(
      (async (_messages: unknown, options: unknown) => {
        await generate(options);
        return { text: 'done' };
      }) as any
    );
    workers.push(worker);
    return worker;
  };

  const send = (to: string, id: string) =>
    bus.publish({
      id,
      from: 'ceo',
      to: `worker:${to}`,
      intent: 'delegate',
      subject: id,
      markdown: id,
      createdAt: new Date().toISOString(),
    });

  it('calls it one at a time and shows who waits', async () => {
    let inFlight = 0;
    let most = 0;
    let release!: () => void;
    const first = new Promise<void>(resolve => (release = resolve));
    let calls = 0;
    const generate = async () => {
      most = Math.max(most, ++inFlight);
      if (++calls === 1) await first;
      inFlight--;
    };
    await hire('alice', generate);
    const bob = await hire('bob', generate);

    await send('alice', 't1');
    await vi.waitFor(() => expect(calls).toBe(1));
    await send('bob', 't2');
    await vi.waitFor(async () =>
      expect(await office.workers.get('bob')).toMatchObject({
        status: 'waiting',
        waitReason: 'capacity',
      })
    );

    release();
    await vi.waitFor(async () =>
      expect((await office.messages.get('t2'))?.status).toBe('completed')
    );
    await vi.waitFor(async () => expect(await bob.getStatus()).toBe('idle'));
    expect((await office.workers.get('bob'))?.waitReason).toBeNull();
    expect(most).toBe(1);
  });

  it('waits for the rate limits before each step of its loop', async () => {
    const started: number[] = [];
    vi.useFakeTimers({ now: 0, toFake: ['Date', 'setTimeout'] });
    try {
      // Made under the fake clock, so the limiter reads it
      scheduler.close();
      scheduler = new Scheduler({
        limiters: new BackendLimiters(() => ({ rpm: 2 })),
      });
      // Three steps, as an agent loop with two tool calls makes them
      await hire('alice', async options => {
        for (let stepNumber = 0; stepNumber < 3; stepNumber++) {
          await options.prepareStep({ stepNumber, steps: [] });
          started.push(Date.now());
        }
      });
      await send('alice', 't1');
      await vi.waitFor(() => expect(started).toHaveLength(2));
      await vi.advanceTimersByTimeAsync(29_000);
      expect(started).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.waitFor(() => expect(started).toHaveLength(3));
      expect(started[2]! - started[0]!).toBeGreaterThanOrEqual(30_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shares the turn slot only with calls of that turn', async () => {
    let release!: () => void;
    const blocked = new Promise<void>(resolve => (release = resolve));
    let calls = 0;
    const alice = await hire('alice', async () => {
      if (++calls === 1) await blocked;
    });
    await send('alice', 't1');
    await vi.waitFor(() => expect(calls).toBe(1));

    // A call from outside the turn, on the same backend, waits for a slot
    let outside = false;
    const call = (alice as any)
      .callModel(async () => {
        outside = true;
        return { text: '' };
      })
      .then(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(outside).toBe(false);
    expect(scheduler.backends.for('ollama').inFlight).toBe(1);

    release();
    await call;
    expect(outside).toBe(true);
  });

  it('gives a paused worker no turns', async () => {
    let calls = 0;
    const alice = await hire('alice', async () => {
      calls++;
    });
    await vi.waitFor(async () => expect(await alice.getStatus()).toBe('idle'));
    await new WorkerStore(office, 'alice').transition('pause');

    await send('alice', 't1');
    await alice.waitForQueue();
    expect(calls).toBe(0);

    await new WorkerStore(office, 'alice').transition('resume');
    scheduler.wake();
    await vi.waitFor(() => expect(calls).toBe(1));
  });
});
