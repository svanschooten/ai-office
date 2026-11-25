import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '../../../src/core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { BackendLimiters } from '../../../src/runtime/backend-limiter';
import { Scheduler } from '../../../src/runtime/scheduler';
import { workerDeps } from '../../helpers/office';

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

  const hire = async (id: string, generate: () => Promise<void>) => {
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
      (async () => {
        await generate();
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
