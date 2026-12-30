/** Works out who is calling, or refuses. */
import type { IncomingHttpHeaders } from 'http';
import type { Socket } from 'net';
import { ApiToken, Principal, SCOPES } from '@svanschooten/ai-office-core/auth';
import { ApiError } from '../errors';
import { FailureLimiter, KnownCredentials } from './failures';
import { Grant, Grants, LINK_SECONDS, TICKET_SECONDS } from './grants';
import type { Sessions } from './sessions';
import { hashSecret, type TokenService } from './tokens';

export const SESSION_COOKIE = 'aio_session';
/** A header another site can't make a browser send without permission. */
const CSRF_HEADER = 'x-requested-with';

/** What authentication looks at. */
export interface Credentials {
  headers: IncomingHttpHeaders;
  /** The `ticket` query parameter; only stream routes take one. */
  ticket?: unknown;
  address: string;
  socket: Socket;
}

export function bearerToken(headers: IncomingHttpHeaders): string | undefined {
  return headers.authorization?.match(/^Bearer +(\S+) *$/i)?.[1];
}

export function cookie(
  headers: IncomingHttpHeaders,
  name: string
): string | undefined {
  for (const part of headers.cookie?.split(';') ?? []) {
    const [key, ...value] = part.split('=');
    if (key?.trim() === name) return value.join('=').trim();
  }
  return undefined;
}

export class Authenticator {
  /** A session's ticket ends the stream it opens with that session. */
  readonly tickets: Grants<Grant & { sessionId?: string | undefined }>;
  /** The codes in sign-in links. */
  readonly links: Grants<Grant & { remember: boolean; onComputer: boolean }>;
  private readonly failures: FailureLimiter;
  private readonly known: KnownCredentials;
  /** Connections whose permissions already say who they are. */
  private readonly trusted = new WeakSet<Socket>();

  constructor(
    readonly tokens: TokenService,
    readonly sessions: Sessions,
    now: () => number = Date.now
  ) {
    this.tickets = new Grants(TICKET_SECONDS, now);
    this.links = new Grants(LINK_SECONDS, now);
    this.failures = new FailureLimiter(now);
    this.known = new KnownCredentials(now);
  }

  /** Trust a connection to the Unix socket: only its owner can open it. */
  trust(socket: Socket): void {
    this.trusted.add(socket);
  }

  async authenticate(request: Credentials): Promise<Principal> {
    if (this.trusted.has(request.socket)) {
      return {
        tokenId: 'local-socket',
        name: 'local-socket',
        scopes: SCOPES,
        via: 'socket',
      };
    }

    const bearer = bearerToken(request.headers);
    if (request.headers.authorization !== undefined) {
      return this.check(request.address, 'token', bearer, async () =>
        bearer === undefined ? undefined : this.tokens.verify(bearer)
      );
    }
    const { ticket } = request;
    if (ticket !== undefined) {
      const secret = typeof ticket === 'string' ? ticket : undefined;
      let sessionId: string | undefined;
      const caller = await this.check(
        request.address,
        'ticket',
        secret,
        async () => {
          const grant =
            secret === undefined ? undefined : this.tickets.take(secret);
          sessionId = grant?.sessionId;
          return grant === undefined
            ? undefined
            : this.tokens.live(grant.tokenId);
        }
      );
      return { ...caller, sessionId };
    }
    const session = cookie(request.headers, SESSION_COOKIE);
    if (session !== undefined) {
      if (request.headers[CSRF_HEADER] === undefined) {
        throw new ApiError(
          'unauthorized',
          'Requests with a session cookie need an X-Requested-With header'
        );
      }
      let sessionId: string | undefined;
      const caller = await this.check(
        request.address,
        'session',
        session,
        async () => {
          const found = await this.sessions.find(session);
          sessionId = found?.id;
          return found === undefined
            ? undefined
            : this.tokens.live(found.tokenId);
        }
      );
      return { ...caller, sessionId };
    }
    throw new ApiError(
      'unauthorized',
      'Authentication required: send `Authorization: Bearer <token>`'
    );
  }

  /**
   * Check a credential, counting failures against the address. A blocked
   * address is refused before anything is looked up, unless the credential
   * worked recently: whoever shares the address with a guesser is not shut
   * out with them.
   */
  async check(
    address: string,
    via: Principal['via'],
    secret: string | undefined,
    find: () => Promise<ApiToken | undefined>
  ): Promise<Principal> {
    const hash = secret === undefined ? undefined : hashSecret(secret);
    const wait = this.failures.retryAfter(address);
    if (wait > 0 && (hash === undefined || !this.known.has(hash))) {
      throw new ApiError(
        'rate_limited',
        `Too many failed attempts: try again in ${wait} seconds`
      );
    }
    const token = await find();
    if (token === undefined) {
      this.failures.record(address);
      throw new ApiError(
        'unauthorized',
        'The credential is wrong, expired or revoked'
      );
    }
    if (hash !== undefined) this.known.add(hash);
    const { id, name, scopes, projects } = token;
    return { tokenId: id, name, scopes, projects, via };
  }
}
