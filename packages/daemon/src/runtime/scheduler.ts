/**
 * The one place that decides which agent runs a turn next. An agent is
 * runnable when it has messages to take, no turn running, is not paused, its
 * project may run and its backend has room. Projects take turns round-robin;
 * within a project the most urgent input goes first.
 *
 * Nothing polls: the scheduler looks again when it is woken (a message was
 * sent, a turn finished, a slot came free, a project changed) and on one
 * timer for the next retry, lease, rate limit or idle timeout. A timer stands
 * still while the PC sleeps, so the clock is looked at again each minute.
 */
import type {
  EventType,
  OfficeEvent,
} from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Address } from '@svanschooten/ai-office-core/message';
import { BackendLimiters, Permit } from './backend-limiter';
import { BackendFault, BackendFaults } from './backend-faults';
import type { BackendWait, BackendWaits } from './backend-waits';
import type { RetryPolicy } from './model-call';
import type { BudgetService } from './budget-service';
import { TextRules } from './text-rules';
import { TurnInterrupted } from './interrupts';
import type { TurnAgent, TurnRunner } from './turn-runner';
import { turnSlot, type SandboxWaitReason, type TurnSlot } from './turn-slot';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** Why a running turn stands still. */
export type TurnWaitReason = SandboxWaitReason | 'capacity';

/** An agent as the scheduler sees it. */
export interface ScheduledAgent extends TurnAgent {
  /** The backend its turns call, if it calls one. */
  readonly backendId?: string | undefined;
  /** The model on it. */
  readonly modelId?: string | undefined;
  /** Its backend stopped being usable, or is again. */
  setBackendFault?(faulted: boolean): Promise<void>;
  /**
   * Run a turn holding a slot of its backend: model calls made by the turn
   * (and only by it) use that slot.
   */
  withPermit?<T>(permit: Permit | undefined, run: () => Promise<T>): Promise<T>;
  /** Its backend's settings changed. */
  refreshModel?(): void;
  /** Paused agents get no turns. */
  isPaused?(): Promise<boolean>;
  /** It has input but no slot (or got one, or lost the input). */
  setCapacityWait?(waiting: boolean): Promise<void>;
  /**
   * Its running turn stands still, for another `sandbox` of its project, for
   * `room` on this PC or for a slot (`capacity`), or works on.
   */
  setTurnWait?(reason: TurnWaitReason | undefined): Promise<void>;
  /** Called once it was idle for the configured time. */
  retire?(): Promise<void>;
}

/**
 * Whether a project's agents may run: `run`, `queued` (waiting for a team
 * slot) or `inactive` (paused, ended).
 */
export type Admission = 'run' | 'queued' | 'inactive';

export interface SchedulerOptions {
  /** Most turns running at once, over all agents. */
  maxParallelTurns?: number | undefined;
  limiters?: BackendLimiters | undefined;
  /** Backends that can't be used; their agents get no turns. */
  faults?: BackendFaults | undefined;
  /** Backends that can't be reached; their agents wait. */
  waits?: BackendWaits | undefined;
  /** Meters model calls and holds them to budgets. */
  budgets?: BudgetService | undefined;
  /** Which models may get a project's text; any without it. */
  textRules?: TextRules | undefined;
  /** How model calls are retried. */
  retry?: Partial<RetryPolicy> | undefined;
  /** Without it, every project may run. */
  admission?: ((projectId: string) => Admission) | undefined;
  /** Retire agents that did nothing for this long. */
  idleTimeoutMs?: number | undefined;
}

/** The longest a timer runs: one for longer is late by the time the PC slept. */
const LONGEST_TIMER_MS = 60_000;

const NO_RULES = new TextRules({
  project: () => ({}),
  backend: () => undefined,
});

/** Events after which something may have become runnable. */
const WAKING_EVENTS: ReadonlySet<EventType> = new Set([
  'message.sent',
  'turn.finished',
  'budget.warning',
  'budget.exceeded',
  'project.status_changed',
  'project.deleted',
  'worker.status_changed',
]);

/** Project states that stop turns already running. */
const STOPPING_STATES: ReadonlySet<string> = new Set(['paused', 'cancelled']);

/** Events can be heard from. */
export interface EventSource {
  subscribe(listener: (event: OfficeEvent) => void): () => void;
}

/** The slot of one running turn. */
interface SlotState {
  /** Waits, from their start until the turn has its slot back for them. */
  away: number;
  /** What it waits for now before a sandbox can start; the first is told. */
  sandbox: { reason: SandboxWaitReason }[];
  /** Tells the agent, one after the other; undefined if it never had to. */
  told: Promise<void> | undefined;
}

/** A running agent's state. */
interface Entry {
  agent: ScheduledAgent;
  runner: TurnRunner;
  /** The running turn. */
  running: Promise<void> | undefined;
  slot: SlotState | undefined;
  /** Stops the running turn. */
  abort: AbortController | undefined;
  /** When it last had something to do. */
  activeAt: number;
  waitingForCapacity: boolean;
  /** Whether it was told its backend can't be used. */
  faulted: boolean;
  /** It has input, but its backend can't be reached. */
  held: boolean;
  removed: boolean;
}

/** What the scheduler is doing, for status reports. */
export interface SchedulerSnapshot {
  maxParallelTurns: number | null;
  /** Agent addresses with a turn running. */
  running: string[];
  /** Those of them that stand still, without a slot. */
  standing: string[];
  /** Agent addresses with input, waiting for a slot or a queued project. */
  waiting: string[];
  /** Calls in flight per backend. */
  backends: Record<string, number>;
  /** Backends that can't be used, and why. */
  faults: BackendFault[];
  /** Backends that can't be reached, and are waited for. */
  unreachable: BackendWait[];
}

interface Candidate {
  entry: Entry;
  project: string;
  priority: number;
}

export class Scheduler {
  private readonly entries = new Map<string, Entry>();
  /** When each project last got a turn, as a running count. */
  private readonly served = new Map<string, number>();
  private serveCount = 0;
  private readonly limiters: BackendLimiters;
  /** How often each backend's config changed. */
  private readonly changes = new Map<string, number>();
  /** Backends that can't be used; their agents get no turns. */
  readonly faults: BackendFaults;
  /** Turns that want their slot back; they go before new ones. */
  private readonly rejoining: Array<{ slot: SlotState; go: () => void }> = [];
  private pumping: Promise<void> | undefined;
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;
  /** The office is stopping: no turn starts. */
  private draining = false;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(private options: SchedulerOptions = {}) {
    this.limiters = options.limiters ?? new BackendLimiters();
    this.faults = options.faults ?? new BackendFaults();
    this.unsubscribe.push(this.limiters.onRelease(() => this.wake()));
    options.waits?.onBack(() => this.wake());
  }

  /** The limiter every model call goes through. */
  get backends(): BackendLimiters {
    return this.limiters;
  }

  /** Backends that can't be reached. */
  get waits(): BackendWaits | undefined {
    return this.options.waits;
  }

  /** Which models may get a project's text. */
  get textRules(): TextRules {
    return this.options.textRules ?? NO_RULES;
  }

  /** Where model calls are metered, if anywhere. */
  get budgets(): BudgetService | undefined {
    return this.options.budgets;
  }

  /** How model calls are retried. */
  get retryPolicy(): Partial<RetryPolicy> {
    return this.options.retry ?? {};
  }

  /**
   * A backend was fixed: give its agents turns again. Returns whether it was
   * marked as unusable.
   */
  resumeBackend(backendId: string): boolean {
    const resumed = this.faults.clear(backendId);
    this.waits?.lookNow(backendId);
    this.wake();
    return resumed;
  }

  /** A backend's config changed: apply its limits and settings. */
  backendChanged(backendId: string): void {
    this.changes.set(backendId, this.changesOf(backendId) + 1);
    this.limiters.reconfigure(backendId);
    this.waits?.lookNow(backendId);
    for (const { agent } of this.entries.values()) {
      if (agent.backendId === backendId) agent.refreshModel?.();
    }
    this.wake();
  }

  /** Tells whether a backend changed since: its key may be another. */
  changesOf(backendId: string): number {
    return this.changes.get(backendId) ?? 0;
  }

  /** Apply changed settings. */
  configure(
    settings: Pick<
      SchedulerOptions,
      'maxParallelTurns' | 'retry' | 'idleTimeoutMs'
    >
  ): void {
    this.options = { ...this.options, ...settings };
    this.wake();
  }

  /** Look again when something relevant happens. */
  listen(events: EventSource): void {
    this.unsubscribe.push(
      events.subscribe(event => {
        // A project that was paused or cancelled stops working now
        if (
          event.type === 'project.status_changed' &&
          event.projectId !== undefined &&
          STOPPING_STATES.has(
            (event as OfficeEvent<'project.status_changed'>).data.to
          )
        ) {
          this.interruptProject(event.projectId, 'project stopped');
        }
        if (WAKING_EVENTS.has(event.type)) this.wake();
      })
    );
  }

  /**
   * Take on an agent: first put back what a previous run of it held, then
   * give it turns. Replaces an agent already registered at its address.
   */
  async add(agent: ScheduledAgent, runner: TurnRunner): Promise<void> {
    // The old turn must be done before `recover` puts back what it holds
    await this.remove(agent.address);
    await runner.recover(agent);
    const now = Date.now();
    this.entries.set(agent.address, {
      agent,
      runner,
      running: undefined,
      slot: undefined,
      abort: undefined,
      activeAt: now,
      waitingForCapacity: false,
      faulted: false,
      held: false,
      removed: false,
    });
    this.wake();
  }

  /**
   * Give an agent no more turns. Resolves when its running turn, if any, is
   * done; don't await it from inside that turn.
   */
  remove(
    address: string,
    agent: ScheduledAgent | undefined = this.entries.get(address)?.agent
  ): Promise<void> {
    const entry = this.entries.get(address);
    if (entry === undefined || entry.agent !== agent) return Promise.resolve();
    entry.removed = true;
    this.entries.delete(address);
    this.wake();
    return entry.running ?? Promise.resolve();
  }

  /**
   * Tell the running turn of `address`, if any, to stop. Resolves once it
   * has; don't await it from inside that turn.
   */
  interrupt(address: string, reason: string): Promise<void> {
    const entry = this.entries.get(address);
    if (entry?.running === undefined) return Promise.resolve();
    entry.abort?.abort(new TurnInterrupted(reason));
    return entry.running;
  }

  /** Stop the running turns of a project's agents. */
  private interruptProject(projectId: string, reason: string): void {
    for (const entry of this.entries.values()) {
      if (entry.agent.eventScope().projectId !== projectId) continue;
      void this.interrupt(entry.agent.address, reason);
    }
  }

  /**
   * Start no more turns, interrupt the running ones (their input waits) and
   * wait up to `graceMs` for them to wind down. Returns the agents whose
   * turn was still running then.
   */
  async drain(reason: string, graceMs: number): Promise<string[]> {
    this.draining = true;
    this.letRejoin();
    const running = Array.from(this.entries.values())
      .filter(e => e.running !== undefined)
      .map(e => this.interrupt(e.agent.address, reason));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled(running),
      new Promise(resolve => {
        timer = setTimeout(resolve, graceMs);
      }),
    ]);
    clearTimeout(timer);
    return this.snapshot().running;
  }

  /**
   * Start no new turns, and resolve once none runs. Unlike `drain`, the
   * running ones are not interrupted. `hurry` stops waiting early.
   */
  async quiesce(hurry?: Promise<unknown>): Promise<void> {
    this.draining = true;
    this.letRejoin();
    let hurried = false;
    void hurry?.then(() => (hurried = true));
    for (;;) {
      const running = Array.from(this.entries.values()).flatMap(e =>
        e.running === undefined ? [] : [e.running]
      );
      if (running.length === 0 || hurried) return;
      await Promise.race([
        Promise.allSettled(running),
        ...(hurry === undefined ? [] : [hurry]),
      ]);
    }
  }

  /** Give turns again after a `drain` or a `quiesce`. */
  accept(): void {
    this.draining = false;
    this.wake();
  }

  /** Something changed: start every turn that can start now. */
  wake(): void {
    if (this.closed || this.draining) return;
    if (this.pumping !== undefined) {
      this.again = true;
      return;
    }
    this.pumping = this.pump();
  }

  /** Whether somebody of a project has input for a backend that is away. */
  waitsForBackend(projectId: string): boolean {
    return Array.from(this.entries.values()).some(
      e => e.held && e.agent.eventScope().projectId === projectId
    );
  }

  /** Whether a turn of `address` is running. */
  isBusy(address: string): boolean {
    return this.entries.get(address)?.running !== undefined;
  }

  /**
   * Resolves once `address` has no turn running and nothing to take now.
   * Messages it can't get to (paused or queued) don't count.
   */
  async idle(address: string): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
    for (;;) {
      const entry = this.entries.get(address);
      if (entry === undefined || this.closed || this.draining) return;
      if (entry.running !== undefined) {
        await entry.running;
        continue;
      }
      if (this.pumping !== undefined) {
        await this.pumping;
        continue;
      }
      if (!(await this.isRunnable(entry))) return;
      if (!(await entry.runner.hasWork(entry.agent))) return;
      this.wake();
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }

  snapshot(): SchedulerSnapshot {
    const entries = Array.from(this.entries.values());
    return {
      maxParallelTurns: this.options.maxParallelTurns ?? null,
      running: entries
        .filter(e => e.running !== undefined)
        .map(e => e.agent.address),
      standing: entries
        .filter(e => e.running !== undefined && isAway(e))
        .map(e => e.agent.address),
      waiting: entries
        .filter(e => e.waitingForCapacity && e.running === undefined)
        .map(e => e.agent.address),
      backends: this.limiters.usage(),
      faults: this.faults.list(),
      unreachable: this.waits?.list() ?? [],
    };
  }

  /** Start no more turns. Running ones finish by themselves. */
  close(): void {
    this.closed = true;
    this.clearTimer();
    for (const unsubscribe of this.unsubscribe) unsubscribe();
    this.entries.clear();
    this.letRejoin();
  }

  private async isRunnable(entry: Entry): Promise<boolean> {
    if (entry.removed || !entry.agent.isRunning()) return false;
    if (this.admission(entry) !== 'run') return false;
    if (this.isFaulted(entry.agent)) return false;
    if ((await this.budgets?.blockedUntil()) !== undefined) return false;
    return (await entry.agent.isPaused?.()) !== true;
  }

  private admission(entry: Entry): Admission {
    const project = entry.agent.eventScope().projectId;
    return project === undefined
      ? 'run'
      : (this.options.admission?.(project) ?? 'run');
  }

  private isFaulted({ backendId, modelId }: ScheduledAgent): boolean {
    return (
      backendId !== undefined &&
      (this.faults.blocks(backendId, modelId) || this.isAway(backendId))
    );
  }

  private isAway(backendId: string | undefined): boolean {
    return backendId !== undefined && this.waits?.has(backendId) === true;
  }

  private async pump(): Promise<void> {
    // Let the caller finish: it may be about to change more
    await Promise.resolve();
    try {
      do {
        this.again = false;
        await this.dispatch();
      } while (this.again && !this.closed);
    } catch (error) {
      Logger.error('Scheduler failed', { error: errorMessage(error) });
    } finally {
      // In the same tick as the last check of `again`: no wake is lost
      this.pumping = undefined;
    }
  }

  /** One round: start what can start, and set the timer for what comes next. */
  private async dispatch(): Promise<void> {
    this.clearTimer();
    let next = Infinity;
    const later = (at: number) => {
      next = Math.min(next, at);
    };

    // Once a round, not once per agent: it adds up the day's usage
    const blockedUntil = await this.budgets?.blockedUntil();
    const idle = Array.from(this.entries.values()).filter(
      entry => entry.running === undefined
    );
    const withWork = await this.withWork(idle);
    const candidates: Candidate[] = [];
    for (const entry of idle) {
      if (this.closed) return;
      try {
        const candidate = await this.consider(
          entry,
          later,
          blockedUntil,
          withWork?.has(entry.agent.address) ?? true
        );
        if (candidate !== undefined) candidates.push(candidate);
      } catch (error) {
        Logger.error(`${entry.agent.label}: could not be scheduled`, {
          error: errorMessage(error),
        });
      }
    }

    this.letRejoin();
    while (candidates.length > 0 && !this.closed && !this.draining) {
      const candidate = this.takeNext(candidates);
      const { entry } = candidate;
      if (entry.removed || entry.running !== undefined) continue;
      const backend =
        entry.agent.backendId === undefined
          ? undefined
          : this.limiters.for(entry.agent.backendId);
      const full = !this.hasRoom();
      const permit = full ? undefined : backend?.tryAcquire();
      if (full || (backend !== undefined && !permit)) {
        // A release or a finished turn wakes us; rate limits need the timer
        if (backend !== undefined && backend.readyAt() > Date.now()) {
          later(backend.readyAt());
        }
        await this.markWaiting(entry, true);
        continue;
      }
      this.served.set(candidate.project, ++this.serveCount);
      this.start(entry, permit);
    }

    this.setTimer(next);
  }

  /**
   * The addresses of `entries` that may have work, with one query per runner
   * for the whole round. Undefined if that failed: then every agent is
   * looked at in full.
   */
  private async withWork(
    entries: readonly Entry[]
  ): Promise<Set<string> | undefined> {
    const byRunner = new Map<TurnRunner, Address[]>();
    for (const { agent, runner } of entries) {
      const addresses = byRunner.get(runner) ?? [];
      addresses.push(agent.address);
      byRunner.set(runner, addresses);
    }
    const found = new Set<string>();
    try {
      for (const [runner, addresses] of byRunner) {
        for (const address of await runner.withWork(addresses)) {
          found.add(address);
        }
      }
    } catch (error) {
      Logger.warn('Scheduler: could not look up who has work', {
        error: errorMessage(error),
      });
      return undefined;
    }
    return found;
  }

  /**
   * Whether `entry` wants a turn now, and when to look at it again. Without
   * `mayHaveWork` (no open message and no wait), its queue isn't read.
   */
  private async consider(
    entry: Entry,
    later: (at: number) => void,
    blockedUntil: Date | undefined,
    mayHaveWork = true
  ): Promise<Candidate | undefined> {
    const { agent, runner } = entry;
    entry.held = false;
    if (!agent.isRunning()) return undefined;
    const faulted = this.isFaulted(agent);
    // Told again while faulted: someone may have resumed it meanwhile
    if (faulted || faulted !== entry.faulted) {
      entry.faulted = faulted;
      await agent.setBackendFault?.(faulted);
    }
    if (faulted) {
      entry.waitingForCapacity = false;
      entry.held =
        mayHaveWork &&
        this.isAway(agent.backendId) &&
        this.admission(entry) === 'run' &&
        (await runner.peek(agent)) !== undefined;
      return undefined;
    }
    if ((await agent.isPaused?.()) === true) {
      entry.waitingForCapacity = false;
      return undefined;
    }
    const admission = this.admission(entry);
    if (admission === 'inactive' || !mayHaveWork) {
      // Nothing to take and nothing coming due: as an empty queue would be
      await this.markWaiting(entry, false);
      this.considerRetiring(entry, later);
      return undefined;
    }

    const now = new Date();
    const priority = await runner.peek(agent, now);
    if (priority === undefined) {
      await this.markWaiting(entry, false);
      // Anything due by now was seen; what comes due later gets the timer
      const due = await runner.nextDue(agent, now);
      if (due !== undefined) later(due.getTime());
      else this.considerRetiring(entry, later);
      return undefined;
    }
    entry.activeAt = now.getTime();
    if (blockedUntil !== undefined) {
      later(blockedUntil.getTime());
      await this.markWaiting(entry, false);
      return undefined;
    }
    if (admission === 'queued') {
      await this.markWaiting(entry, true);
      return undefined;
    }
    return {
      entry,
      project: agent.eventScope().projectId ?? '',
      priority,
    };
  }

  private considerRetiring(entry: Entry, later: (at: number) => void): void {
    const timeout = this.options.idleTimeoutMs;
    const retire = entry.agent.retire?.bind(entry.agent);
    if (timeout === undefined || retire === undefined) return;
    const at = entry.activeAt + timeout;
    if (at > Date.now()) {
      later(at);
      return;
    }
    // Asked again after another idle period, if it stays
    entry.activeAt = Date.now();
    later(entry.activeAt + timeout);
    retire().catch((error: unknown) => {
      Logger.error(`${entry.agent.label}: could not retire`, {
        error: errorMessage(error),
      });
    });
  }

  /**
   * The next candidate: of the project served longest ago, the most urgent,
   * then the agent that waited longest.
   */
  private takeNext(candidates: Candidate[]): Candidate {
    const turn = (c: Candidate) => this.served.get(c.project) ?? 0;
    let best = 0;
    for (let i = 1; i < candidates.length; i++) {
      const a = candidates[i]!;
      const b = candidates[best]!;
      const order =
        turn(a) - turn(b) ||
        b.priority - a.priority ||
        a.entry.activeAt - b.entry.activeAt;
      if (order < 0) best = i;
    }
    return candidates.splice(best, 1)[0]!;
  }

  private start(entry: Entry, permit: Permit | undefined): void {
    const { agent, runner } = entry;
    const abort = new AbortController();
    entry.abort = abort;
    const slot: SlotState = { away: 0, sandbox: [], told: undefined };
    entry.slot = slot;
    // Checked again just before the input is claimed: the project may have
    // been paused or queued, or the turn stopped, since it was considered
    const mayClaim = () =>
      !entry.removed &&
      !this.closed &&
      !this.draining &&
      !abort.signal.aborted &&
      this.admission(entry) === 'run';
    const turn = () => runner.run(agent, mayClaim, abort.signal);
    entry.running = (async () => {
      let ran = false;
      try {
        ran = await turnSlot.run(
          this.slotFor(entry, slot, permit),
          () => agent.withPermit?.(permit, turn) ?? turn()
        );
      } catch (error) {
        Logger.error(`${agent.label}: turn could not run`, {
          error: errorMessage(error),
        });
      } finally {
        // What an interrupted turn left behind tells nothing any more
        entry.slot = undefined;
        if (slot.told !== undefined) {
          await slot.told;
          await this.tellWait(agent, undefined);
        }
        // A turn sets the agent's state itself; without one, undo the wait
        if (ran) entry.waitingForCapacity = false;
        else await this.markWaiting(entry, false);
        entry.running = undefined;
        entry.activeAt = Date.now();
        permit?.release();
        this.letRejoin();
        // Without a turn there is nothing new to look at
        if (ran) this.wake();
      }
    })();
  }

  private hasRoom(): boolean {
    let active = 0;
    for (const entry of this.entries.values()) {
      if (entry.running !== undefined && !isAway(entry)) active++;
    }
    return active < (this.options.maxParallelTurns ?? Infinity);
  }

  /** Give turns their slot back while there is room, or once it is over. */
  private letRejoin(): void {
    while (
      this.rejoining.length > 0 &&
      (this.closed || this.draining || this.hasRoom())
    ) {
      const { slot, go } = this.rejoining.shift()!;
      slot.away--;
      go();
    }
  }

  /** The slot a turn holds, which it can leave to others while it waits. */
  private slotFor(
    entry: Entry,
    slot: SlotState,
    permit: Permit | undefined
  ): TurnSlot {
    const tell = (reason: TurnWaitReason | undefined) => {
      slot.told = (slot.told ?? Promise.resolve()).then(() =>
        entry.slot === slot ? this.tellWait(entry.agent, reason) : undefined
      );
    };
    const takeSlot = (signal: AbortSignal | undefined) =>
      new Promise<void>(resolve => {
        const wanted = {
          slot,
          go: () => {
            signal?.removeEventListener('abort', stop);
            resolve();
          },
        };
        const stop = () => {
          this.rejoining.splice(this.rejoining.indexOf(wanted), 1);
          slot.away--;
          resolve();
        };
        signal?.addEventListener('abort', stop, { once: true });
        this.rejoining.push(wanted);
        this.letRejoin();
      });

    return {
      waitForSandbox: (reason = 'sandbox') => {
        slot.away++;
        const wait = { reason };
        const change = (make: () => void) => {
          const before = slot.sandbox[0]?.reason;
          make();
          const now = slot.sandbox[0]?.reason;
          if (now !== before) tell(now);
        };
        change(() => slot.sandbox.push(wait));
        permit?.suspend();
        this.wake();
        let waiting = true;
        const over = () => {
          if (!waiting) return;
          waiting = false;
          change(() => slot.sandbox.splice(slot.sandbox.indexOf(wait), 1));
        };
        return {
          on: next => change(() => (wait.reason = next)),
          over,
          rejoin: async signal => {
            over();
            if (slot.away > 1 || signal?.aborted === true) {
              // The last of its waits takes the slot; a stopped turn needs none
              slot.away--;
            } else {
              if (this.rejoining.length > 0 || !this.hasRoom()) {
                tell('capacity');
              }
              await takeSlot(signal);
              // Not while another wait of the turn began meanwhile
              if (slot.away === 0 && permit?.tryResume() === false) {
                tell('capacity');
                // Stopped: the turn's next call says so
                await permit.resume(signal).catch(() => undefined);
              }
              tell(undefined);
            }
            await slot.told;
          },
        };
      },
    };
  }

  private async tellWait(
    agent: ScheduledAgent,
    reason: TurnWaitReason | undefined
  ): Promise<void> {
    try {
      await agent.setTurnWait?.(reason);
    } catch (error) {
      Logger.warn(`${agent.label}: could not record the wait of its turn`, {
        error: errorMessage(error),
      });
    }
  }

  private async markWaiting(entry: Entry, waiting: boolean): Promise<void> {
    if (entry.waitingForCapacity === waiting) return;
    entry.waitingForCapacity = waiting;
    try {
      await entry.agent.setCapacityWait?.(waiting);
    } catch (error) {
      Logger.warn(`${entry.agent.label}: could not record the wait`, {
        error: errorMessage(error),
      });
    }
  }

  private setTimer(at: number): void {
    this.clearTimer();
    if (this.closed || at === Infinity) return;
    const delay = Math.min(
      LONGEST_TIMER_MS,
      Math.max(10, at - Date.now() + 10)
    );
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.wake();
    }, delay);
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** Whether its running turn has left its slot to others. */
function isAway({ slot }: Entry): boolean {
  return slot !== undefined && slot.away > 0;
}
