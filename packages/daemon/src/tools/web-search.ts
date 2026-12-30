/**
 * Searching the web through a search service: one request to a fixed
 * address, with the user's key. The service is the user's choice, not a
 * worker's, so `web.allowlist` and `web.denylist` don't apply to it; what a
 * worker opens from the results is still up to them.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  SEARCH_SERVICES,
  type FoundSearchKey,
  type SearchServiceId,
} from '@svanschooten/ai-office-core/config/web-search';
import { stripTags } from './html-text';
import { readTextLimited } from './web-guard';

/** One result of a search. */
export interface SearchResult {
  title: string;
  url: string;
  description: string;
}

/**
 * Why a search failed. Only `unavailable` may pass by itself; the others
 * need the user.
 */
export type SearchProblem = 'not_set_up' | 'refused' | 'limit' | 'unavailable';

export class WebSearchError extends Error {
  constructor(
    readonly reason: SearchProblem,
    message: string
  ) {
    super(message);
    this.name = 'WebSearchError';
  }
}

/** What `web_search` needs of the office. */
export interface WebSearcher {
  search(query: string, signal?: AbortSignal): Promise<SearchResult[]>;
}

const MAX_RESULTS = 10;
const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 30_000;
/** Tries of one search, when the service is busy or fails. */
const TRIES = 3;
const BACKOFF_MS = 1_000;
/** Longer than this a worker isn't kept waiting. */
const MAX_WAIT_MS = 10_000;

interface Adapter {
  request(query: string, key: string): [url: string, init: RequestInit];
  results(answer: unknown): SearchResult[];
  /** Whether this failure means that the key is wrong. */
  refused(status: number, body: string): boolean;
}

const text = z.string().nullish();

const TavilyAnswer = z.object({
  results: z.array(z.object({ url: z.string(), title: text, content: text })),
});

/** Without a `web` part, nothing was found. */
const BraveAnswer = z.object({
  web: z
    .object({
      results: z.array(
        z.object({ url: z.string(), title: text, description: text })
      ),
    })
    .nullish(),
});

const result = (
  url: string,
  title: string | null | undefined,
  description: string | null | undefined
): SearchResult => ({
  title: stripTags(title ?? ''),
  url,
  description: stripTags(description ?? ''),
});

const ADAPTERS: Record<SearchServiceId, Adapter> = {
  tavily: {
    request: (query, key) => [
      'https://api.tavily.com/search',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        // `basic` costs one credit, the others may cost two
        body: JSON.stringify({
          query,
          search_depth: 'basic',
          max_results: MAX_RESULTS,
        }),
      },
    ],
    results: answer =>
      TavilyAnswer.parse(answer).results.map(r =>
        result(r.url, r.title, r.content)
      ),
    refused: status => status === 401 || status === 403,
  },
  brave: {
    request: (query, key) => [
      `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({
        q: query,
        count: String(MAX_RESULTS),
        text_decorations: 'false',
      }).toString()}`,
      {
        headers: { Accept: 'application/json', 'X-Subscription-Token': key },
      },
    ],
    results: answer =>
      (BraveAnswer.parse(answer).web?.results ?? []).map(r =>
        result(r.url, r.title, r.description)
      ),
    // A wrong key is a 422 there, as is a query it can't read
    refused: (status, body) =>
      status === 401 ||
      status === 403 ||
      (status === 422 && body.includes('SUBSCRIPTION_TOKEN')),
  },
};

/** Statuses that say the plan's searches are used up. */
const USED_UP: ReadonlySet<number> = new Set([402, 432, 433]);

export interface WebSearchDeps {
  /** The service in use, read at each search. */
  service: () => SearchServiceId | undefined;
  /** Its key, read at each search. */
  key: () => FoundSearchKey | undefined;
  /**
   * Search stopped working, and it takes the user to fix it. Told once,
   * until a search works again.
   */
  onProblem?: ((error: WebSearchError) => unknown) | undefined;
  /** The first search that works, also after a problem. */
  onWorking?: (() => unknown) | undefined;
  fetch?: typeof fetch | undefined;
  /** The first wait before another try; doubles each time. */
  backoffMs?: number | undefined;
}

export class WebSearch implements WebSearcher {
  /** What was last told: a problem, or that it works. */
  private told: SearchProblem | 'working' | undefined;

  constructor(private readonly deps: WebSearchDeps) {}

  async search(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
    try {
      const results = await this.ask(query, signal);
      if (this.told !== 'working') {
        this.told = 'working';
        this.deps.onWorking?.();
      }
      return results;
    } catch (error) {
      if (
        error instanceof WebSearchError &&
        error.reason !== 'unavailable' &&
        this.told !== error.reason
      ) {
        this.told = error.reason;
        this.deps.onProblem?.(error);
      }
      throw error;
    }
  }

  private async ask(
    query: string,
    signal: AbortSignal | undefined
  ): Promise<SearchResult[]> {
    const id = this.deps.service();
    if (id === undefined) {
      throw new WebSearchError('not_set_up', 'No search service is set up');
    }
    const { name, env } = SEARCH_SERVICES[id];
    const found = this.deps.key();
    if (found === undefined) {
      throw new WebSearchError(
        'not_set_up',
        `There is no key for ${name}: neither in secrets.yaml nor in ${env}`
      );
    }
    const adapter = ADAPTERS[id];
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      const wait = (this.deps.backoffMs ?? BACKOFF_MS) * 2 ** (attempt - 1);
      let answer: { status: number; body: string; retryAfter: number };
      try {
        answer = await this.send(adapter.request(query, found.key), signal);
      } catch (error) {
        signal?.throwIfAborted();
        if (attempt < TRIES) {
          await sleep(wait, undefined, { signal });
          continue;
        }
        throw unavailable(name, reasonOf(error));
      }
      const { status, body, retryAfter } = answer;
      if (status >= 200 && status < 300) return read(adapter, name, body);
      if (adapter.refused(status, body)) {
        throw new WebSearchError(
          'refused',
          `${name} refuses its API key (status ${status})`
        );
      }
      if (USED_UP.has(status)) {
        throw new WebSearchError(
          'limit',
          `The searches of the ${name} plan are used up (status ${status})`
        );
      }
      const busy = status === 429;
      if (
        (busy || status >= 500) &&
        attempt < TRIES &&
        retryAfter <= MAX_WAIT_MS
      ) {
        await sleep(Math.max(wait, retryAfter), undefined, { signal });
        continue;
      }
      throw busy
        ? new WebSearchError(
            'limit',
            `${name} takes no more searches now (status 429): too many at once, or the plan's are used up`
          )
        : unavailable(name, `status ${status}`);
    }
  }

  private async send(
    [url, init]: [url: string, init: RequestInit],
    signal: AbortSignal | undefined
  ): Promise<{ status: number; body: string; retryAfter: number }> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await (this.deps.fetch ?? fetch)(url, {
      ...init,
      // The key goes to this address and no other
      redirect: 'error',
      signal:
        signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    });
    const seconds = Number(response.headers.get('retry-after') ?? 0);
    return {
      status: response.status,
      // Node can lose the signal above once the headers are in
      body: await readTextLimited(response, MAX_BYTES, TIMEOUT_MS),
      retryAfter: Number.isFinite(seconds) ? seconds * 1000 : 0,
    };
  }
}

function read(adapter: Adapter, name: string, body: string): SearchResult[] {
  try {
    return adapter.results(JSON.parse(body));
  } catch {
    throw unavailable(name, 'an answer the office cannot read');
  }
}

const unavailable = (name: string, why: string) =>
  new WebSearchError('unavailable', `${name} gave no results: ${why}`);

/** `fetch failed` says nothing; its cause does. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? error.cause.message : error.message;
}
