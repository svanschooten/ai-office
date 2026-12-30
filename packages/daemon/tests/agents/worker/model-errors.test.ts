import { eventually } from '../../../../../tests/helpers/eventually';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { Scheduler } from '../../../src/runtime/scheduler';
import { Permit } from '../../../src/runtime/backend-limiter';
import type { ModelResolver } from '../../../src/runtime/backends/backend-service';
import { BackendFaults } from '../../../src/runtime/backend-faults';
import { BackendWaits } from '../../../src/runtime/backend-waits';
import {
  reportBackendFault,
  tellOfWait,
} from '../../../src/runtime/backend-notices';
import { NO_EVENTS } from '@svanschooten/ai-office-core/events';
import { workerDeps } from '../../../../../tests/helpers/office';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';

describe('workers and a failing backend', () => {
  /** Whether the server of `fake` can be reached. */
  let up: boolean;
  let waits: BackendWaits;
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let bus: DefaultMessageBus;
  let backend: FakeBackend;
  const workers: WorkerInstance[] = [];

  beforeEach(async () => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    bus = new DefaultMessageBus();
    backend = await fakeBackend();
    up = true;
    waits = new BackendWaits({
      answers: async () => up,
      load: async () => undefined,
      save: async () => undefined,
      onWait: () => undefined,
      onBack: () => undefined,
      tell: wait => tellOfWait(office.messages, wait),
      looksMs: [20],
      tellAfterMs: 0,
    });
    scheduler = new Scheduler({
      waits,
      faults: new BackendFaults(fault =>
        reportBackendFault(office.messages, NO_EVENTS, fault)
      ),
      retry: { backoffBaseMs: 5, backoffMaxMs: 10 },
    });
  });

  afterEach(async () => {
    for (const w of workers.splice(0)) await w.terminate();
    scheduler.close();
    await waits.close();
    await office.close();
    await backend.close();
  });

  const hire = async (id: string, models = backend.models, on = 'fake') => {
    const worker = new WorkerInstance(
      {
        id,
        name: id,
        position: 'coder',
        root_directory: '.',
        backend: on,
        model: 'm1',
        current_project: 'p1',
      } as any,
      { id: 'coder', system_prompt: 'You are a coder.', tools: {} } as any,
      new WorkerStore(office, id),
      workerDeps(bus, { scheduler, models })
    );
    await worker.initialize();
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

  const message = (id: string) => office.messages.get(id);

  const completed = (id: string, timeout = 3000) =>
    vi.waitFor(
      async () => expect((await message(id))?.status).toBe('completed'),
      { timeout }
    );

  it('waits as Retry-After says, and tells the limiter', async () => {
    backend.reply = () =>
      backend.requests.length === 1
        ? { status: 429, headers: { 'retry-after': '2' } }
        : { text: 'done' };
    await hire('alice');
    const limiter = scheduler.backends.for('fake');
    await send('alice', 't1');

    await eventually(() =>
      expect(limiter.readyAt()).toBeGreaterThan(Date.now() + 1000)
    );
    await completed('t1', 6000);

    const [first, second] = backend.requests;
    expect(backend.requests).toHaveLength(2);
    expect(second!.at - first!.at).toBeGreaterThanOrEqual(2000);
    expect((await message('t1'))?.attempts).toBe(0);
  }, 10_000);

  it('gives up a call that takes too long, and tries it again', async () => {
    scheduler.configure({
      retry: { backoffBaseMs: 5, backoffMaxMs: 10, callTimeoutMs: 1000 },
    });
    // The first call gets no answer until the second one is done
    let answer = () => {};
    const held = new Promise<void>(resolve => (answer = resolve));
    backend.reply = async () => {
      if (backend.requests.length === 1) await held;
      return { text: 'done' };
    };
    await hire('alice');
    await send('alice', 't1');
    await completed('t1', 6000).finally(answer);
    expect(backend.requests).toHaveLength(2);
    expect((await message('t1'))?.attempts).toBe(0);
  }, 10_000);

  it('retries a server error without failing the message', async () => {
    backend.reply = () =>
      backend.requests.length < 3 ? { status: 500 } : { text: 'done' };
    await hire('alice');
    await send('alice', 't1');
    await completed('t1');
    expect(backend.requests).toHaveLength(3);
    expect((await message('t1'))?.attempts).toBe(0);
  });

  it('pauses everyone on a bad API key, with one notice', async () => {
    backend.reply = () => ({ status: 401, error: 'Incorrect API key' });
    await hire('alice');
    await hire('bob');
    await send('alice', 't1');
    await send('bob', 't2');

    for (const id of ['alice', 'bob']) {
      await eventually(async () =>
        expect(await office.workers.get(id)).toMatchObject({
          status: 'paused',
          waitReason: 'backend',
        })
      );
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    // At most the calls already under way: no retries
    expect(backend.requests.length).toBeLessThanOrEqual(2);
    const inbox = await office.getInbox();
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.subject).toBe("Backend fake can't be used");
    expect(inbox[0]!.markdown).toContain('ai-office backend resume fake');
    for (const id of ['t1', 't2']) {
      expect(await message(id)).toMatchObject({
        status: 'pending',
        attempts: 0,
      });
    }

    // Resumed by hand while the backend is still broken: paused again
    await new WorkerStore(office, 'alice').transition('resume');
    scheduler.wake();
    await vi.waitFor(async () =>
      expect(await office.workers.get('alice')).toMatchObject({
        status: 'paused',
        waitReason: 'backend',
      })
    );
    expect(await office.getInbox()).toHaveLength(1);

    // Fixed: everyone carries on
    backend.reply = () => ({ text: 'done' });
    expect(scheduler.resumeBackend('fake')).toBe(true);
    await completed('t1');
    await completed('t2');
    await eventually(async () =>
      expect(await office.workers.get('alice')).toMatchObject({
        status: 'idle',
        waitReason: null,
      })
    );
  });

  describe('and a server that is away', () => {
    const away = () => {
      up = false;
      backend.reply = () =>
        up ? { text: 'done' } : { status: 503, error: 'nobody there' };
    };
    const waitsFor = (id: string) =>
      eventually(async () =>
        expect(await office.workers.get(id)).toMatchObject({
          status: 'paused',
          waitReason: 'backend',
        })
      );

    it('waits without spending an attempt, tells it once, and goes on by itself', async () => {
      away();
      await hire('alice');
      await hire('bob');
      await send('alice', 't1');
      await send('bob', 't2');
      await waitsFor('alice');
      await waitsFor('bob');
      // So its project doesn't count as standing still
      await eventually(() =>
        expect(scheduler.waitsForBackend('p1')).toBe(true)
      );
      const asked = backend.requests.length;
      // Many looks later
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(backend.requests).toHaveLength(asked);
      expect(scheduler.snapshot()).toMatchObject({
        faults: [],
        unreachable: [{ backend: 'fake', since: expect.any(String) }],
      });
      expect((await office.getInbox()).map(m => m.subject)).toEqual([
        'Waiting for backend fake',
      ]);
      for (const id of ['t1', 't2']) {
        expect(await message(id)).toMatchObject({
          status: 'pending',
          attempts: 0,
        });
      }

      up = true;
      await completed('t1');
      await completed('t2');
      expect((await message('t1'))?.attempts).toBe(0);
      expect(scheduler.snapshot().unreachable).toEqual([]);
      await eventually(() =>
        expect(scheduler.waitsForBackend('p1')).toBe(false)
      );
    });

    it('lets those on another backend work on', async () => {
      away();
      await hire('alice');
      await send('alice', 't1');
      await waitsFor('alice');
      const other = await fakeBackend();
      other.reply = () => ({ text: 'done' });
      try {
        await hire('bob', other.models, 'other');
        await send('bob', 't2');
        await completed('t2');
        expect((await message('t1'))?.status).toBe('pending');
      } finally {
        await other.close();
      }
    });

    it('keeps a worker paused that the user paused meanwhile', async () => {
      away();
      const alice = await hire('alice');
      await send('alice', 't1');
      await waitsFor('alice');
      await alice.pause();
      up = true;
      await eventually(() => expect(waits.list()).toEqual([]));
      await new Promise(resolve => setTimeout(resolve, 100));
      expect((await message('t1'))?.status).toBe('pending');
      await alice.resume();
      await completed('t1');
    });

    it('still counts the failures of one that answers but does no work', async () => {
      backend.reply = () => ({ status: 503, error: 'overloaded' });
      await hire('alice');
      await send('alice', 't1');
      await eventually(async () =>
        expect((await message('t1'))?.attempts).toBe(1)
      );
      expect(waits.list()).toEqual([]);
    });
  });

  describe('and a key that changes', () => {
    let key: string | undefined;
    const withKey: ModelResolver = (id, model) => {
      const { modelConfig, ...rest } = backend.models(id, model);
      const { apiKey: _, ...reached } = modelConfig as { apiKey: string };
      return {
        ...rest,
        modelConfig: {
          ...reached,
          ...(key === undefined ? {} : { apiKey: key }),
        } as typeof modelConfig,
      };
    };
    /** As the settings do: the new key is kept, then everyone is told. */
    const change = (to: string | undefined) => {
      key = to;
      scheduler.backendChanged('fake');
      scheduler.resumeBackend('fake');
    };
    const step = {
      text: '',
      tool: { name: 'mark_handled', arguments: { messageIds: [] } },
    };

    beforeEach(() => {
      key = 'old-key';
    });

    it('uses the new one for the next request of a turn under way', async () => {
      backend.reply = () => {
        if (backend.requests.length === 1) change('new-key');
        return backend.requests.length < 3 ? step : { text: 'done' };
      };
      await hire('alice', withKey);
      await send('alice', 't1');
      await completed('t1');
      expect(backend.requests.map(r => r.key)).toEqual([
        'Bearer old-key',
        'Bearer new-key',
        'Bearer new-key',
      ]);
    });

    it('sends a withdrawn one no more, also in a turn under way', async () => {
      backend.reply = ({ key: sent }) => {
        if (sent?.includes('old-key') !== true) return { status: 401 };
        change(undefined);
        return step;
      };
      await hire('alice', withKey);
      await send('alice', 't1');
      await eventually(async () =>
        expect(await office.workers.get('alice')).toMatchObject({
          status: 'paused',
          waitReason: 'backend',
        })
      );
      const sent = backend.requests.map(r => r.key);
      expect(sent[0]).toBe('Bearer old-key');
      expect(sent.length).toBeGreaterThan(1);
      expect(sent.slice(1).join()).not.toContain('old-key');
    });

    it('uses the new one for a summary that waited for its turn', async () => {
      backend.reply = ({ key: sent }) =>
        sent === 'Bearer new-key' ? { text: 'short' } : { status: 401 };
      const alice = await hire('alice', withKey);
      const limiter = scheduler.backends.for('fake');
      const acquire = limiter.acquire.bind(limiter);
      vi.spyOn(limiter, 'acquire').mockImplementationOnce(async signal => {
        change('new-key');
        return acquire(signal);
      });
      const { summarizer } = alice as any;
      expect(await summarizer.summarize(undefined, [])).toBe('short');
      expect(backend.requests.map(r => r.key)).toEqual(['Bearer new-key']);
      expect(scheduler.faults.list()).toEqual([]);
    });

    it('pauses nobody when the old one is refused after the change', async () => {
      backend.reply = ({ key: sent }) => {
        if (sent !== 'Bearer old-key') return { text: 'done' };
        change('new-key');
        return { status: 401, error: 'Incorrect API key' };
      };
      await hire('alice', withKey);
      await send('alice', 't1');
      await completed('t1');
      expect(scheduler.faults.list()).toEqual([]);
      expect(await office.getInbox()).toEqual([]);
    });
  });

  it('tries a shorter prompt once when the prompt is too long', async () => {
    backend.reply = () =>
      backend.requests.length === 1
        ? {
            status: 400,
            code: 'context_length_exceeded',
            error: 'maximum context length is 10 tokens',
          }
        : { text: 'done' };
    await hire('alice');
    await send('alice', 't1');
    await completed('t1');
    expect(backend.requests).toHaveLength(2);
  });

  it('gives up on a prompt that stays too long', async () => {
    backend.reply = () => ({
      status: 400,
      code: 'context_length_exceeded',
      error: 'maximum context length is 10 tokens',
    });
    const alice = await hire('alice');
    await send('alice', 't1');
    await eventually(async () =>
      expect((await message('t1'))?.status).toBe('dead')
    );
    // The normal prompt and one shorter one, no more
    expect(backend.requests).toHaveLength(2);
    expect((await message('t1'))?.lastError).toContain('too long');
    await eventually(async () => expect(await alice.getStatus()).toBe('idle'));
  });

  it('holds every step of a real agent loop to the rate limits', async () => {
    const steps = vi.spyOn(Permit.prototype, 'nextRequest');
    // A tool call, then the answer: two requests in one model call
    backend.reply = () =>
      backend.requests.length === 1
        ? {
            text: '',
            tool: { name: 'mark_handled', arguments: { messageIds: [] } },
          }
        : { text: 'done' };
    await hire('alice');
    await send('alice', 't1');
    await completed('t1');
    expect(backend.requests).toHaveLength(2);
    expect(steps).toHaveBeenCalledTimes(1);
    steps.mockRestore();
  });
});
