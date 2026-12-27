/** The daemon program on this machine, which the CLI runs but never reads. */

/** The built daemon entry point, also when the CLI runs from src/ with tsx. */
export function daemonEntry(): string {
  return require.resolve('@svanschooten/ai-office-daemon/server');
}
