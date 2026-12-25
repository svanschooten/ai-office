/**
 * What the HTTP server needs from the process that runs it.
 */
export interface DaemonInterface {
  stop(): Promise<void>;
  /**
   * Check that the saved settings load, then restart in the background:
   * `quiet` once no turn runs, `now` after the shutdown grace. Throws when
   * the settings are invalid. Absent when the office can't restart itself.
   */
  restart?(when: 'quiet' | 'now'): void;
  /**
   * Call off a restart still waiting for turns; the office gives out turns
   * again. Throws a ConflictError when none waits.
   */
  cancelRestart?(): void;
  /**
   * Until when the new `server` settings are on trial (ISO time); undefined
   * when none are. Then the old ones come back, unless `keepServer` is called.
   */
  serverTrial?(): string | undefined;
  /** Throws a ConflictError when nothing is on trial, as `undoServer` does. */
  keepServer?(): void;
  /** Put the old settings back at once, and restart with them. */
  undoServer?(): void;
}
