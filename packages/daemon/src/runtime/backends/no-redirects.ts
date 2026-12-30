import { ModelRouterLanguageModel } from '@mastra/core/llm';

/**
 * Requests to a backend go to the address the owner set and no other. A
 * redirect would take the text of a project, and some keys, to a server that
 * nobody chose, past the rule on where that text may go.
 */

/** Code of the error, so that a call isn't tried again. */
export const REDIRECT_CODE = 'BACKEND_REDIRECTS';

const REDIRECTS = [301, 302, 303, 307, 308];

class BackendRedirectError extends Error {
  readonly code = REDIRECT_CODE;
}

/** An address without what may be secret in it. */
function plain(address: URL): string {
  return `${address.origin}${address.pathname}`;
}

function redirected(
  asked: string,
  location: string | null,
  base: string
): BackendRedirectError {
  const to =
    location !== null && URL.canParse(location, asked)
      ? plain(new URL(location, asked))
      : undefined;
  // What the office adds to the address of the backend
  const path = asked.startsWith(base)
    ? asked.slice(base.length).replace(/\?.*$/, '')
    : '';
  const instead =
    to !== undefined && path !== '' && to.endsWith(path)
      ? to.slice(0, -path.length)
      : undefined;
  return new BackendRedirectError(
    `${base} sends requests on to ${to ?? 'another address'}, and the office doesn't follow. ` +
      (instead === undefined
        ? 'Set the address of the server itself as the url of the backend.'
        : `If you trust that server, set ${instead} as the url of the backend.`)
  );
}

/** A fetch for the backend at `base` that fails on a redirect. */
export function fetchWithoutRedirects(base: string): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, { ...init, redirect: 'manual' });
    if (!REDIRECTS.includes(response.status)) return response;
    await response.body?.cancel().catch(() => undefined);
    const asked = input instanceof Request ? input.url : String(input);
    throw redirected(asked, response.headers.get('location'), base);
  };
}

interface RouterConfig {
  id: `${string}/${string}`;
  url?: string;
  apiKey?: string;
}

/**
 * Mastra's model for a config, with that fetch. Mastra has no option for one,
 * so it is put in the client that Mastra makes. When a new version of Mastra
 * makes it in another way, calls fail here rather than follow a redirect.
 */
export class BackendModel extends ModelRouterLanguageModel {
  readonly url: string | undefined;

  constructor(config: RouterConfig, base: string) {
    super(config);
    this.url = config.url;
    const direct = fetchWithoutRedirects(base);
    const router = this as unknown as {
      resolveLanguageModel: (options: unknown) => Promise<unknown>;
    };
    const resolve = router.resolveLanguageModel.bind(this);
    router.resolveLanguageModel = async options => {
      const client = (await resolve(options)) as {
        config?: { fetch?: typeof fetch };
      };
      if (typeof client.config !== 'object') {
        throw new Error("Can't keep the model's client from redirects");
      }
      client.config.fetch = direct;
      return client;
    };
  }
}
