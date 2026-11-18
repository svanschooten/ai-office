/**
 * Interface that the Daemon must implement to be used by the HTTP server.
 */
export interface DaemonInterface {
  submitProject(params: {
    description: string;
    name?: string | undefined;
    rootDirectory: string;
  }): Promise<{ projectId: string; projectUrl: string }>;
  stop(): Promise<void>;
}
