import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import type { Address } from '@svanschooten/ai-office-core/message';
import { BackendLimiters, Permit } from '../../src/runtime/backend-limiter';
import {
  Admission,
  ScheduledAgent,
  Scheduler,
  SchedulerOptions,
  type TurnWaitReason,
} from '../../src/runtime/scheduler';
import { Turn, TurnRunner } from '../../src/runtime/turn-runner';
import { turnSlot } from '../../src/runtime/turn-slot';
import { EventBus } from '../../src/runtime/event-bus';
import { WaitRepository } from '../../src/store/repositories/waits';

/** An agent whose turns call a fake backend. */
class FakeAgent implements ScheduledAgent {
  readonly address: Address;
  readonly label: string;
  paused = false;
  capacity: boolean[] = [];
  waits: Array<TurnWaitReason | undefined> = [];
  retired = 0;
  private permit: Permit | undefined;
  onTurn: (turn: Turn) => Promise<void> = async () => undefined;

  constructor(
    readonly id: string,
    readonly project: string | undefined = undefined,
    readonly backendId: string | undefined = 'fake'
  ) {
    this.address = `worker:${id}`;
    this.label = id;
  }

  eventScope() {
    return { actor: this.address, projectId: this.project };
  }
  isRunning() {
    return true;
  }
  async isPaused() {
    return this.paused;
  }
  async withPermit<T>(permit: Permit | undefined, run: () => Promise<T>) {
    this.permit = permit;
    try {
      return await run();
    } finally {
      this.permit = undefined;
    }
  }
  async setCapacityWait(waiting: boolean) {
    this.capacity.push(waiting);
  }
  async setTurnWait(reason: TurnWaitReason | undefined) {
    this.waits.push(reason);
  }
  async retire() {
    this.retired++;
  }
  async runTurn(turn: Turn) {
    await this.permit!.run(() => this.onTurn(turn));
  }
}

describe('Scheduler', () => {
  let office: OfficeDatabase;
  let runner: TurnRunner;
  let schedulers: Scheduler[];
  let sent = 0;

  const scheduler = (options: SchedulerOptions = {}) => {
    const s = new Scheduler(options);
    schedulers.push(s);
    return s;
  };

  const limited = (max: number) =>
    new BackendLimiters(() => ({ max_concurrent: max }));

  const send = async (agent: FakeAgent, priority = 50) => {
    const createdAt = new Date().toISOString();
    const id = `${agent.id}-${++sent}`;
    await office.messages.insert(
      {
        id,
        from: 'ceo',
        to: agent.address,
        intent: 'request',
        subject: id,
        markdown: id,
        priority,
        createdAt,
      },
      { deliveredAt: createdAt }
    );
    return id;
  };

  const openOf = async (agent: FakeAgent) =>
    (await office.messages.mailbox(agent.address)).filter(
      m => m.status !== 'completed'
    ).length;

  beforeEach(async () => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    runner = new TurnRunner({ database: office.db });
    schedulers = [];
    sent = 0;
  });

  afterEach(async () => {
    for (const s of schedulers) s.close();
    await office.close();
  });

  it('never has two calls in flight with max_concurrent 1', async () => {
    const s = scheduler({ limiters: limited(1) });
    let inFlight = 0;
    let most = 0;
    let turns = 0;
    const agents = ['a', 'b', 'c'].map(id => new FakeAgent(id, id));
    for (const agent of agents) {
      agent.onTurn = async () => {
        most = Math.max(most, ++inFlight);
        await new Promise(resolve => setTimeout(resolve, 3));
        inFlight--;
        turns++;
      };
      await send(agent);
      await send(agent);
      await s.add(agent, runner);
    }
    await vi.waitFor(() => expect(turns).toBe(6));
    expect(most).toBe(1);
  });

  it('gives two busy projects alternating turns', async () => {
    const s = scheduler({ limiters: limited(1) });
    const order: string[] = [];
    // Two agents in project p1, one in p2: projects alternate, not agents
    const agents = [
      new FakeAgent('a1', 'p1'),
      new FakeAgent('a2', 'p1'),
      new FakeAgent('b1', 'p2'),
    ];
    for (const agent of agents) {
      agent.onTurn = async () => {
        order.push(agent.project!);
      };
      for (let i = 0; i < 3; i++) await send(agent);
    }
    // Hold the only slot until everyone is registered
    const hold = s.backends.for('fake').tryAcquire()!;
    for (const agent of agents) await s.add(agent, runner);
    await vi.waitFor(() => expect(s.snapshot().waiting).toHaveLength(3));
    hold.release();

    await vi.waitFor(() => expect(order).toHaveLength(9));
    expect(order.slice(0, 6)).toEqual(['p1', 'p2', 'p1', 'p2', 'p1', 'p2']);
  });

  it('takes the most urgent input of a project first', async () => {
    const s = scheduler({ limiters: limited(1) });
    const order: string[] = [];
    const low = new FakeAgent('low', 'p1');
    const high = new FakeAgent('high', 'p1');
    for (const agent of [low, high]) {
      agent.onTurn = async () => {
        order.push(agent.id);
      };
    }
    await send(low, 20);
    await send(high, 80);
    const hold = s.backends.for('fake').tryAcquire()!;
    await s.add(low, runner);
    await s.add(high, runner);
    await vi.waitFor(() => expect(s.snapshot().waiting).toHaveLength(2));
    hold.release();
    await vi.waitFor(() => expect(order).toEqual(['high', 'low']));
  });

  it('marks an agent waiting for capacity until it runs', async () => {
    const s = scheduler({ limiters: limited(1) });
    const agent = new FakeAgent('a');
    await send(agent);
    const hold = s.backends.for('fake').tryAcquire()!;
    await s.add(agent, runner);
    await vi.waitFor(() => expect(agent.capacity).toEqual([true]));
    expect(s.snapshot().waiting).toEqual([agent.address]);

    hold.release();
    await vi.waitFor(async () => expect(await openOf(agent)).toBe(0));
    expect(s.snapshot().waiting).toEqual([]);
  });

  describe('a turn that stands still', () => {
    /** Turns that go on when told, noting when each works. */
    const setUp = async (s: Scheduler, ids: string[]) => {
      const log: string[] = [];
      const go: Record<string, () => void> = {};
      const until = (id: string) =>
        new Promise<void>(resolve => (go[id] = resolve));
      const agents = ids.map(id => new FakeAgent(id, id));
      return { log, go, until, agents };
    };

    it('takes its slot back before new turns, once one is free', async () => {
      const s = scheduler({ maxParallelTurns: 1, limiters: limited(1) });
      const { log, go, until, agents } = await setUp(s, ['a', 'b', 'c']);
      const [a, b, c] = agents as [FakeAgent, FakeAgent, FakeAgent];
      a.onTurn = async () => {
        const wait = turnSlot.getStore()!.waitForSandbox();
        await until('a');
        wait.over();
        await wait.rejoin(undefined);
        log.push('a');
      };
      b.onTurn = async () => {
        log.push('b');
        await until('b');
      };
      c.onTurn = async () => {
        log.push('c');
      };
      await send(a);
      await s.add(a, runner);
      await vi.waitFor(() =>
        expect(s.snapshot().standing).toEqual([a.address])
      );
      await send(b);
      await s.add(b, runner);
      await vi.waitFor(() => expect(log).toEqual(['b']));
      await send(c);
      await s.add(c, runner);

      go.a!();
      await vi.waitFor(() =>
        expect(a.waits).toEqual(['sandbox', undefined, 'capacity'])
      );
      expect(log).toEqual(['b']);
      go.b!();
      await vi.waitFor(() => expect(log).toEqual(['b', 'a', 'c']));
      await vi.waitFor(() => expect(s.snapshot().running).toEqual([]));
      expect(a.waits.at(-1)).toBeUndefined();
      expect(s.snapshot().backends).toEqual({ fake: 0 });
    });

    it('has its slot back once the last of its waits is over', async () => {
      const s = scheduler({ maxParallelTurns: 1, limiters: limited(1) });
      const agent = new FakeAgent('a');
      const standing: number[] = [];
      agent.onTurn = async () => {
        const slot = turnSlot.getStore()!;
        const waits = [slot.waitForSandbox(), slot.waitForSandbox()];
        for (const wait of waits) {
          await wait.rejoin(undefined);
          standing.push(s.snapshot().standing.length);
        }
      };
      await send(agent);
      await s.add(agent, runner);
      await vi.waitFor(() => expect(standing).toEqual([1, 0]));
      await vi.waitFor(() =>
        expect(s.snapshot().backends).toEqual({ fake: 0 })
      );
    });

    it('says what the first of its waits is for now', async () => {
      const s = scheduler({ maxParallelTurns: 1 });
      const agent = new FakeAgent('a');
      agent.onTurn = async () => {
        const slot = turnSlot.getStore()!;
        const [one, two] = [slot.waitForSandbox(), slot.waitForSandbox('room')];
        one.on('room');
        one.on('sandbox');
        await one.rejoin(undefined);
        await two.rejoin(undefined);
      };
      await send(agent);
      await s.add(agent, runner);
      await vi.waitFor(() =>
        expect(agent.waits.slice(0, 5)).toEqual([
          'sandbox',
          'room',
          'sandbox',
          'room',
          undefined,
        ])
      );
    });

    it('waits for no slot when it is stopped', async () => {
      const s = scheduler({ maxParallelTurns: 1, limiters: limited(1) });
      const { go, until, agents } = await setUp(s, ['a', 'b']);
      const [a, b] = agents as [FakeAgent, FakeAgent];
      a.onTurn = async turn => {
        const wait = turnSlot.getStore()!.waitForSandbox();
        await until('a');
        await wait.rejoin(turn.signal);
        turn.signal!.throwIfAborted();
      };
      b.onTurn = () => until('b');
      await send(a);
      await s.add(a, runner);
      await vi.waitFor(() => expect(go.a).toBeDefined());
      await send(b);
      await s.add(b, runner);
      await vi.waitFor(() => expect(go.b).toBeDefined());
      go.a!();
      await vi.waitFor(() => expect(a.waits).toContain('capacity'));

      a.paused = true;
      await s.interrupt(a.address, 'stopped');
      expect(s.snapshot().running).toEqual([b.address]);
      expect(s.snapshot().backends).toEqual({ fake: 1 });
      go.b!();
      await vi.waitFor(() =>
        expect(s.snapshot().backends).toEqual({ fake: 0 })
      );
    });
  });

  it('runs no more turns at once than max_parallel_turns', async () => {
    const s = scheduler({ maxParallelTurns: 2 });
    let inFlight = 0;
    let most = 0;
    let turns = 0;
    for (const id of ['a', 'b', 'c', 'd']) {
      const agent = new FakeAgent(id);
      agent.onTurn = async () => {
        most = Math.max(most, ++inFlight);
        await new Promise(resolve => setTimeout(resolve, 3));
        inFlight--;
        turns++;
      };
      await send(agent);
      await s.add(agent, runner);
    }
    await vi.waitFor(() => expect(turns).toBe(4));
    expect(most).toBe(2);
  });

  it('gives paused agents and inactive or queued projects no turns', async () => {
    const admission: Record<string, Admission> = {
      off: 'inactive',
      later: 'queued',
    };
    const s = scheduler({ admission: id => admission[id] ?? 'run' });
    const paused = new FakeAgent('paused');
    paused.paused = true;
    const inactive = new FakeAgent('inactive', 'off');
    const queued = new FakeAgent('queued', 'later');
    for (const agent of [paused, inactive, queued]) {
      await send(agent);
      await s.add(agent, runner);
      await s.idle(agent.address);
      expect(await openOf(agent)).toBe(1);
    }
    expect(s.snapshot().waiting).toEqual([queued.address]);

    paused.paused = false;
    admission.off = 'run';
    admission.later = 'run';
    s.wake();
    await vi.waitFor(async () => {
      for (const agent of [paused, inactive, queued]) {
        expect(await openOf(agent)).toBe(0);
      }
    });
  });

  it('wakes on events, not by polling', async () => {
    const events = new EventBus(office.events);
    const s = scheduler();
    s.listen(events);
    const agent = new FakeAgent('a');
    await s.add(agent, runner);
    await s.idle(agent.address);

    const id = await send(agent);
    await events.emit({
      type: 'message.sent',
      actor: 'ceo',
      data: {
        messageId: id,
        from: 'ceo',
        to: agent.address,
        intent: 'request',
        subject: id,
      },
    });
    await vi.waitFor(async () => expect(await openOf(agent)).toBe(0));
  });

  it('sees within a minute what came due while the PC slept', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const s = scheduler();
      const agent = new FakeAgent('a');
      const id = await send(agent);
      const due = new Date(Date.now() + 8 * 3_600_000).toISOString();
      await office.db.execute({
        sql: 'UPDATE messages SET available_at = ? WHERE id = ?',
        args: [due, id],
      });
      const ran = vi.fn(async () => undefined);
      agent.onTurn = ran;
      await s.add(agent, runner);
      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
      // The clock goes on in a sleep, and timers stand still
      vi.setSystemTime(Date.now() + 9 * 3_600_000);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(ran).toHaveBeenCalled());
    } finally {
      vi.useRealTimers();
    }
  });

  it('retires an agent that was idle for the timeout', async () => {
    const s = scheduler({ idleTimeoutMs: 30 });
    const agent = new FakeAgent('a');
    await s.add(agent, runner);
    expect(agent.retired).toBe(0);
    await vi.waitFor(() => expect(agent.retired).toBeGreaterThan(0));
  });

  it('forgets a removed agent once its turn is done', async () => {
    const s = scheduler();
    const agent = new FakeAgent('a');
    let finish!: () => void;
    let started = false;
    agent.onTurn = () => {
      started = true;
      return new Promise<void>(resolve => (finish = resolve));
    };
    await send(agent);
    await s.add(agent, runner);
    await vi.waitFor(() => expect(started).toBe(true));

    let removed = false;
    const done = s.remove(agent.address).then(() => (removed = true));
    expect(removed).toBe(false);
    finish();
    await done;
    await send(agent);
    s.wake();
    await s.idle(agent.address);
    expect(await openOf(agent)).toBe(1);
  });

  it('reads the queues of only the agents that have work', async () => {
    const s = scheduler();
    const busy = new FakeAgent('busy');
    const waiting = new FakeAgent('waiting');
    const quiet = new FakeAgent('quiet');
    let turns = 0;
    busy.onTurn = async () => {
      turns++;
    };
    await send(busy);
    await new WaitRepository(office.db).add({
      requestId: 'r1',
      agent: waiting.address,
      peer: 'worker:x',
      deadline: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString(),
    });
    expect(
      await runner.withWork([busy, waiting, quiet].map(a => a.address))
    ).toEqual(new Set([busy.address, waiting.address]));

    const peeked: string[] = [];
    const peek = runner.peek.bind(runner);
    vi.spyOn(runner, 'peek').mockImplementation((agent, now) => {
      peeked.push(agent.address);
      return peek(agent, now);
    });
    for (const agent of [busy, waiting, quiet]) await s.add(agent, runner);
    await vi.waitFor(() => expect(turns).toBe(1));
    s.wake();
    await s.idle(quiet.address);
    expect(peeked).toContain(busy.address);
    expect(peeked).toContain(waiting.address);
    expect(peeked).not.toContain(quiet.address);
  });

  it('reads every queue when the lookup of who has work fails', async () => {
    const s = scheduler();
    const agent = new FakeAgent('a');
    let turns = 0;
    agent.onTurn = async () => {
      turns++;
    };
    vi.spyOn(runner, 'withWork').mockRejectedValue(new Error('busy'));
    await send(agent);
    await s.add(agent, runner);
    await vi.waitFor(() => expect(turns).toBe(1));
  });
});
