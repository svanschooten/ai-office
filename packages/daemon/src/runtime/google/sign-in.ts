/**
 * Signing in with Google (OAuth 2.0 with PKCE, for installed apps). Each
 * sign-in listens on 127.0.0.1 until it is done, for 10 minutes at most. When
 * the browser can't reach that, the user pastes the address it was sent to.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  CONNECTION_SERVICES,
  type ConnectionServiceId,
  type SignInService,
  type SignInStart,
  type SignInState,
} from '@svanschooten/ai-office-core/connections';
import type {
  GoogleClient,
  SecretStore,
} from '@svanschooten/ai-office-core/config/secret-store';
import {
  ConflictError,
  NotFoundError,
  UpstreamError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { Connections } from '../connections';
import { GOOGLE_AUTH_URL, GoogleError, type GoogleApi } from './api';
import type { SignInKeeper } from './keeper';
import { rightsOf } from './rights';

const PATH = '/google-sign-in';
const VALID_MS = 10 * 60_000;
/** Kept this long after, to say how it went. */
const KEPT_MS = 60 * 60_000;

interface Pending {
  state: string;
  verifier: string;
  redirect: string;
  client: GoogleClient;
  service: ConnectionServiceId;
  sending: boolean;
  again: boolean;
  expiresAt: number;
  used: boolean;
  server: Server;
  timer: NodeJS.Timeout;
  result: SignInState;
}

export interface SignInDeps {
  secrets: Pick<
    SecretStore,
    'googleClient' | 'setGoogleClient' | 'removeGoogleClient' | 'signIn'
  >;
  google: GoogleApi;
  keeper: SignInKeeper;
  connections: Pick<Connections, 'get' | 'addSignedIn' | 'signedInAgain'>;
  clock?: () => number;
}

const random = () => randomBytes(32).toString('base64url');

const serviceName = (id: ConnectionServiceId) => CONNECTION_SERVICES[id].name;

/** A plain page that shows nothing of the request. */
const page = (text: string) =>
  `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AI.Office</title><p style="font:1.1rem sans-serif;margin:2rem">${text}</p>`;

export class GoogleSignIn implements SignInService {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly deps: SignInDeps) {}

  private now(): number {
    return (this.deps.clock ?? Date.now)();
  }

  hasClient(): boolean {
    return this.deps.secrets.googleClient() !== undefined;
  }

  forgetClient(): void {
    this.deps.secrets.removeGoogleClient();
  }

  async start(sign: SignInStart): Promise<{ id: string; address: string }> {
    const { id } = sign;
    const { service, sending, again } = await this.what(sign);
    const client = this.clientFor(sign);
    this.forget(id);
    for (const [other, { expiresAt }] of this.pending) {
      if (this.now() > expiresAt + KEPT_MS) this.forget(other);
    }

    const state = random();
    const verifier = random();
    const server = createServer();
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () =>
        resolve((server.address() as AddressInfo).port)
      );
    }).catch(() => {
      throw new UpstreamError('The office could not listen on 127.0.0.1');
    });
    const redirect = `http://127.0.0.1:${port}${PATH}`;
    const timer = setTimeout(() => this.shut(server), VALID_MS);
    timer.unref();
    const pending: Pending = {
      state,
      verifier,
      redirect,
      client,
      service,
      sending,
      again,
      expiresAt: this.now() + VALID_MS,
      used: false,
      server,
      timer,
      result: { id, state: 'waiting' },
    };
    this.pending.set(id, pending);
    this.listen(id, pending, port);

    const address = new URL(GOOGLE_AUTH_URL);
    address.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirect,
      response_type: 'code',
      scope: rightsOf(service, sending)
        .map(r => r.scope)
        .join(' '),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
    }).toString();
    return { id, address: address.toString() };
  }

  status(id: string): SignInState {
    const pending = this.found(id);
    if (!pending.used && this.now() > pending.expiresAt) {
      return {
        id,
        state: 'failed',
        problem: 'That took longer than 10 minutes. Start again.',
      };
    }
    return pending.result;
  }

  async finish(id: string, address: string): Promise<SignInState> {
    const pending = this.found(id);
    const text = address.trim();
    let url: URL;
    try {
      url = new URL(text.includes('://') ? text : `http://${text}`);
    } catch {
      throw new ValidationError(
        'address',
        'That is not an address. Copy all of it from the top of the browser.'
      );
    }
    if (url.pathname !== PATH || !url.searchParams.has('state')) {
      throw new ValidationError(
        'address',
        'That is not the address Google sent you to. It starts with http://127.0.0.1 and has "code=" in it.'
      );
    }
    if (url.searchParams.get('state') !== pending.state) {
      throw new ValidationError(
        'address',
        'That address is from another sign-in. Start again and copy the new one.'
      );
    }
    if (pending.used) {
      throw new ConflictError('That address was used already');
    }
    if (this.now() > pending.expiresAt) {
      throw new ConflictError(
        'That took longer than 10 minutes. Start the sign-in again.'
      );
    }
    await this.complete(id, pending, url.searchParams);
    return pending.result;
  }

  /** Stop listening, when the office stops. */
  close(): void {
    for (const id of [...this.pending.keys()]) this.forget(id);
  }

  private shut(server: Server): void {
    server.close();
    server.closeAllConnections();
  }

  private forget(id: string): void {
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    this.shut(pending.server);
    this.pending.delete(id);
  }

  private found(id: string): Pending {
    const pending = this.pending.get(id);
    if (pending === undefined) throw new NotFoundError('Sign-in', id);
    return pending;
  }

  private listen(id: string, pending: Pending, port: number): void {
    pending.server.on('request', (req, res) => {
      // Anything on this computer can ask, also for what is no address
      const url = URL.parse(req.url ?? '/', 'http://127.0.0.1');
      const right =
        url !== null &&
        req.method === 'GET' &&
        req.headers.host === `127.0.0.1:${port}` &&
        url.pathname === PATH &&
        url.searchParams.get('state') === pending.state &&
        !pending.used &&
        this.now() <= pending.expiresAt;
      res.writeHead(right ? 200 : 404, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'",
        'Referrer-Policy': 'no-referrer',
        Connection: 'close',
      });
      if (!right) return void res.end(page('There is nothing here.'));
      res.end(
        page(
          url.searchParams.has('code')
            ? 'You can close this tab and go back to AI.Office.'
            : 'The sign-in was not finished. Close this tab and go back to AI.Office.'
        )
      );
      void this.complete(id, pending, url.searchParams);
    });
  }

  /** Once: get the tokens and add the connection, or say why not. */
  private async complete(
    id: string,
    pending: Pending,
    query: URLSearchParams
  ): Promise<void> {
    pending.used = true;
    clearTimeout(pending.timer);
    // Not at once: the page is still on its way
    pending.server.close();
    const failed = (problem: string) => {
      pending.result = { id, state: 'failed', problem };
    };
    const code = query.get('code');
    if (code === null) {
      return failed(
        query.get('error') === 'access_denied'
          ? 'You did not allow it at Google. Start again when you want to.'
          : 'Google did not finish the sign-in. Start again.'
      );
    }
    try {
      const missing = await this.exchange(id, pending, code);
      pending.result = {
        id,
        state: 'done',
        ...(missing.length === 0 ? {} : { missing }),
      };
    } catch (error) {
      failed(this.reason(pending, error));
    }
  }

  private async exchange(
    id: string,
    { client, verifier, redirect, service, sending, again }: Pending,
    code: string
  ): Promise<string[]> {
    const { access, refreshToken, scopes } = await this.deps.google.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      client_id: client.client_id,
      client_secret: client.client_secret,
    });
    if (refreshToken === undefined) {
      throw new UpstreamError(
        'Google gave no lasting sign-in. Check that the client is a "Desktop app", and start again.'
      );
    }
    const asked = rightsOf(service, sending);
    const given = asked.filter(r => scopes?.includes(r.scope) ?? true);
    const keys = {
      ...client,
      service,
      refresh_token: refreshToken,
      scopes: given.map(r => r.scope),
    };
    try {
      if (given.length === 0) {
        throw new UpstreamError(
          'Google gave none of the rights. Start again and leave the boxes ticked.'
        );
      }
      const signIn = { keys, access };
      if (again) await this.deps.connections.signedInAgain(id, signIn);
      else {
        const { url } = CONNECTION_SERVICES[service];
        await this.deps.connections.addSignedIn(id, url, signIn);
      }
    } catch (error) {
      // Nothing keeps it. Not withdrawn where another sign-in uses the grant,
      // as the one before does when signing in again failed
      await this.deps.keeper.withdraw(keys);
      throw error;
    }
    return asked.filter(r => !given.includes(r)).map(r => r.text);
  }

  private reason({ service }: Pending, error: unknown): string {
    if (error instanceof GoogleError) {
      return error.reason === 'invalid_client'
        ? 'Google did not accept the client ID and secret. Copy both again and use them as another client.'
        : `${error.message}. Start again.`;
    }
    if (error instanceof UpstreamError && error.message.startsWith('it ')) {
      return `You signed in, but ${serviceName(service)} could not be used: ${error.message}. Check that you made the client with the setup page, which turns ${serviceName(service)} on for your project, and start again.`;
    }
    return error instanceof UpstreamError || error instanceof ConflictError
      ? error.message
      : 'Something went wrong in the office. Start again.';
  }

  private async what({ id, service, sending }: SignInStart): Promise<{
    service: ConnectionServiceId;
    sending: boolean;
    again: boolean;
  }> {
    if (service !== undefined) {
      if (!('auth' in CONNECTION_SERVICES[service])) {
        throw new ValidationError('service', `${service} takes a key`);
      }
      const taken = await this.deps.connections.get(id).then(
        () => true,
        error => {
          if (error instanceof NotFoundError) return false;
          throw error;
        }
      );
      if (taken) {
        throw new ConflictError(`There is already a connection "${id}"`);
      }
      return { service, sending: sending ?? false, again: false };
    }
    const connection = await this.deps.connections.get(id);
    const kept = this.deps.secrets.signIn(id);
    if (kept === undefined) {
      throw new ValidationError('id', `${id} does not sign in with Google`);
    }
    return {
      service: kept.service as ConnectionServiceId,
      sending: sending ?? connection.sending === true,
      again: true,
    };
  }

  /** The client given now, else the one kept. */
  private clientFor({ id, clientId, clientSecret }: SignInStart): GoogleClient {
    if (clientId !== undefined || clientSecret !== undefined) {
      if (clientId?.endsWith('.apps.googleusercontent.com') !== true) {
        throw new ValidationError(
          'client_id',
          'a client ID ends in .apps.googleusercontent.com'
        );
      }
      if (
        clientSecret === undefined ||
        clientSecret.endsWith('.apps.googleusercontent.com')
      ) {
        throw new ValidationError(
          'client_secret',
          'give the client secret too'
        );
      }
      const client = { client_id: clientId, client_secret: clientSecret };
      this.deps.secrets.setGoogleClient(client);
      return client;
    }
    const kept =
      this.deps.secrets.googleClient() ?? this.deps.secrets.signIn(id);
    if (kept === undefined) {
      throw new ValidationError(
        'client_id',
        'give the ID and secret of your Google client'
      );
    }
    const { client_id, client_secret } = kept;
    return { client_id, client_secret };
  }
}
