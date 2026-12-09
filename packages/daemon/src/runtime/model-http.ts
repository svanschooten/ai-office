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

  constructor(timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    this.agent = agentFor(timeoutMs);
    setGlobalDispatcher(this.agent);
  }

  set(timeoutMs: number): void {
    if (timeoutMs === this.timeoutMs) return;
    const old = this.agent;
    this.agent = agentFor(timeoutMs);
    this.timeoutMs = timeoutMs;
    setGlobalDispatcher(this.agent);
    // Connections in use finish on the old agent
    void old.close().catch(() => undefined);
  }

  async close(): Promise<void> {
    // Another office put its own in since, and may put this one back when
    // it stops: then this one stays open
    if (getGlobalDispatcher() !== this.agent) return;
    setGlobalDispatcher(this.previous);
    await this.agent.close().catch(() => undefined);
  }
}

function agentFor(timeoutMs: number): Agent {
  return new Agent({ headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
}
