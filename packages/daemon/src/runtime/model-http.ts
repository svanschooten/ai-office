/**
 * How long the office's HTTP client waits on a model. Node's fetch, which the
 * model providers use, gives up after 5 minutes without response headers or
 * between body chunks, whatever the office wants: a slow local model, or a
 * long reasoning call, failed there. The office sets those limits to its own
 * model call timeout instead, and each call has that as its deadline too.
 *
 * The limits have to be on the process's dispatcher: the providers use the
 * global fetch, and Mastra's model config takes no fetch of its own.
 */
import {
  Agent,
  type Dispatcher,
  getGlobalDispatcher,
  setGlobalDispatcher,
} from 'undici';

/** What the office asks of the model calls' HTTP limits. */
export interface ModelCallLimits {
  /** Wait up to this long for headers and between body chunks. */
  set(timeoutMs: number): void;
  /** Put back the dispatcher that was there before. */
  close(): Promise<void>;
}

/**
 * Lets the process's fetch wait up to the model call timeout for headers and
 * between body chunks while the office runs. Other requests of the daemon
 * have deadlines of their own.
 */
export class ModelCallTimeout implements ModelCallLimits {
  private readonly previous: Dispatcher = getGlobalDispatcher();
  private agent: Agent;
  private timeoutMs: number;
  /**
   * Agents this one replaced while another office's was in place: that
   * office may put one back when it stops, so they stay open until then.
   */
  private readonly replaced = new Set<Agent>();

  constructor(timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    this.agent = agentFor(timeoutMs);
    setGlobalDispatcher(this.agent);
  }

  set(timeoutMs: number): void {
    if (timeoutMs === this.timeoutMs) return;
    const old = this.agent;
    const installed = this.installed();
    this.agent = agentFor(timeoutMs);
    this.timeoutMs = timeoutMs;
    if (!installed) {
      // Another office's is in place: leave it there
      this.replaced.add(old);
      return;
    }
    setGlobalDispatcher(this.agent);
    // Connections in use finish on the old agent
    void this.retire(old);
  }

  async close(): Promise<void> {
    // Another office put its own in since, and may put one of these back
    // when it stops: then they stay open
    if (!this.installed()) return;
    setGlobalDispatcher(this.previous);
    await Promise.all(
      [this.agent, ...this.replaced].map(agent => this.retire(agent))
    );
  }

  /** Whether the process's dispatcher is one of this office's. */
  private installed(): boolean {
    const dispatcher = getGlobalDispatcher();
    return dispatcher === this.agent || this.replaced.has(dispatcher as Agent);
  }

  private retire(agent: Agent): Promise<void> {
    this.replaced.delete(agent);
    return agent.close().catch(() => undefined);
  }
}

function agentFor(timeoutMs: number): Agent {
  return new Agent({ headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
}
