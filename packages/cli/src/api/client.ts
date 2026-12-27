/** The client of the daemon's API, and how the environment configures it. */
import { getAIOfficeHome } from '@svanschooten/ai-office-core/paths';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import type { DaemonClientOptions } from './target';

export { DaemonApiClient as ApiClient } from './transport';
export type * from '@svanschooten/ai-office-contract/client';
export {
  allPages,
  ApiRequestError,
  UnreachableError,
  type RequestOptions,
} from '@svanschooten/ai-office-contract';
export type { DaemonClientOptions } from './target';

/**
 * The daemon the environment names: `AI_OFFICE_URL` (or `AI_OFFICE_HOST` and
 * `AI_OFFICE_PORT`), `AI_OFFICE_TOKEN`, `AI_OFFICE_FINGERPRINT` and
 * `AI_OFFICE_SOCKET`. Without an address, the current context or this
 * machine's daemon. A named `context` wins over any address given here.
 * `AI_OFFICE_TOKEN` goes with an address from the environment or to this
 * machine's daemon, never to a context.
 */
export function clientOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  context?: string
): DaemonClientOptions {
  const shared = {
    port:
      nonEmpty(env.AI_OFFICE_PORT) === undefined
        ? undefined
        : parseInt(env.AI_OFFICE_PORT!),
    // Not for a context: it names its own token
    envToken: nonEmpty(env.AI_OFFICE_TOKEN),
    home: getAIOfficeHome(env),
    env,
  };
  if (context !== undefined) return { ...shared, context };
  return {
    ...shared,
    url: nonEmpty(env.AI_OFFICE_URL),
    // Set the host when the daemon binds something other than 127.0.0.1
    host: nonEmpty(env.AI_OFFICE_HOST),
    fingerprint: nonEmpty(env.AI_OFFICE_FINGERPRINT),
    socketPath: nonEmpty(env.AI_OFFICE_SOCKET),
  };
}
