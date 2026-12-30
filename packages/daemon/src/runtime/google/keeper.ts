/**
 * Keeps the sign-ins of Google connections: the refresh token in
 * secrets.yaml, the access token in memory until just before it ends.
 */
import { CONNECTION_SERVICES } from '@svanschooten/ai-office-core/connections';
import type {
  GoogleSignInKeys,
  SecretStore,
} from '@svanschooten/ai-office-core/config/secret-store';
import { UpstreamError } from '@svanschooten/ai-office-core/errors';
import type { UserNotice } from '../user-notices';
import { GoogleError, type GoogleApi } from './api';
import { sendsWith } from './rights';

/** A sign-in that just worked. */
export interface KeptSignIn {
  keys: GoogleSignInKeys;
  access: { token: string; expiresAt: number };
}

export const SIGN_IN_AGAIN = 'Sign in with Google again';

export class SignInNeededError extends UpstreamError {
  constructor() {
    super(SIGN_IN_AGAIN);
  }
}

/** Renewed this long before it ends, so a call doesn't outlive it. */
const EARLY_MS = 15 * 60_000;

/** Errors after which only signing in again helps. */
const ENDED = ['invalid_grant', 'invalid_client', 'deleted_client'];

/** Google withdraws a grant for a whole project, which a client ID starts with. */
const projectOf = (clientId: string) => clientId.split('-')[0];

export interface KeeperDeps {
  secrets: Pick<
    SecretStore,
    'signIn' | 'signedIn' | 'setSignIn' | 'removeSignIn'
  >;
  google: GoogleApi;
  notify: (notice: UserNotice & { metadata: { connection: string } }) => void;
  clock?: () => number;
}

export class SignInKeeper {
  private readonly access = new Map<string, KeptSignIn['access']>();
  private readonly renewing = new Map<string, Promise<string>>();
  /** Sign-ins that Google ended, told once. */
  private readonly ended = new Set<string>();

  constructor(private readonly deps: KeeperDeps) {}

  has(id: string): boolean {
    return this.deps.secrets.signIn(id) !== undefined;
  }

  sends(id: string): boolean {
    return sendsWith(this.deps.secrets.signIn(id)?.scopes ?? []);
  }

  keep(id: string, { keys, access }: KeptSignIn): void {
    this.deps.secrets.setSignIn(id, keys);
    this.access.set(id, access);
    this.renewing.delete(id);
    this.ended.delete(id);
  }

  /** Keep it in place of the one before, which is withdrawn at Google. */
  async replace(id: string, signIn: KeptSignIn): Promise<void> {
    const before = this.deps.secrets.signIn(id);
    this.keep(id, signIn);
    // Not when it is the same Google project's: that grant is in use
    if (before !== undefined) await this.withdraw(before);
  }

  /** Forget the access token: the next call gets a new one. */
  renew(id: string): void {
    this.access.delete(id);
  }

  /** Forget the sign-in here, without a word to Google. */
  drop(id: string): void {
    this.deps.secrets.removeSignIn(id);
    this.access.delete(id);
    this.renewing.delete(id);
    this.ended.delete(id);
  }

  /** Forget it, and withdraw it at Google unless another uses the grant. */
  async remove(id: string): Promise<void> {
    const keys = this.deps.secrets.signIn(id);
    this.drop(id);
    if (keys !== undefined) await this.withdraw(keys);
  }

  async withdraw(keys: GoogleSignInKeys): Promise<void> {
    const project = projectOf(keys.client_id);
    const shared = this.deps.secrets.signedIn().some(other => {
      const theirs = this.deps.secrets.signIn(other);
      return theirs !== undefined && projectOf(theirs.client_id) === project;
    });
    if (!shared) await this.deps.google.revoke(keys.refresh_token);
  }

  /** A token that still works; renewed once for all that ask meanwhile. */
  async accessToken(id: string, url: string): Promise<string> {
    const keys = this.deps.secrets.signIn(id);
    const service = Object.entries(CONNECTION_SERVICES).find(
      ([name]) => name === keys?.service
    )?.[1];
    // Never to another address than the one it was made for
    if (keys === undefined || service?.url !== url) {
      throw new SignInNeededError();
    }
    const known = this.access.get(id);
    const now = (this.deps.clock ?? Date.now)();
    if (known !== undefined && known.expiresAt - EARLY_MS > now) {
      return known.token;
    }
    let running = this.renewing.get(id);
    if (running === undefined) {
      running = this.refresh(id, keys).finally(() => {
        if (this.renewing.get(id) === running) this.renewing.delete(id);
      });
      this.renewing.set(id, running);
    }
    return running;
  }

  private async refresh(id: string, keys: GoogleSignInKeys): Promise<string> {
    /** Still the sign-in that was asked about: not removed or made anew. */
    const current = () =>
      this.deps.secrets.signIn(id)?.refresh_token === keys.refresh_token;
    try {
      const { access, refreshToken } = await this.deps.google.token({
        grant_type: 'refresh_token',
        refresh_token: keys.refresh_token,
        client_id: keys.client_id,
        client_secret: keys.client_secret,
      });
      if (current()) {
        if (refreshToken !== undefined && refreshToken !== keys.refresh_token) {
          this.deps.secrets.setSignIn(id, {
            ...keys,
            refresh_token: refreshToken,
          });
        }
        this.access.set(id, access);
      }
      return access.token;
    } catch (error) {
      if (!(error instanceof GoogleError) || !ENDED.includes(error.reason)) {
        throw error;
      }
      if (current()) this.tell(id);
      throw new SignInNeededError();
    }
  }

  private tell(id: string): void {
    if (this.ended.has(id)) return;
    this.ended.add(id);
    this.deps.notify({
      notify: { kind: 'problems', text: `Sign in with Google again for ${id}` },
      subject: `Sign in with Google again for ${id}`,
      markdown: `Google no longer accepts the office's sign-in for \`${id}\`, so workers go on without it. Sign in again in the web UI under **Settings, Tools**, or with \`ai-office connection sign-in ${id}\`. Its tools and projects stay as they are.\n\nIf your project at Google is in "Testing", Google ends each sign-in after 7 days.`,
      metadata: { connection: id },
    });
  }
}
