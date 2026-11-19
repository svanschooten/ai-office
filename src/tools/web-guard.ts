import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Agent } from 'undici';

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

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7], // ULA
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** True for loopback, private, link-local, CGNAT, multicast and ULA addresses. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true; // not an IP: never trust it
  if (family === 6) {
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:aabb:ccdd): judge the IPv4 part
    const mapped = /^::ffff:(.+)$/i.exec(address)?.[1];
    if (mapped !== undefined) {
      if (isIP(mapped) === 4) return isPrivateAddress(mapped);
      const hex = mapped.split(':');
      if (hex.length === 2) {
        const n = (parseInt(hex[0]!, 16) << 16) | parseInt(hex[1]!, 16);
        return isPrivateAddress(
          [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
        );
      }
    }
    return blocked.check(address, 'ipv6');
  }
  return blocked.check(address, 'ipv4');
}

function matchesDomain(host: string, patterns: string[]): boolean {
  return patterns.some(raw => {
    const p = raw.toLowerCase();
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
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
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
  const doFetch = deps.fetch ?? fetch;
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
    const response = await doFetch(url.toString(), {
      ...init,
      redirect: 'manual',
      dispatcher,
    } as unknown as RequestInit);

    const location = response.headers?.get?.('location');
    if (response.status >= 300 && response.status < 400 && location != null) {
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

/** Read a response body as text, failing once it exceeds `maxBytes`. */
export async function readTextLimited(
  response: Response,
  maxBytes: number
): Promise<string> {
  const tooLarge = () =>
    new WebGuardError(`Response larger than ${maxBytes} bytes`);
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw tooLarge();
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
