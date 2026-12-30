/**
 * The two calls the office makes to Google for a sign-in: to get tokens and
 * to withdraw one. What Google says is never passed on, as it may hold what
 * was sent.
 */
import { UpstreamError } from '@svanschooten/ai-office-core/errors';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

/** Posts a form: `tools/google-post.ts`, or a test's own. */
export type GooglePost = (
  url: string,
  form: Record<string, string>
) => Promise<{ status: number; body: string }>;

export interface GoogleTokenAnswer {
  access: { token: string; expiresAt: number };
  refreshToken: string | undefined;
  scopes: string[] | undefined;
}

/** Google's error code, such as `invalid_grant`. */
export class GoogleError extends UpstreamError {
  constructor(
    readonly reason: string,
    status: number
  ) {
    super(
      `Google refused (HTTP ${status}${reason === '' ? '' : `, ${reason}`})`
    );
  }
}

export class GoogleApi {
  constructor(
    private readonly send: GooglePost,
    private readonly clock: () => number = Date.now
  ) {}

  async token(form: Record<string, string>): Promise<GoogleTokenAnswer> {
    const { status, body } = await this.post(TOKEN_URL, form);
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(body) as Record<string, unknown>;
    } catch {
      // Said below
    }
    const { access_token, expires_in, refresh_token, scope, error } = data;
    if (status !== 200 || typeof access_token !== 'string') {
      // Only a short code of its own, never a text
      const reason =
        typeof error === 'string' && /^[a-z_]{1,40}$/.test(error) ? error : '';
      throw new GoogleError(reason, status);
    }
    const seconds = typeof expires_in === 'number' ? expires_in : 3600;
    return {
      access: {
        token: access_token,
        expiresAt: this.clock() + seconds * 1000,
      },
      refreshToken:
        typeof refresh_token === 'string' ? refresh_token : undefined,
      scopes: typeof scope === 'string' ? scope.split(' ') : undefined,
    };
  }

  /** Withdraw it, if Google can be reached; it is no matter if not. */
  async revoke(token: string): Promise<void> {
    await this.post(REVOKE_URL, { token }).catch(() => undefined);
  }

  private async post(url: string, form: Record<string, string>) {
    try {
      return await this.send(url, form);
    } catch {
      throw new UpstreamError('Google could not be reached');
    }
  }
}
