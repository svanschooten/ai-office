import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { isPrivateAddress } from '@svanschooten/ai-office-core/addresses';

/** Web access policy (`web:` in the global config). */
export interface WebPolicy {
  allow_private: boolean;
  /** Domain patterns that are always blocked (`example.com`, `*.example.com`). */
  denylist: string[];
  /** When non-empty, only these domain patterns may be reached. */
  allowlist: string[];
  max_redirects: number;
  max_bytes: number;
  timeout_ms: number;
}

export const DEFAULT_WEB_POLICY: WebPolicy = {
  allow_private: false,
  denylist: [],
  allowlist: [],
  max_redirects: 5,
  max_bytes: 5_000_000,
  timeout_ms: 30_000,
};

export class WebGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebGuardError';
  }
}

export type ResolvedAddress = { address: string; family: 4 | 6 };
export type Resolver = (host: string) => Promise<ResolvedAddress[]>;

const defaultResolver: Resolver = async host =>
  (await dnsLookup(host, { all: true })).map(a => ({
    address: a.address,
    family: a.family === 6 ? 6 : 4,
  }));

/** Lowercase, without a trailing dot: `Example.COM.` and `example.com` are the same host. */
function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, '');
}

/** `example.com` matches that host only; `*.example.com` matches its subdomains, not the apex. */
function matchesDomain(host: string, patterns: string[]): boolean {
  return patterns.some(raw => {
    const p = normalizeHost(raw);
    if (p.startsWith('*.')) return host.endsWith(p.slice(1));
    return host === p;
  });
}

export interface GuardDeps {
  resolver?: Resolver;
  fetch?: typeof fetch;
}

/** Throws unless `url` may be fetched; returns the addresses to connect to. */
async function checkUrl(
  url: URL,
  policy: WebPolicy,
  resolver: Resolver
): Promise<ResolvedAddress[]> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebGuardError(`Blocked URL scheme "${url.protocol}"`);
  }
  const host = normalizeHost(url.hostname.replace(/^\[|\]$/g, ''));
  if (matchesDomain(host, policy.denylist)) {
    throw new WebGuardError(`Host ${host} is on the web denylist`);
  }
  if (policy.allowlist.length > 0 && !matchesDomain(host, policy.allowlist)) {
    throw new WebGuardError(`Host ${host} is not on the web allowlist`);
  }
  const addresses: ResolvedAddress[] = isIP(host)
    ? [{ address: host, family: isIP(host) === 6 ? 6 : 4 }]
    : await resolver(host);
  if (addresses.length === 0) {
    throw new WebGuardError(`Could not resolve ${host}`);
  }
  if (!policy.allow_private) {
    for (const { address } of addresses) {
      if (isPrivateAddress(address)) {
        throw new WebGuardError(
          `Blocked: ${host} resolves to a private address (${address})`
        );
      }
    }
  }
  return addresses;
}

/**
 * fetch() restricted to the public internet. Every hop (including redirects)
 * is validated, and the connection is pinned to the validated IP so DNS
 * rebinding can't swap it afterwards.
 */
export async function guardedFetch(
  input: string,
  init: RequestInit,
  policy: WebPolicy = DEFAULT_WEB_POLICY,
  deps: GuardDeps = {}
): Promise<Response> {
  const resolver = deps.resolver ?? defaultResolver;
  // undici's own fetch: the Agent below is an undici 8 dispatcher, which
  // Node's built-in fetch (undici 6 in Node 22) can't drive.
  const doFetch = deps.fetch ?? (undiciFetch as unknown as typeof fetch);
  let url = new URL(input);

  for (let hop = 0; ; hop++) {
    const addresses = await checkUrl(url, policy, resolver);
    const pinned = addresses[0]!;
    const dispatcher = new Agent({
      keepAliveTimeout: 1000, // one agent per hop: don't keep sockets around
      connect: {
        lookup: (_host, options, callback) => {
          if ((options as { all?: boolean }).all === true) {
            (callback as unknown as (e: null, a: ResolvedAddress[]) => void)(
              null,
              [pinned]
            );
          } else {
            callback(null, pinned.address, pinned.family);
          }
        },
      },
    });
    let response: Response;
    try {
      response = await doFetch(url.toString(), {
        ...init,
        redirect: 'manual',
        dispatcher,
      } as unknown as RequestInit);
    } catch (error) {
      void dispatcher.destroy().catch(() => undefined);
      throw error;
    }
    // Graceful close: the response body can still be read, then the
    // agent's sockets are released instead of idling until keep-alive ends.
    void dispatcher.close().catch(() => undefined);

    const location = response.headers?.get?.('location');
    if (response.status >= 300 && response.status < 400 && location != null) {
      // We never read a redirect's body: release its connection now
      await response.body?.cancel().catch(() => undefined);
      if (hop >= policy.max_redirects) {
        throw new WebGuardError(
          `Too many redirects (limit ${policy.max_redirects})`
        );
      }
      url = new URL(location, url);
      continue;
    }
    return response;
  }
}

/**
 * Read a response body as text. Fails once it exceeds `maxBytes`, or when the
 * whole body hasn't arrived within `timeoutMs` (a server that sends headers
 * and then stalls would otherwise hang the worker).
 */
export async function readTextLimited(
  response: Response,
  maxBytes: number,
  timeoutMs?: number
): Promise<string> {
  const tooLarge = () =>
    new WebGuardError(`Response larger than ${maxBytes} bytes`);
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw tooLarge();
    return text;
  }
  const reader = response.body.getReader();
  let timedOut = false;
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          void reader.cancel().catch(() => undefined);
        }, timeoutMs);
  try {
    const decoder = new TextDecoder();
    let total = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (timedOut) {
        throw new WebGuardError(
          `Response body not received within ${timeoutMs}ms`
        );
      }
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    clearTimeout(timer);
  }
}
