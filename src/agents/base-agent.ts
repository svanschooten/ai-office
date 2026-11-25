import type { Address } from '../core/message';
import { Agent } from '@mastra/core/agent';
import type { ModelResolver } from '../runtime/backends/backend-service';
import { emitSafely } from '../runtime/event-bus';
import { EventSink, NO_EVENTS } from '../core/events';
import {
  EventScope,
  Turn,
  TurnAgent,
  TurnLoop,
  TurnResult,
  TurnRunner,
} from '../runtime/turn-runner';

export type { EventScope } from '../runtime/turn-runner';

/**
 * Base class for agents. An agent works in turns: the turn runner claims its
 * input from the message store and calls `runTurn`, one turn at a time.
 */
export abstract class BaseAgent implements TurnAgent {
  protected mastraAgent: Agent | null = null;
  protected backendType: string | null = null;
  private model: { backend: string; id: string } | null = null;
  private turns: TurnLoop | null = null;
  private runner: TurnRunner | null = null;

  constructor(
    protected readonly models: ModelResolver,
    protected readonly events: EventSink = NO_EVENTS
  ) {}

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
    // The old loop's turn must be done before `recover` puts back what it holds
    await this.turns?.stop();
    this.turns = new TurnLoop(this.runner, this);
    await this.turns.start();
  }

  /**
   * Take no more turns; resolves once the running turn is done, or after
   * `graceMs` at most. Don't await it from inside a turn of this agent.
   */
  protected async stopTurns(graceMs?: number): Promise<void> {
    const stopped = this.turns?.stop() ?? Promise.resolve();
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
    this.turns?.wake();
  }

  /** Whether a turn is running. */
  get isGenerating(): boolean {
    return this.turns?.busy ?? false;
  }

  /** Resolves once no turn runs and there is nothing to take now. */
  public async waitForQueue(): Promise<void> {
    await this.turns?.idle();
  }

  /**
   * Run one model call and record it as an `llm.call` event.
   */
  protected async callModel<T>(call: () => Promise<T>): Promise<T> {
    const started = Date.now();
    const model = this.model ?? { backend: 'unknown', id: 'unknown' };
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
      instructions: options.instructions,
      model: modelConfig,
      tools: options.tools,
    });
  }
}
