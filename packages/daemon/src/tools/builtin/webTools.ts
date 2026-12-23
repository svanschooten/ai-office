import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Logger } from '@ai-office/core/logger';
import { wrapExternal } from '@ai-office/core/external-content';
import {
  DEFAULT_WEB_POLICY,
  GuardDeps,
  WebPolicy,
  guardedFetch,
  readTextLimited,
} from '../web-guard';
import { cleanHtml, extractTitle } from '../html-text';
import { WebSearchError, type WebSearcher } from '../web-search';
import { setTimeout as sleep } from 'node:timers/promises';

/** What a web tool asks of `fetch`. */
interface WebRequest {
  /** The caller's signal: the turn was interrupted. */
  signal?: AbortSignal | undefined;
  headers: Record<string, string>;
}

/** A failed request, with where it went and, if it got one, the status. */
type WebError = Error & { url?: string; status?: number };

/** What was thrown, as an `Error` whatever it was. */
function asError(error: unknown): WebError {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Helper for fetch with retry and timeout
 */
async function fetchWithTimeout(
  url: string,
  options: WebRequest,
  policy: WebPolicy,
  deps: GuardDeps
) {
  const timeout = policy.timeout_ms;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  const interrupt = options.signal;
  const signal =
    interrupt === undefined
      ? controller.signal
      : AbortSignal.any([controller.signal, interrupt]);

  try {
    const response = await guardedFetch(
      url,
      { ...options, signal },
      policy,
      deps
    );
    clearTimeout(id);
    return response;
  } catch (error) {
    clearTimeout(id);
    interrupt?.throwIfAborted();
    if (asError(error).name === 'AbortError') {
      const timeoutError: WebError = new Error(
        `Request to ${url} timed out after ${timeout}ms`
      );
      timeoutError.name = 'TimeoutError';
      timeoutError.url = url;
      throw timeoutError;
    }
    throw error;
  }
}

async function fetchWithRetry(
  url: string,
  options: WebRequest,
  policy: WebPolicy,
  deps: GuardDeps,
  retries = 3,
  backoff = 3000
) {
  let lastError: unknown;
  for (let i = 0; i < retries; i++) {
    try {
      // A retry goes with another User-Agent, in a copy of the headers
      const currentOptions: WebRequest =
        i > 0 && options.headers['User-Agent'] !== undefined
          ? {
              ...options,
              headers: {
                ...options.headers,
                'User-Agent': getRandomUserAgent(),
              },
            }
          : options;

      const response = await fetchWithTimeout(
        url,
        currentOptions,
        policy,
        deps
      );
      if (response.status === 429) {
        throw new Error('Rate limited');
      }
      return response;
    } catch (error) {
      lastError = error;
      options.signal?.throwIfAborted();
      const failure = asError(error);
      // A policy violation won't go away by retrying
      if (failure.name === 'WebGuardError') throw error;
      if (i < retries - 1) {
        // Longer delay for rate limits or connection timeouts
        const isRateLimit =
          failure.message === 'Rate limited' || failure.status === 429;
        const baseDelay = isRateLimit ? backoff * 3 : backoff;
        const delay = baseDelay * Math.pow(2, i) + Math.random() * 2000;
        await sleep(delay, undefined, { signal: options.signal });
      }
    }
  }
  throw lastError;
}

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:122.0) Gecko/20100101 Firefox/122.0',
  'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:122.0) Gecko/20100101 Firefox/122.0',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
];

// Global semaphore for web requests to prevent rate limiting
let activeWebRequests = 0;
const MAX_CONCURRENT_WEB_REQUESTS = 1;
const semaphoreQueue: Array<() => void> = [];

async function acquireLock(label?: string) {
  if (activeWebRequests < MAX_CONCURRENT_WEB_REQUESTS) {
    activeWebRequests++;
    if (label !== undefined) {
      Logger.debug(`Web lock acquired immediately by ${label}`);
    }
    return;
  }
  if (label !== undefined) {
    Logger.debug(`Web lock queued for ${label}`);
  }
  return new Promise<void>(resolve => {
    semaphoreQueue.push(resolve);
  });
}

function releaseLock() {
  activeWebRequests--;
  const next = semaphoreQueue.shift();
  if (next) {
    activeWebRequests++;
    next();
  }
}

function getRandomUserAgent(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)]!;
}

/** Told to a worker whose office has no search. */
const NO_SEARCH =
  'web_search is not set up in this office. Do not call it again: browse addresses you know, and say in your work what you could not look up.';

/**
 * Web Search Tool
 * Asks the search service the office is set up with
 */
export function createWebSearchTool(search?: WebSearcher) {
  return createTool({
    id: 'web_search',
    description:
      'Search the web for information. Gives the title, address and a short description of each result.',
    inputSchema: z.object({
      query: z.string().min(1).describe('The search query'),
    }),
    execute: async ({ query }, context) => {
      if (search === undefined) throw new Error(NO_SEARCH);
      try {
        return await search.search(query, context?.abortSignal);
      } catch (error) {
        if (error instanceof WebSearchError && error.reason !== 'unavailable') {
          throw new Error(
            error.reason === 'not_set_up'
              ? NO_SEARCH
              : `web_search does not work now: ${error.message}. The user has been told. Go on without it, and say in your work what you could not look up.`,
            { cause: error }
          );
        }
        throw error;
      }
    },
  });
}

/**
 * Web Browse Tool
 * Fetches the content of a URL and returns cleaned text
 */
export function createWebBrowseTool(
  policy: WebPolicy = DEFAULT_WEB_POLICY,
  deps: GuardDeps = {}
) {
  return createTool({
    id: 'web_browse',
    description: 'Fetch the text content of a website URL.',
    inputSchema: z.object({
      url: z.string().url().describe('The URL to browse'),
    }),
    execute: async ({ url }, context) => {
      const signal = context?.abortSignal;
      await acquireLock(`browse:${url.substring(0, 30)}`);
      try {
        signal?.throwIfAborted();
        const response = await fetchWithRetry(
          url,
          {
            signal,
            headers: {
              'User-Agent': getRandomUserAgent(),
              Accept:
                'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
            },
          },
          policy,
          deps
        );

        if (!response.ok) {
          // The reason phrase is the server's own text (ADR-024)
          const reason =
            response.statusText === ''
              ? ''
              : ` ${wrapExternal(response.statusText, 'web', url)}`;
          const error: WebError = new Error(
            `Failed to browse ${url}: ${response.status}${reason}`
          );
          error.status = response.status;
          error.url = url;
          throw error;
        }

        const html = await readTextLimited(
          response,
          policy.max_bytes,
          policy.timeout_ms
        );

        return {
          title: extractTitle(html),
          content: cleanHtml(html),
          url: url,
        };
      } finally {
        releaseLock();
      }
    },
  });
}
