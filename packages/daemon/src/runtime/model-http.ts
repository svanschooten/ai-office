/**
 * How long the office's HTTP client waits on a model. Node's fetch, which the
 * model providers use, gives up after 5 minutes without response headers or
 * between body chunks, whatever the office wants: a slow local model, or a
 * long reasoning call, failed there. The office sets those limits to its own
 * model call timeout instead, and each call has that as its deadline too.
 */
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

let installed: { agent: Agent; ms: number } | undefined;

/**
 * Let the process's fetch wait up to `timeoutMs` for headers and between
 * body chunks. Other requests of the daemon have deadlines of their own.
 */
export function useModelCallTimeout(timeoutMs: number): void {
  if (
    installed?.ms === timeoutMs &&
    getGlobalDispatcher() === installed.agent
  ) {
    return;
  }
  const previous = installed?.agent;
  const agent = new Agent({
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
  });
  setGlobalDispatcher(agent);
  installed = { agent, ms: timeoutMs };
  // Connections in use finish on the old agent
  void previous?.close().catch(() => undefined);
}
