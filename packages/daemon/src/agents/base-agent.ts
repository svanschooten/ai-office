import { AsyncLocalStorage } from 'node:async_hooks';
import type { Address } from '@svanschooten/ai-office-core/message';
import { Agent, type ToolsInput } from '@mastra/core/agent';
import { ImageMessages } from './image-messages';
import { clearedByAnthropic, LookupFilter } from './lookup-filter';

type JSONValue =
  null | string | number | boolean | JSONValue[] | { [key: string]: JSONValue };
import type {
  ModelResolver,
  ResolvedModel,
} from '../runtime/backends/backend-service';
import type { RequestTokens } from '../store/repositories/usage';
import { emitSafely } from '../runtime/event-bus';
import { EventSink, NO_EVENTS } from '@svanschooten/ai-office-core/events';
import {
  EventScope,
  Turn,
  TurnOptions,
  TurnResult,
  TurnRunner,
} from '../runtime/turn-runner';
import { Scheduler, ScheduledAgent } from '../runtime/scheduler';
import type { CallReport, Permit } from '../runtime/backend-limiter';
import { DEFAULT_CALL_TIMEOUT_MS, runModelCall } from '../runtime/model-call';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import {
  BackendError,
  UnprocessableError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';

export type { EventScope } from '../runtime/turn-runner';

/** What a Mastra agent is built from. */
export interface AgentSetup {
  id: string;
  name: string;
  instructions: string;
  model: {
    backend: string;
    id: string;
  };
  tools?: ToolsInput;
}

/** Counts what the steps of one agent loop used, as they finish. */
export class CallMeter {
  /** Pass to the model call as `abortSignal`. */
  constructor(readonly signal?: AbortSignal) {}

  /** What each request used: one with much input may cost more. */
  readonly requests: Record<keyof RequestTokens, number>[] = [];

  /** Pass to the model call as `onStepFinish`. */
  readonly onStepFinish = (step: unknown): void => {
    const usage = usageOf(step);
    this.requests.push({
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      cachedTokens: usage.cachedTokens ?? 0,
      cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    });
  };

  get steps(): number {
    return this.requests.length;
  }

  get tokens(): number {
    return this.sum('inputTokens') + this.sum('outputTokens');
  }

  get usage() {
    return {
      inputTokens: this.sum('inputTokens'),
      outputTokens: this.sum('outputTokens'),
      cachedTokens: this.sum('cachedTokens'),
      cacheWriteTokens: this.sum('cacheWriteTokens'),
    };
  }

  private sum(what: keyof RequestTokens): number {
    return this.requests.reduce((all, request) => all + request[what], 0);
  }
}

interface CallContext {
  model: { backend: string; id: string };
  projectId: string | undefined;
  /** More projects whose text is in the call. */
  reads: () => readonly string[];
  turnId: string | undefined;
  enforceBudget: boolean | undefined;
}

/** The model for a step, where it isn't the one the call began with. */
export type StepModel = { model: ResolvedModel['modelConfig'] } | undefined;

/** Before each request of a model call. */
export type BeforeStep = (step: { stepNumber: number }) => Promise<StepModel>;

/** The attempt at a model call that is running. */
interface RunningCall {
  /** Asked again before each request. */
  check: () => Promise<void>;
  model: { backend: string; id: string };
  /** `changesOf` its backend when its model was last set up. */
  changes: number;
  changed: StepModel;
}

export interface ModelCallOptions<T> {
  model?: { backend: string; id: string } | undefined;
  background?: boolean | undefined;
  /** The project the call counts against; the agent's own by default. */
  projectId?: string | undefined;
  /** False when the caller acts on the budget itself, later. */
  enforceBudget?: boolean | undefined;
  /** What is wrong with an answer, so it is asked for again. */
  validate?: ((result: T) => string | undefined) | undefined;
  /** Whether a failed call may be made again. */
  mayRetry?: (() => boolean) | undefined;
}

/**
 * Mastra retries failed requests by itself; `runModelCall` does that here, so
 * its retry processor is replaced by one that never retries.
 */
export const NO_PROVIDER_RETRIES = {
  errorProcessors: [
    {
      id: 'stream-error-retry-processor' as const,
      processAPIError: async () => undefined,
    },
  ],
};

/**
 * Base class for agents. An agent works in turns: the turn runner claims its
 * input from the message store and calls `runTurn`, one turn at a time.
 */
export abstract class BaseAgent implements ScheduledAgent {
  protected mastraAgent: Agent | null = null;
  protected backendType: string | null = null;
  /**
   * Whether a turn may only add to what it sent: Anthropic's models refuse
   * their own earlier thinking once the tools or a message before it changed.
   */
  protected appendOnly = false;
  /** What changes a prompt before it is sent; a call's own replace these. */
  protected promptFilters: LookupFilter[] = [];
  /** Moves images out of tool results, where the backend needs that. */
  protected imageMessages: ImageMessages[] = [];
  private model: { backend: string; id: string } | null = null;
  private runner: TurnRunner | null = null;
  /** Turns running now, at most one. */
  private turnsRunning = 0;
  /** A model to call from the next turn on. */
  private nextModel: { backend: string; id: string } | null = null;
  /** The slot the running turn holds, seen only by that turn's calls. */
  private readonly turnPermit = new AsyncLocalStorage<Permit | undefined>();
  /** The slot of the model call in progress, for its later steps. */
  private readonly callPermit = new AsyncLocalStorage<Permit>();
  private readonly runningCall = new AsyncLocalStorage<RunningCall>();
  private setup: AgentSetup | null = null;
  /** The turn being run, for usage records. */
  protected turnId: string | undefined;
  /** Aborted when the running turn must stop. */
  protected turnSignal: AbortSignal | undefined;

  constructor(
    protected readonly models: ModelResolver,
    protected readonly events: EventSink = NO_EVENTS,
    /** Who gives this agent its turns; its own when it runs alone. */
    protected readonly scheduler: Scheduler = new Scheduler()
  ) {}

  /** The deadline of the turn's model call, while one runs. */
  private callDeadline: CallDeadline | undefined;

  /** The backend the agent's turns call. */
  get backendId(): string | undefined {
    return this.model?.backend;
  }

  /** The model on that backend. */
  get modelId(): string | undefined {
    return this.model?.id;
  }

  /** A backend that works again may have new settings: pick them up. */
  async setBackendFault(faulted: boolean): Promise<void> {
    if (!faulted) this.refreshModel();
  }

  /** Set the model up again from the backend's current settings. */
  refreshModel(): void {
    if (this.setup === null) return;
    try {
      this.setupMastraAgent(this.setup);
    } catch (error) {
      // A removed backend: the next call fails and says so
      Logger.warn(`${this.label}: could not set up its model again`, {
        error: errorMessage(error),
      });
    }
  }

  withPermit<T>(permit: Permit | undefined, run: () => Promise<T>): Promise<T> {
    this.turnsRunning++;
    return this.turnPermit.run(permit, run).finally(() => {
      this.turnsRunning--;
      this.applyNextModel();
    });
  }

  /**
   * Throws when the agent could not call `model`, e.g. an unknown backend or
   * one without its API key. Check before saving a move.
   */
  checkModel(model: { backend: string; id: string }): void {
    try {
      this.models(model.backend, model.id);
    } catch (error) {
      // The request asks for what can't be set up: not a fault of ours
      if (error instanceof BackendError) {
        throw new UnprocessableError(
          `Cannot call ${model.id} on ${model.backend}: ${error.message}`
        );
      }
      throw error;
    }
  }

  /**
   * Call another backend and model from the next turn on. A running turn
   * finishes on the one it started with, in the slot it holds.
   */
  protected moveModel(model: { backend: string; id: string }): void {
    this.checkModel(model);
    this.nextModel = { ...model };
    this.applyNextModel();
  }

  /** The model was moved; set up what depends on it. */
  protected modelMoved(): void {}

  private applyNextModel(): void {
    const next = this.nextModel;
    if (next === null || this.turnsRunning > 0) return;
    this.nextModel = null;
    if (this.setup !== null) {
      const previous = this.setup;
      try {
        this.setupMastraAgent({ ...previous, model: next });
      } catch (error) {
        // The backend changed since the move was checked: keep the old model
        this.setup = previous;
        Logger.warn(`${this.label}: could not move to ${next.id}`, {
          backend: next.backend,
          error: errorMessage(error),
        });
        return;
      }
    }
    this.modelMoved();
    // A turn held back by the old backend may run on the new one
    this.scheduler.wake();
  }

  /**
   * Pass to an agent loop as `prepareStep`: every step after the first is
   * another request, so it waits for the backend's rate limits too. Each goes
   * out with the backend's key as it is then, not as the call began.
   */
  protected readonly beforeStep: BeforeStep = async ({ stepNumber }) => {
    if (stepNumber > 0) await this.callPermit.getStore()?.nextRequest();
    const call = this.runningCall.getStore();
    if (call === undefined) return undefined;
    // Last: the rule or the backend may have changed, also in that wait. The
    // first was checked just now, but its key may be from before the wait
    if (stepNumber > 0) await call.check();
    const { backend, id } = call.model;
    const changes = this.scheduler.changesOf(backend);
    if (changes !== call.changes) {
      call.changed = { model: this.models(backend, id).modelConfig };
      call.changes = changes;
    }
    return call.changed;
  };

  abstract readonly address: Address;
  abstract readonly label: string;

  /** Who this agent's events are attributed to. */
  abstract eventScope(): EventScope;

  /** Whether the agent can run turns now. */
  abstract isRunning(): boolean;

  abstract runTurn(turn: Turn): Promise<TurnResult | void>;

  /** Record an event without failing the work if recording fails. */
  protected record(event: Parameters<EventSink['emit']>[0]): void {
    emitSafely(this.events, event);
  }

  /**
   * Start running turns: first put back what a previous run held. Without a
   * runner, the one it last started with.
   */
  protected async startTurns(runner?: TurnRunner): Promise<void> {
    this.runner = runner ?? this.runner;
    if (this.runner === null) throw new Error(`${this.label} has no runner`);
    await this.scheduler.add(this, this.runner);
  }

  /** Follow changed `turns` settings from now on. */
  configureTurns(options: Partial<TurnOptions> | undefined): void {
    this.runner?.configure(options);
  }

  /** Stop the running turn, if any, and wait until it has. */
  protected async interruptTurn(
    reason: string,
    graceMs?: number
  ): Promise<void> {
    await within(this.scheduler.interrupt(this.address, reason), graceMs);
  }

  /**
   * Take no more turns; resolves once the running turn is done, or after
   * `graceMs` at most. Don't await it from inside a turn of this agent.
   */
  protected async stopTurns(graceMs?: number): Promise<void> {
    await within(this.scheduler.remove(this.address, this), graceMs);
  }

  /** There may be new messages for this agent. */
  protected wake(): void {
    this.scheduler.wake();
  }

  /** Whether a turn is running. */
  get isGenerating(): boolean {
    return this.scheduler.isBusy(this.address);
  }

  /** Resolves once no turn runs and there is nothing to take now. */
  public async waitForQueue(): Promise<void> {
    await this.scheduler.idle(this.address);
  }

  /**
   * Run one model call under the retry policy, through its backend's limiter,
   * recording each attempt as an `llm.call` event, under `model` (by default
   * the agent's own). A call in a turn uses the turn's slot; a `background`
   * call waits for its own.
   */
  protected async callModel<T>(
    call: (feedback: string | undefined, meter: CallMeter) => Promise<T>,
    options: ModelCallOptions<T> = {}
  ): Promise<T> {
    const model = options.model ??
      this.model ?? { backend: 'unknown', id: 'unknown' };
    const context: CallContext = {
      model,
      projectId: options.projectId ?? this.eventScope().projectId,
      reads: () => (options.background === true ? [] : this.readsOf()),
      turnId: options.background === true ? undefined : this.turnId,
      enforceBudget: options.enforceBudget,
    };
    const signal = options.background === true ? undefined : this.turnSignal;
    const check = () => this.checkTextRule(context);
    // The agent may be set up already, and then wait for a slot
    const changes = this.scheduler.changesOf(model.backend);
    let running: RunningCall | undefined;
    const attempt = async (feedback: string | undefined): Promise<T> => {
      await check();
      const turnPermit = this.turnPermit.getStore();
      const held =
        options.background !== true && turnPermit?.backendId === model.backend
          ? turnPermit
          : undefined;
      const permit =
        held ??
        (await this.scheduler.backends.for(model.backend).acquire(signal));
      try {
        // The call's own deadline, besides the turn's interruption
        const ms =
          this.scheduler.retryPolicy.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
        const deadline = new CallDeadline(ms);
        const meter = new CallMeter(
          signal === undefined
            ? deadline.signal
            : AbortSignal.any([signal, deadline.signal])
        );
        if (options.background !== true) this.callDeadline = deadline;
        return await this.callPermit
          .run(permit, () =>
            permit.run(
              async () => {
                // Again: it may have waited long for its turn
                await check();
                const own: RunningCall = {
                  check,
                  model,
                  changes,
                  changed: undefined,
                };
                running = own;
                return this.recordedCall(
                  () =>
                    this.runningCall.run(own, () =>
                      withDeadline(() => call(feedback, meter), deadline)
                    ),
                  meter,
                  context
                );
              },
              callReport,
              signal
            )
          )
          .finally(() => {
            deadline.clear();
            if (this.callDeadline === deadline) this.callDeadline = undefined;
          });
      } finally {
        if (held === undefined) permit.release();
      }
    };
    const { waits } = this.scheduler;
    const result = await runModelCall({
      backend: model.backend,
      model: model.id,
      attempt,
      validate: options.validate,
      mayRetry: options.mayRetry,
      policy: this.scheduler.retryPolicy,
      signal,
      isAway: async failure =>
        (await waits?.isAway(model.backend, failure, signal)) ?? false,
      onBackendFault: failure => {
        // Refused with a key that was replaced meanwhile: the next try has
        // the new one, and nobody needs to be paused
        if (
          running !== undefined &&
          running.changes !== this.scheduler.changesOf(model.backend)
        ) {
          return;
        }
        this.scheduler.faults.report(model.backend, model.id, failure);
      },
    });
    waits?.worked(model.backend);
    return result;
  }

  /** Throws when this model may not get the text of a project in the call. */
  private async checkTextRule({ model, projectId, reads }: CallContext) {
    const { textRules } = this.scheduler;
    for (const id of new Set([projectId, ...reads()])) {
      try {
        textRules.check(
          textRules.ruleOf(id),
          model.backend,
          model.id,
          `the model of ${this.label}`
        );
      } catch (error) {
        if (id !== undefined) await this.textRefused(id);
        throw error;
      }
    }
  }

  /** The projects whose text the running turn's calls hold. */
  protected readsOf(): readonly string[] {
    return [];
  }

  /** Told that a call was not made because of its project's rule. */
  protected async textRefused(_projectId: string): Promise<void> {}

  /**
   * A tool of the running call: the time it takes is not the model's, so the
   * call's deadline waits for it. Tools have time limits of their own.
   */
  protected offTheClock<T>(run: Promise<T>): Promise<T> {
    return this.callDeadline?.hold(run) ?? run;
  }

  private async recordedCall<T>(
    call: () => Promise<T>,
    meter: CallMeter,
    context: CallContext
  ): Promise<T> {
    const started = Date.now();
    const finish = async (result: unknown, error?: unknown) => {
      const { model, projectId, turnId } = context;
      const scope = { ...this.eventScope(), projectId };
      // The loop's own count covers a call that failed part way
      const reported = usageOf(result);
      const usage =
        reported.inputTokens === undefined &&
        reported.outputTokens === undefined &&
        meter.steps > 0
          ? meter.usage
          : reported;
      const durationMs = Date.now() - started;
      const ok = error === undefined;
      this.record({
        type: 'llm.call',
        ...scope,
        data: {
          backend: model.backend,
          model: model.id,
          durationMs,
          ok,
          ...(ok
            ? {}
            : {
                error: errorMessage(error),
              }),
          ...usage,
        },
      });
      try {
        await this.scheduler.budgets?.record(
          {
            backend: model.backend,
            model: model.id,
            workerId: scope.workerId,
            projectId,
            turnId,
            steps: Math.max(1, meter.steps),
            inputTokens: usage.inputTokens ?? 0,
            outputTokens: usage.outputTokens ?? 0,
            cachedTokens: usage.cachedTokens ?? 0,
            cacheWriteTokens: usage.cacheWriteTokens,
            requests: meter.requests,
            durationMs,
            ok,
          },
          { enforce: context.enforceBudget }
        );
      } catch (recordError) {
        Logger.error(`${this.label}: could not record usage`, {
          error: errorMessage(recordError),
        });
      }
    };
    let result: T;
    try {
      result = await call();
    } catch (error) {
      await finish(undefined, error);
      throw error;
    }
    await finish(result);
    return result;
  }

  /**
   * Initialize the Mastra agent
   * @param options Mastra agent configuration options
   */
  protected setupMastraAgent(options: AgentSetup): void {
    this.setup = options;
    // Nothing is connected yet: set up when it moves to a model
    if (options.model.backend === '') {
      this.model = { ...options.model };
      return;
    }
    const { modelConfig, type } = this.models(
      options.model.backend,
      options.model.id
    );

    const url = 'url' in modelConfig ? modelConfig.url : undefined;

    this.backendType = type;
    this.model = { ...options.model };
    // With a URL of its own it is reached over OpenAI's API, without thinking
    const appendOnly = type === 'anthropic' && nonEmpty(url) === undefined;
    this.appendOnly = appendOnly;
    this.promptFilters = lookupFilters(type, url);

    // Last of all: a chat API takes images only outside a tool's result
    const chatApi =
      type === 'anthropic' ? !appendOnly : takesPlainSchemas(type, url);
    this.imageMessages = chatApi ? [new ImageMessages()] : [];

    const backend = options.model.backend;
    const tools = Object.keys(options.tools ?? {});
    this.mastraAgent = new Agent({
      ...NO_PROVIDER_RETRIES,
      id: options.id,
      name: options.name,
      instructions: cacheable(options.instructions, type),
      model: modelConfig,
      tools: looseSchemas(options.tools ?? {}, type, url),
      inputProcessors: [...this.promptFilters, ...this.imageMessages],
      // The backend's max_tokens_per_call, as it is now: a model that
      // generates without end stops there, not at the call's timeout
      defaultOptions: () => {
        const max = this.scheduler.backends.for(backend).maxTokensPerCall;
        return {
          ...(max === undefined
            ? {}
            : { modelSettings: { maxOutputTokens: max } }),
          ...(appendOnly
            ? {
                providerOptions: {
                  anthropic: {
                    ...clearedByAnthropic(tools).anthropic,
                    // The API moves this marker to the end of each request,
                    // so a step reads what the steps before it sent from
                    // the cache. Without tools there is no next step
                    ...(tools.length > 0
                      ? { cacheControl: { type: 'ephemeral' as const } }
                      : {}),
                  },
                },
              }
            : {}),
        };
      },
    });
  }
}

/**
 * What takes old lookups out of the prompt of later steps, as each step sends
 * all of it. Anthropic's own API does it itself. OpenAI's own server has room
 * for more, and a prompt cache that is lost from the first change on.
 */
export function lookupFilters(
  backendType: string,
  url?: string
): LookupFilter[] {
  if (backendType === 'anthropic' && nonEmpty(url) === undefined) return [];
  return [
    new LookupFilter(
      backendType === 'openai' && !takesPlainSchemas(backendType, url)
        ? 'batches'
        : 'steps'
    ),
  ];
}

/** Backends served by a local server, which takes plain JSON schemas. */
const LOOSE_SCHEMA_BACKENDS = new Set(['openai-compatible', 'ollama']);

/**
 * Whether a backend is served by something other than OpenAI itself: a
 * local backend type, or an `openai` backend pointed at another server.
 */
function takesPlainSchemas(backendType: string, url?: string): boolean {
  if (LOOSE_SCHEMA_BACKENDS.has(backendType)) return true;
  if (backendType !== 'openai' || url === undefined || url === '') {
    return false;
  }
  try {
    return new URL(url).hostname !== 'api.openai.com';
  } catch {
    return false;
  }
}

/**
 * The tools, with the schemas they were written with on a backend that
 * isn't OpenAI. Mastra rewrites tool schemas for OpenAI's strict mode on
 * every provider that says "openai", local OpenAI-compatible servers
 * included: each optional field becomes nullable and required, and its
 * limits move into the description. A local server doesn't need that, and
 * it is about a sixth of the tokens the tools add to every step.
 * `strict: false` skips the rewrite. A model may still send `null` for a
 * field it leaves out: Mastra drops it when the call is checked.
 */
export function looseSchemas<T>(
  tools: T,
  backendType: string,
  url?: string
): T {
  if (tools === undefined || !takesPlainSchemas(backendType, url)) {
    return tools;
  }
  return Object.fromEntries(
    Object.entries(tools as Record<string, object>).map(([id, tool]) => [
      id,
      { ...tool, strict: false },
    ])
  ) as T;
}

/**
 * The system prompt, marked for the provider's prompt cache where caching
 * has to be asked for (Anthropic). OpenAI caches a stable prefix by itself.
 */
export function cacheable(
  instructions: string,
  backendType: string
):
  | string
  | {
      role: 'system';
      content: string;
      providerOptions: Record<string, Record<string, JSONValue>>;
    } {
  if (backendType !== 'anthropic') return instructions;
  return {
    role: 'system',
    content: instructions,
    providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
  };
}

/** Token usage from a model result, when it reports any. */
export function usageOf(result: unknown): {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
} {
  if (typeof result !== 'object' || result === null) return {};
  const r = result as { usage?: unknown; totalUsage?: unknown };
  const usage = (r.totalUsage ?? r.usage) as
    | {
        inputTokens?: unknown;
        outputTokens?: unknown;
        cachedInputTokens?: unknown;
        cacheCreationInputTokens?: unknown;
      }
    | undefined;
  if (typeof usage !== 'object' || usage === null) return {};
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const out: {
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    cacheWriteTokens?: number;
  } = {};
  const input = num(usage.inputTokens);
  const output = num(usage.outputTokens);
  const cached = num(usage.cachedInputTokens);
  const written = num(usage.cacheCreationInputTokens);
  if (input !== undefined) out.inputTokens = input;
  if (output !== undefined) out.outputTokens = output;
  if (cached !== undefined) out.cachedTokens = cached;
  if (written !== undefined) out.cacheWriteTokens = written;
  return out;
}

/** What a model result cost the backend, for its rate limits. */
function callReport(result: unknown): CallReport {
  const r = (result ?? {}) as {
    steps?: unknown;
    response?: { headers?: Record<string, string> } | undefined;
  };
  const { inputTokens, outputTokens } = usageOf(result);
  return {
    requests: Array.isArray(r.steps) ? r.steps.length : undefined,
    tokens:
      inputTokens === undefined && outputTokens === undefined
        ? undefined
        : (inputTokens ?? 0) + (outputTokens ?? 0),
    headers: r.response?.headers,
  };
}

/** Wait for `done`, for `graceMs` at most. */
async function within(done: Promise<void>, graceMs?: number): Promise<void> {
  if (graceMs === undefined) return done;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(resolve, graceMs);
    timer.unref?.();
  });
  await Promise.race([done, timeout]);
  clearTimeout(timer);
}

/**
 * How long a model call may still take; it stands still while held. Not by the
 * time of day, which jumps when the PC wakes up, as timers don't.
 */
export class CallDeadline {
  private readonly controller = new AbortController();
  readonly signal: AbortSignal = this.controller.signal;
  private left: number;
  private since = 0;
  private holds = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(readonly ms: number) {
    this.left = ms;
    this.run();
  }

  /** Stand still until `work` settles. */
  hold<T>(work: Promise<T>): Promise<T> {
    if (this.holds++ === 0) {
      this.clear();
      this.left -= performance.now() - this.since;
    }
    return work.finally(() => {
      if (--this.holds === 0) this.run();
    });
  }

  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private run(): void {
    this.since = performance.now();
    this.timer = setTimeout(
      () => this.controller.abort(),
      Math.max(0, this.left)
    );
    this.timer.unref();
  }
}

/** A model call that outlasted `model_calls.timeout_seconds`. */
class ModelCallTimeoutError extends Error {
  constructor(ms: number, cause?: unknown) {
    super(
      `The model call took longer than ${Math.round(ms / 1000)} s (model_calls.timeout_seconds)`,
      { cause }
    );
    // Classified as a timeout, so it is retried
    this.name = 'TimeoutError';
  }
}

/**
 * A call past its deadline fails, also when the model's client returns what
 * it had when it was cut off as though it were an answer.
 */
async function withDeadline<T>(
  call: () => Promise<T>,
  deadline: CallDeadline
): Promise<T> {
  let result: T;
  try {
    result = await call();
  } catch (error) {
    if (deadline.signal.aborted) {
      throw new ModelCallTimeoutError(deadline.ms, error);
    }
    throw error;
  }
  if (deadline.signal.aborted) throw new ModelCallTimeoutError(deadline.ms);
  return result;
}
