import { AsyncLocalStorage } from 'node:async_hooks';
import type { Address } from '../core/message';
import { Agent } from '@mastra/core/agent';

type JSONValue =
  null | string | number | boolean | JSONValue[] | { [key: string]: JSONValue };
import type { ModelResolver } from '../runtime/backends/backend-service';
import { emitSafely } from '../runtime/event-bus';
import { EventSink, NO_EVENTS } from '../core/events';
import {
  EventScope,
  Turn,
  TurnResult,
  TurnRunner,
} from '../runtime/turn-runner';
import { Scheduler, ScheduledAgent } from '../runtime/scheduler';
import type { CallReport, Permit } from '../runtime/backend-limiter';

export type { EventScope } from '../runtime/turn-runner';

/**
 * Base class for agents. An agent works in turns: the turn runner claims its
 * input from the message store and calls `runTurn`, one turn at a time.
 */
export abstract class BaseAgent implements ScheduledAgent {
  protected mastraAgent: Agent | null = null;
  protected backendType: string | null = null;
  private model: { backend: string; id: string } | null = null;
  private runner: TurnRunner | null = null;
  /** The slot the running turn holds, seen only by that turn's calls. */
  private readonly turnPermit = new AsyncLocalStorage<Permit | undefined>();
  /** The slot of the model call in progress, for its later steps. */
  private readonly callPermit = new AsyncLocalStorage<Permit>();

  constructor(
    protected readonly models: ModelResolver,
    protected readonly events: EventSink = NO_EVENTS,
    /** Who gives this agent its turns; its own when it runs alone. */
    protected readonly scheduler: Scheduler = new Scheduler()
  ) {}

  /** The backend the agent's turns call. */
  get backendId(): string | undefined {
    return this.model?.backend;
  }

  withPermit<T>(permit: Permit | undefined, run: () => Promise<T>): Promise<T> {
    return this.turnPermit.run(permit, run);
  }

  /**
   * Pass to an agent loop as `prepareStep`: every step after the first is
   * another request, so it waits for the backend's rate limits too.
   */
  protected readonly beforeStep = async ({
    stepNumber,
  }: {
    stepNumber: number;
  }): Promise<undefined> => {
    if (stepNumber > 0) await this.callPermit.getStore()?.nextRequest();
    return undefined;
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

  /**
   * Take no more turns; resolves once the running turn is done, or after
   * `graceMs` at most. Don't await it from inside a turn of this agent.
   */
  protected async stopTurns(graceMs?: number): Promise<void> {
    const stopped = this.scheduler.remove(this.address, this);
    if (graceMs === undefined) return stopped;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>(resolve => {
      timer = setTimeout(resolve, graceMs);
      timer.unref?.();
    });
    await Promise.race([stopped, timeout]);
    clearTimeout(timer);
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
   * Run one model call through its backend's limiter and record it as an
   * `llm.call` event, under `model` (by default the agent's own). A call in
   * a turn uses the turn's slot; a `background` call waits for its own.
   */
  protected async callModel<T>(
    call: () => Promise<T>,
    options: {
      model?: { backend: string; id: string } | undefined;
      background?: boolean | undefined;
    } = {}
  ): Promise<T> {
    const model = options.model ??
      this.model ?? { backend: 'unknown', id: 'unknown' };
    const turnPermit = this.turnPermit.getStore();
    const held =
      options.background !== true && turnPermit?.backendId === model.backend
        ? turnPermit
        : undefined;
    const permit =
      held ?? (await this.scheduler.backends.for(model.backend).acquire());
    try {
      return await this.callPermit.run(permit, () =>
        permit.run(() => this.recordedCall(call, model), callReport)
      );
    } finally {
      if (held === undefined) permit.release();
    }
  }

  private async recordedCall<T>(
    call: () => Promise<T>,
    model: { backend: string; id: string }
  ): Promise<T> {
    const started = Date.now();
    const scope = this.eventScope();
    try {
      const result = await call();
      this.record({
        type: 'llm.call',
        ...scope,
        data: {
          backend: model.backend,
          model: model.id,
          durationMs: Date.now() - started,
          ok: true,
          ...usageOf(result),
        },
      });
      return result;
    } catch (error) {
      this.record({
        type: 'llm.call',
        ...scope,
        data: {
          backend: model.backend,
          model: model.id,
          durationMs: Date.now() - started,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
  }

  /**
   * Initialize the Mastra agent
   * @param options Mastra agent configuration options
   */
  protected setupMastraAgent(options: {
    id: string;
    name: string;
    instructions: string;
    model: {
      backend: string;
      id: string;
    };
    tools?: any;
  }): void {
    const { modelConfig, type } = this.models(
      options.model.backend,
      options.model.id
    );

    this.backendType = type;
    this.model = { ...options.model };

    this.mastraAgent = new Agent({
      id: options.id,
      name: options.name,
      instructions: cacheable(options.instructions, type),
      model: modelConfig,
      tools: options.tools,
    });
  }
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
} {
  if (typeof result !== 'object' || result === null) return {};
  const r = result as { usage?: unknown; totalUsage?: unknown };
  const usage = (r.totalUsage ?? r.usage) as
    | {
        inputTokens?: unknown;
        outputTokens?: unknown;
        cachedInputTokens?: unknown;
      }
    | undefined;
  if (typeof usage !== 'object' || usage === null) return {};
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const out: {
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
  } = {};
  const input = num(usage.inputTokens);
  const output = num(usage.outputTokens);
  const cached = num(usage.cachedInputTokens);
  if (input !== undefined) out.inputTokens = input;
  if (output !== undefined) out.outputTokens = output;
  if (cached !== undefined) out.cachedTokens = cached;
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
