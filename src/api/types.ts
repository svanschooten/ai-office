/**
 * What the HTTP server needs from the process that runs it.
 */
export interface DaemonInterface {
  stop(): Promise<void>;
}
