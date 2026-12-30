import { fenced } from '@svanschooten/ai-office-core/checks';
import type {
  Address,
  Message,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import type { Database, Executor } from '../store/database';
import {
  MessageLeases,
  FailedMessage,
  isAsleep,
} from '../store/repositories/message-leases';
import { MessageRepository } from '../store/repositories/messages';
import { ConversationRepository } from '../store/repositories/conversations';
import { WaitRepository } from '../store/repositories/waits';
import {
  DeadMessageCause,
  EventSink,
  NO_EVENTS,
} from '@svanschooten/ai-office-core/events';
import { newId } from '@svanschooten/ai-office-core/ids';
import type { NotificationText } from '@svanschooten/ai-office-core/notifications';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { emitSafely } from './event-bus';
import { notifyUser, UserNotice } from './user-notices';
import {
  BackendAwayError,
  BackendUnavailableError,
  ModelCallError,
} from './model-errors';
import { INTERRUPTED, TurnInterrupted, isUrgent } from './interrupts';
import { BudgetExhaustedError } from './budget-service';
import { TextRuleError } from './text-rules';
import {
  effectivePriority,
  selectTurnInput,
  TurnSelection,
  TurnSelectionOptions,
} from './turn-input';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** Who an agent's events are attributed to. */
export interface EventScope {
  actor: string;
  workerId?: string | undefined;
  projectId?: string | undefined;
}

/** One turn's input. */
export interface Turn {
  id: string;
  /** The delegated work this turn does, if any. */
  task?: StoredMessage | undefined;
  /** Informs, replies and questions, oldest first. */
  mail: StoredMessage[];
  /** The questions this turn's replies answer, by id, where stored. */
  questions: Record<string, StoredMessage>;
  /** Aborted when the turn must stop: pause, terminate or a paused project. */
  signal?: AbortSignal | undefined;
  /**
   * Claim urgent messages that arrived since the turn began, up to
   * `maxUrgent` a turn. They become part of its mail.
   */
  urgent?: (() => Promise<StoredMessage[]>) | undefined;
}

/** A question the agent asked in a turn; the reply wakes it. */
export interface AskedQuestion {
  requestId: string;
  peer: Address;
}

/**
 * A message the agent can't handle, ever: retrying won't help, so it is
 * `dead` at once (and the user is told). With `messageId`, only that message
 * of the turn is; the others are retried as usual. An agent that handles
 * several messages in a turn reports such a message in `TurnResult.failed`
 * instead, so the others are not failed with it.
 */
export class UnhandledMessageError extends Error {
  constructor(
    message: string,
    readonly messageId?: string | undefined
  ) {
    super(message);
    this.name = 'UnhandledMessageError';
  }
}

/** What a turn needs could not be read, before its agent began. */
class StoreReadError extends Error {
  override name = 'StoreReadError';
}

/** Whether trying a message again after `error` is pointless. */
export function isPermanent(error: unknown): boolean {
  return (
    error instanceof UnhandledMessageError ||
    error instanceof TextRuleError ||
    (error instanceof ModelCallError && error.failure.kind === 'fatal')
  );
}

/**
 * Whose failure `error` is: a model call's, the store's, or the agent's own. A model
 * call's error may be wrapped, by a tool that made the call, say.
 */
export function failureCause(error: unknown): 'model' | 'agent' | 'store' {
  if (error instanceof StoreReadError) return 'store';
  for (let e = error, depth = 0; e != null && depth < 8; depth++) {
    if (e instanceof ModelCallError) return 'model';
    e = e instanceof Error ? e.cause : undefined;
  }
  return 'agent';
}

/** A failed message, with why, for when it is dead. */
type Failure = FailedMessage & { cause: DeadMessageCause };

/** Each of `failed`, with the same cause. */
function because(
  failed: readonly FailedMessage[],
  cause: DeadMessageCause
): Failure[] {
  return failed.map(f => ({ ...f, cause }));
}

/** Mail of a turn that waits without waking the agent. */
export interface AsleepInput {
  id: string;
  /** Whether this turn counts as one more that left it for later. */
  counted: boolean;
}

/** A message of a turn that failed while the rest of the turn went on. */
export interface FailedInput {
  id: string;
  error: string;
  /** Whose failure it was; the agent's unless said. */
  cause?: DeadMessageCause | undefined;
  /** Retrying won't help: `dead` at once. */
  permanent?: boolean | undefined;
  /** Not the message's fault: queued again without counting an attempt. */
  postponed?: boolean | undefined;
}

export interface TurnResult {
  /** It reached its limit on steps or tokens. */
  cutShort?: boolean | undefined;
  /**
   * The mail the agent dealt with. Mail it didn't is queued again. Leave it
   * out when the agent dealt with all of it.
   */
  handled?: readonly string[] | undefined;
  /**
   * Of the mail it didn't deal with, what must not start a turn again: it
   * comes along with the next turn that other input starts.
   */
  asleep?: readonly AsleepInput[] | undefined;
  /** For the user's inbox, saved with the acknowledgement. */
  notices?: readonly UserNotice[] | undefined;
  /**
   * Messages of this turn (the task or mail) that failed on their own. They
   * are retried, or dead at once when `permanent`; the rest of the turn is
   * committed as usual.
   */
  failed?: readonly FailedInput[] | undefined;
  /**
   * Questions asked in this turn. The turn's task is parked until every one
   * is answered or times out, then it runs again with the replies.
   */
  asked?: readonly AskedQuestion[] | undefined;
  /** Conversation entries to save with the acknowledgement. */
  conversation?:
    | {
        workerId: string;
        /** The thread the entries belong to; defaults to `main`. */
        threadId?: string | undefined;
        entries: readonly {
          role: string;
          content: string;
          /** Kept beside the content, such as what the turn did. */
          metadata?: unknown;
        }[];
      }
    | undefined;
}

/** An agent that runs turns. */
export interface TurnAgent {
  /** The address its messages are sent to. */
  readonly address: Address;
  /** For logs. */
  readonly label: string;
  eventScope(): EventScope;
  /** Whether it can run a turn now. */
  isRunning(): boolean;
  /** Messages it handles itself, outside turns (a reply it is waiting for). */
  accepts?(message: StoredMessage): boolean;
  runTurn(turn: Turn): Promise<TurnResult | void>;
  /** Called once a turn is committed (or has failed). */
  afterTurn?(turn: Turn): Promise<void>;
}

export interface TurnOptions extends TurnSelectionOptions {
  /** How long a lease lasts; it is renewed while the turn runs. */
  leaseMs: number;
  /** A message that failed this often is `dead`. */
  maxAttempts: number;
  /** First retry delay; it doubles with each attempt, up to `backoffMaxMs`. */
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** How long an asker waits for a reply before it is woken anyway. */
  replyTimeoutMs: number;
  /** Most urgent messages added to a running turn. */
  maxUrgent: number;
}

const DEFAULT_TURN_OPTIONS: TurnOptions = {
  mailBatch: 10,
  mailTokens: 4000,
  agingPerMinute: 1,
  leaseMs: 120_000,
  maxAttempts: 5,
  backoffBaseMs: 5_000,
  backoffMaxMs: 300_000,
  replyTimeoutMs: 600_000,
  maxUrgent: 3,
};

/** Turn options from the `turns` config section; unset keys keep defaults. */
export function turnOptions(
  config:
    | {
        lease_seconds?: number | undefined;
        max_attempts?: number | undefined;
        mail_batch?: number | undefined;
        mail_tokens?: number | undefined;
        aging_per_minute?: number | undefined;
        backoff_base_ms?: number | undefined;
        backoff_max_ms?: number | undefined;
        reply_timeout_seconds?: number | undefined;
        max_urgent_per_turn?: number | undefined;
      }
    | undefined
): TurnOptions {
  const c = config ?? {};
  const d = DEFAULT_TURN_OPTIONS;
  return {
    leaseMs: c.lease_seconds === undefined ? d.leaseMs : c.lease_seconds * 1000,
    maxAttempts: c.max_attempts ?? d.maxAttempts,
    mailBatch: c.mail_batch ?? d.mailBatch,
    mailTokens: c.mail_tokens ?? d.mailTokens,
    agingPerMinute: c.aging_per_minute ?? d.agingPerMinute,
    backoffBaseMs: c.backoff_base_ms ?? d.backoffBaseMs,
    backoffMaxMs: c.backoff_max_ms ?? d.backoffMaxMs,
    replyTimeoutMs:
      c.reply_timeout_seconds === undefined
        ? d.replyTimeoutMs
        : c.reply_timeout_seconds * 1000,
    maxUrgent: c.max_urgent_per_turn ?? d.maxUrgent,
  };
}

/** The delay before attempt `attempts + 1`, with jitter (50–100%). */
export function backoff(
  attempts: number,
  options: Pick<TurnOptions, 'backoffBaseMs' | 'backoffMaxMs'>,
  random: () => number = Math.random
): number {
  const exp = options.backoffBaseMs * 2 ** Math.max(0, attempts - 1);
  const capped = Math.min(options.backoffMaxMs, exp);
  return Math.round(capped * (0.5 + random() * 0.5));
}

export interface TurnRunnerDeps {
  database: Database;
  events?: EventSink | undefined;
  options?: Partial<TurnOptions> | undefined;
}

/**
 * Runs an agent's turns. A turn claims its input from the message store with
 * a lease, runs the agent, and commits: it acknowledges each message by id,
 * saves the conversation and defers unhandled mail, in one transaction. If
 * the turn fails, each of its messages is retried with backoff, and is
 * `dead` after `maxAttempts`, with a notice in the user's inbox.
 *
 * Delivery is at least once. A turn that fails, or whose commit can't be
 * stored, runs again, and what it did before it failed (messages sent, files
 * written) is not undone. The retried input says so (`attempts`,
 * `lastError`), so the agent can check what was done before redoing it.
 */
export class TurnRunner {
  options: TurnOptions;
  private readonly events: EventSink;

  constructor(private readonly deps: TurnRunnerDeps) {
    this.options = { ...DEFAULT_TURN_OPTIONS, ...deps.options };
    this.events = deps.events ?? NO_EVENTS;
  }

  /** Follow changed `turns` settings; a lease already given keeps its time. */
  configure(options: Partial<TurnOptions> | undefined): void {
    this.options = { ...DEFAULT_TURN_OPTIONS, ...options };
  }

  /**
   * Run one turn for `agent`. Returns false when there was nothing to do.
   * Never throws for a failing turn: its messages are retried.
   */
  run(
    agent: TurnAgent,
    mayClaim: () => boolean = () => true,
    signal?: AbortSignal
  ): Promise<boolean> {
    // The scheduler may start it from inside another agent's turn: nothing
    // logged for this one, also when it fails, carries that turn's fields
    return Logger.child({}, () => this.runTurn(agent, mayClaim, signal), {
      fresh: true,
    });
  }

  private async runTurn(
    agent: TurnAgent,
    mayClaim: () => boolean,
    signal: AbortSignal | undefined
  ): Promise<boolean> {
    const now = new Date();
    const selection = await this.prepare(agent, now);
    const leases = new MessageLeases(this.deps.database);
    const wanted = [
      ...(selection.task ? [selection.task.id] : []),
      ...selection.mail.map(m => m.id),
    ];
    if (wanted.length === 0 || !mayClaim()) return false;

    const turnId = newId();
    const claimed = await leases.claim(
      agent.address,
      wanted,
      turnId,
      this.leaseUntil(),
      now
    );
    // Taken or cancelled meanwhile; whatever changed it wakes the loop again
    if (claimed.length === 0) return false;
    const ids = new Set(claimed.map(m => m.id));
    const turn: Turn = {
      id: turnId,
      task:
        selection.task && ids.has(selection.task.id)
          ? claimed.find(m => m.id === selection.task!.id)
          : undefined,
      mail: claimed.filter(m => m.lane !== 'task'),
      questions: {},
      signal,
    };
    let injected = 0;
    turn.urgent = async () => {
      try {
        const claimedNow = await this.claimUrgent(
          agent,
          turn,
          this.options.maxUrgent - injected
        );
        injected += claimedNow.length;
        return claimedNow;
      } catch (error) {
        // It waits for the next step, or the next turn: no reason to lose
        // the work of this one
        Logger.warn(`${agent.label}: could not take urgent mail`, {
          turnId,
          error: errorMessage(error),
        });
        return [];
      }
    };

    const scope = agent.eventScope();
    const first = turn.task ?? turn.mail[0]!;
    const turnData = {
      turnId,
      messageId: first.id,
      messageType: turn.task ? 'task' : 'mail',
      messageIds: claimed.map(m => m.id),
    };
    this.emit({ type: 'turn.started', ...scope, data: turnData });
    Logger.debug(`${agent.label} starts a turn`, turnData);

    const started = Date.now();
    const renewal = setInterval(
      () => {
        leases.renew(turnId, this.leaseUntil()).catch((error: unknown) => {
          Logger.warn(`${agent.label}: could not renew lease`, {
            turnId,
            error: errorMessage(error),
          });
        });
      },
      Math.max(1_000, Math.floor(this.options.leaseMs / 3))
    );
    renewal.unref?.();

    let result: TurnResult | undefined;
    const finished = (error?: string) =>
      this.emit({
        type: 'turn.finished',
        ...scope,
        data: {
          ...turnData,
          ok: error === undefined,
          durationMs: Date.now() - started,
          ...(error === undefined ? {} : { error }),
          ...(result?.cutShort === true ? { cutShort: true } : {}),
        },
      });
    try {
      await this.addQuestions(turn, turn.mail);
      // Everything logged during the turn says whose it is
      const ran = await Logger.child(
        {
          actor: scope.actor,
          workerId: scope.workerId,
          projectId: first.projectId ?? scope.projectId,
          turnId,
        },
        () => agent.runTurn(turn)
      );
      result = ran ?? undefined;
    } catch (error) {
      clearInterval(renewal);
      if (
        signal?.aborted === true ||
        error instanceof TurnInterrupted ||
        error instanceof BudgetExhaustedError ||
        error instanceof TextRuleError ||
        error instanceof BackendAwayError
      ) {
        // Stopped part way: the next turn is told to check what was done
        await this.postponeTurn(agent, turn, INTERRUPTED);
      } else if (error instanceof BackendUnavailableError) {
        await this.postponeTurn(agent, turn);
      } else {
        await this.failTurn(
          agent,
          turn,
          errorMessage(error),
          failureCause(error),
          !isPermanent(error)
            ? undefined
            : error instanceof UnhandledMessageError
              ? (error.messageId ?? 'all')
              : 'all'
        );
      }
      await this.after(agent, turn);
      finished(errorMessage(error));
      return true;
    }
    clearInterval(renewal);

    let unsaved: string | undefined;
    try {
      await this.commitWithRetry(agent, turn, result ?? {});
    } catch (error) {
      unsaved = `the turn could not be saved: ${errorMessage(error)}`;
      await this.failTurn(agent, turn, unsaved, 'store');
    }
    await this.after(agent, turn);
    finished(unsaved);
    return true;
  }

  private async after(agent: TurnAgent, turn: Turn): Promise<void> {
    try {
      await agent.afterTurn?.(turn);
    } catch (error) {
      Logger.warn(`${agent.label}: after-turn step failed`, {
        turnId: turn.id,
        error: errorMessage(error),
      });
    }
  }

  /**
   * The priority of the most urgent message a turn of `agent` could take
   * now, or undefined when there is none. Only a look: the turn itself
   * chooses its input again.
   */
  async peek(agent: TurnAgent, now = new Date()): Promise<number | undefined> {
    const { task, mail } = await this.look(agent, now);
    const input = [...(task ? [task] : []), ...mail].filter(m => !isAsleep(m));
    if (input.length === 0) return undefined;
    return Math.max(
      ...input.map(m => effectivePriority(m, now, this.options.agingPerMinute))
    );
  }

  /** What `prepare` chooses, without waiting for the database if it can. */
  private async look(agent: TurnAgent, now: Date): Promise<TurnSelection> {
    const { reads } = this.deps.database;
    const leases = new MessageLeases(reads);
    if (
      (await leases.anyExpired(agent.address, now)) ||
      (await new WaitRepository(reads).anyOver(agent.address, now))
    ) {
      return this.prepare(agent, now);
    }
    return this.select(agent, leases, now);
  }

  private async select(
    agent: TurnAgent,
    leases: MessageLeases,
    now: Date
  ): Promise<TurnSelection> {
    return selectTurnInput(
      await leases.open(agent.address),
      now,
      this.options,
      m => agent.accepts?.(m) ?? true
    );
  }

  /**
   * Put back what ran out its lease, free parked tasks, and choose the next
   * turn's input.
   */
  private async prepare(agent: TurnAgent, now: Date): Promise<TurnSelection> {
    await this.expire(agent, now);
    // A reply that arrived, or a wait that timed out, frees a parked task.
    // Most agents wait for nothing: don't take the write lock for them
    const waits = await new WaitRepository(this.deps.database).list(
      agent.address
    );
    if (waits.length > 0) {
      await this.deps.database.transaction(tx =>
        new WaitRepository(tx).settle(agent.address, now)
      );
    }
    return this.select(agent, new MessageLeases(this.deps.database), now);
  }

  /**
   * Put back the messages of `agent` that a previous run of this process
   * held: call it once, when the agent starts.
   */
  async recover(agent: TurnAgent): Promise<void> {
    const released = await new MessageLeases(this.deps.database).recover(
      agent.address,
      this.options.maxAttempts,
      attempts => this.retryAt(attempts)
    );
    await this.reportDead(agent, because(released, 'lease'));
    // A task parked for a wait that no longer exists would never run
    const unparked = await new WaitRepository(this.deps.database).unparkOrphans(
      agent.address
    );
    if (unparked > 0) {
      Logger.warn(
        `${agent.label}: requeued ${unparked} orphaned parked task(s)`
      );
    }
  }

  /**
   * When `agent` next has something to do on a timer, if ever: the first
   * retry due or lease running out after `after`.
   */
  nextDue(agent: TurnAgent, after: Date): Promise<Date | undefined> {
    return new MessageLeases(this.deps.database.reads).nextDue(
      agent.address,
      after
    );
  }

  /**
   * Which of `addresses` may have work or a timer: the others need no
   * `peek` or `nextDue` this round.
   */
  withWork(addresses: readonly Address[]): Promise<Set<Address>> {
    return new MessageLeases(this.deps.database.reads).withWork(addresses);
  }

  /** Whether `agent` has messages a turn could take now. */
  async hasWork(agent: TurnAgent): Promise<boolean> {
    const selection = await this.select(
      agent,
      new MessageLeases(this.deps.database),
      new Date()
    );
    return selection.task !== undefined || selection.mail.length > 0;
  }

  private async expire(agent: TurnAgent, now: Date): Promise<void> {
    const released = await new MessageLeases(this.deps.database).expire(
      agent.address,
      now,
      this.options.maxAttempts,
      attempts => this.retryAt(attempts)
    );
    await this.reportDead(agent, because(released, 'lease'));
  }

  /**
   * Commit, trying again a few times: a turn whose commit is lost runs
   * again, with all its side effects. Throws when it stays lost.
   */
  private async commitWithRetry(
    agent: TurnAgent,
    turn: Turn,
    result: TurnResult
  ): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.commit(agent, turn, result);
        return;
      } catch (error) {
        if (attempt >= COMMIT_ATTEMPTS) throw error;
        Logger.warn(`${agent.label}: commit failed, trying again`, {
          turnId: turn.id,
          attempt,
          error: errorMessage(error),
        });
        await new Promise(resolve => setTimeout(resolve, 100 * attempt));
      }
    }
  }

  private async commit(
    agent: TurnAgent,
    turn: Turn,
    result: TurnResult
  ): Promise<void> {
    const failedInput = new Map(
      (result.failed ?? []).map(f => [f.id, f] as const)
    );
    const mailIds = turn.mail.map(m => m.id).filter(id => !failedInput.has(id));
    const handled =
      result.handled === undefined
        ? mailIds
        : mailIds.filter(id => result.handled!.includes(id));
    const unhandled = mailIds.filter(id => !handled.includes(id));
    const asleep = (result.asleep ?? []).filter(a => unhandled.includes(a.id));
    const deferred = unhandled.filter(id => !asleep.some(a => a.id === id));
    const task =
      turn.task !== undefined && !failedInput.has(turn.task.id)
        ? turn.task
        : undefined;
    const asked = result.asked ?? [];
    const park = task !== undefined && asked.length > 0;
    const done = [...(task && !park ? [task.id] : []), ...handled];

    let told: Message[] = [];
    const released = await this.deps.database.transaction(async tx => {
      const leases = new MessageLeases(tx);
      const messages = new MessageRepository(tx);
      told = [];
      messages.onNotice = message => told.push(message);
      await leases.ack(turn.id, done);
      if (park) await leases.park(turn.id, turn.task!.id);
      await this.recordWaits(tx, agent, turn, asked);
      for (const { id, counted } of asleep) {
        await leases.sleep(turn.id, [id], counted);
      }
      await leases.defer(turn.id, deferred, deferrals =>
        this.retryAt(deferrals)
      );
      for (const notice of result.notices ?? []) {
        await notifyUser(messages, notice);
      }
      const failed: Failure[] = [];
      for (const input of failedInput.values()) {
        if (input.postponed === true) {
          await leases.release(turn.id, [input.id]);
          continue;
        }
        const result = await leases.fail(
          turn.id,
          [input.id],
          input.error,
          input.permanent === true ? 0 : this.options.maxAttempts,
          attempts => this.retryAt(attempts)
        );
        failed.push(...because(result, input.cause ?? 'agent'));
      }
      if (result.conversation !== undefined) {
        const conversations = new ConversationRepository(tx);
        for (const entry of result.conversation.entries) {
          await conversations.append(
            result.conversation.workerId,
            entry.role,
            entry.content,
            entry.metadata,
            result.conversation.threadId
          );
        }
      }
      await this.noticeDead(tx, agent, failed);
      return failed;
    });
    for (const { id, from, projectId, subject } of told) {
      this.emit({
        type: 'inbox.added',
        actor: from,
        projectId,
        data: { messageId: id, subject },
      });
    }
    this.emitDead(released);
  }

  /**
   * Each question gets a wait and a timeout message that wakes the agent at
   * the deadline if no reply came.
   */
  private async recordWaits(
    tx: Executor,
    agent: TurnAgent,
    turn: Turn,
    asked: readonly AskedQuestion[]
  ): Promise<void> {
    const messages = new MessageRepository(tx);
    const waits = new WaitRepository(tx);
    const now = new Date();
    const deadline = new Date(now.getTime() + this.options.replyTimeoutMs);
    const minutes = Math.round(this.options.replyTimeoutMs / 60_000);
    for (const question of asked) {
      const timeoutId = newId();
      await messages.insert(
        {
          id: timeoutId,
          from: agent.address,
          to: agent.address,
          intent: 'notification',
          lane: 'mail',
          subject: `No reply from ${question.peer}`,
          markdown:
            `No reply from ${question.peer} after ${minutes} minutes to your ` +
            `question ${question.requestId}. Decide whether to ask again, ask ` +
            'someone else, or carry on without the answer.',
          createdAt: now.toISOString(),
          // Its own thread: the reply (thread of the question) must not wait
          // behind it
          threadId: timeoutId,
          projectId: turn.task?.projectId,
          metadata: { waitFor: question.requestId },
        },
        { deliveredAt: now.toISOString(), availableAt: deadline.toISOString() }
      );
      await waits.add({
        requestId: question.requestId,
        agent: agent.address,
        peer: question.peer,
        taskId: turn.task?.id,
        timeoutId,
        deadline: deadline.toISOString(),
        createdAt: now.toISOString(),
      });
    }
  }

  private async failTurn(
    agent: TurnAgent,
    turn: Turn,
    error: string,
    cause: DeadMessageCause,
    /** The message that can never be handled, or `all` of them. */
    permanent?: string | undefined
  ): Promise<void> {
    Logger.error(`${agent.label}: turn failed`, { turnId: turn.id, error });
    const ids = [
      ...(turn.task ? [turn.task.id] : []),
      ...turn.mail.map(m => m.id),
    ];
    const isPermanent = (id: string) => permanent === 'all' || permanent === id;
    try {
      const failed = await this.deps.database.transaction(async tx => {
        const leases = new MessageLeases(tx);
        const result = [
          ...(await leases.fail(
            turn.id,
            ids.filter(id => !isPermanent(id)),
            error,
            this.options.maxAttempts,
            attempts => this.retryAt(attempts)
          )),
          ...(await leases.fail(
            turn.id,
            ids.filter(isPermanent),
            error,
            0,
            attempts => this.retryAt(attempts)
          )),
        ];
        await this.noticeDead(tx, agent, result);
        return because(result, cause);
      });
      this.emitDead(failed);
    } catch (storeError) {
      // The lease runs out and the messages come back, counted as failed
      Logger.error(`${agent.label}: could not record failed turn`, {
        turnId: turn.id,
        error: errorMessage(storeError),
      });
    }
  }

  /** The questions that these replies answer, where stored. */
  private async addQuestions(
    turn: Turn,
    mail: readonly StoredMessage[]
  ): Promise<void> {
    const messages = new MessageRepository(this.deps.database);
    for (const { replyTo } of mail) {
      if (replyTo === undefined) continue;
      const question = await messages.get(replyTo).catch((error: unknown) => {
        throw new StoreReadError(errorMessage(error), { cause: error });
      });
      if (question !== undefined) turn.questions[question.id] = question;
    }
  }

  private async claimUrgent(
    agent: TurnAgent,
    turn: Turn,
    room: number
  ): Promise<StoredMessage[]> {
    if (room <= 0 || turn.signal?.aborted === true) return [];
    const leases = new MessageLeases(this.deps.database);
    const now = new Date();
    const wanted = (await leases.open(agent.address))
      .filter(
        m =>
          m.status === 'pending' &&
          new Date(m.availableAt).getTime() <= now.getTime() &&
          isUrgent(m) &&
          (agent.accepts?.(m) ?? true)
      )
      .slice(0, room);
    // First, as what is claimed must reach the agent
    await this.addQuestions(turn, wanted);
    const claimed = await leases.claim(
      agent.address,
      wanted.map(m => m.id),
      turn.id,
      this.leaseUntil(),
      now
    );
    turn.mail.push(...claimed);
    return claimed;
  }

  /** The input waits for a later turn, with no attempt spent. */
  private async postponeTurn(
    agent: TurnAgent,
    turn: Turn,
    note?: string
  ): Promise<void> {
    const ids = [
      ...(turn.task ? [turn.task.id] : []),
      ...turn.mail.map(m => m.id),
    ];
    try {
      await new MessageLeases(this.deps.database).release(turn.id, ids, note);
    } catch (error) {
      // The lease runs out and the messages come back
      Logger.error(`${agent.label}: could not put a turn aside`, {
        turnId: turn.id,
        error: errorMessage(error),
      });
    }
  }

  private async reportDead(
    agent: TurnAgent,
    released: Failure[]
  ): Promise<void> {
    if (!released.some(r => r.dead)) return;
    await this.deps.database.transaction(tx =>
      this.noticeDead(tx, agent, released)
    );
    this.emitDead(released);
  }

  /** Tell the user about each message that is dead now. */
  private async noticeDead(
    tx: Executor,
    agent: TurnAgent,
    failed: FailedMessage[]
  ): Promise<void> {
    const repo = new MessageRepository(tx);
    for (const { message: m, dead } of failed) {
      if (!dead) continue;
      const now = new Date().toISOString();
      await repo.insert(
        {
          id: newId(),
          from: agent.address,
          to: 'user',
          intent: 'notification',
          subject: `Undeliverable: ${m.subject}`,
          markdown:
            `${agent.label} gave up on message ${m.id} from ${m.from} ` +
            `after ${m.attempts} attempts.\n\nLast error:\n\n${fenced(m.lastError ?? 'unknown')}`,
          createdAt: now,
          threadId: m.threadId,
          projectId: m.projectId,
          metadata: {
            deadMessageId: m.id,
            notify: {
              kind: 'problems',
              text: `${agent.label} could not deal with a message`,
            } satisfies NotificationText,
          },
        },
        { deliveredAt: now }
      );
    }
  }

  private emitDead(failed: readonly Failure[]): void {
    for (const { message: m, dead, cause } of failed) {
      if (!dead) continue;
      this.emit({
        type: 'message.failed',
        actor: m.to,
        projectId: m.projectId,
        data: {
          messageId: m.id,
          from: m.from,
          to: m.to,
          intent: m.intent,
          subject: m.subject,
          reason: `dead after ${m.attempts} attempts: ${m.lastError ?? ''}`,
          dead: true,
          cause,
        },
      });
    }
  }

  private emit(event: Parameters<EventSink['emit']>[0]): void {
    emitSafely(this.events, event);
  }

  private leaseUntil(): Date {
    return new Date(Date.now() + this.options.leaseMs);
  }

  private retryAt(attempts: number): Date {
    return new Date(Date.now() + backoff(attempts, this.options));
  }
}

/** How often a turn's commit is tried before the turn counts as failed. */
const COMMIT_ATTEMPTS = 3;
