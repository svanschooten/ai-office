/** The web UI's server on this machine, which the CLI runs but never reads. */
import { UsageError } from './errors';

export function webEntry(): string {
  try {
    return require.resolve('@svanschooten/ai-office-web/server/serve.mjs');
  } catch {
    // As in the daemon's container image
    throw new UsageError(
      'The web UI is not installed here. Install it with: npm install -g @svanschooten/ai-office-web'
    );
  }
}
