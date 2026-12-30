/**
 * Browser sessions: what a browser trades a token for, as its cookie. Kept in
 * the database by their hash only, so that a restart signs nobody out.
 */
import type { BrowserSession } from '@svanschooten/ai-office-core/auth';
import { newId } from '@svanschooten/ai-office-core/ids';
import type { AuthSessionRepository } from '../../store/repositories/auth-sessions';
import { hashSecret, newSecret, USE_RESOLUTION_MS } from './tokens';

export const SESSION_SECONDS = 12 * 60 * 60;
const DAY_SECONDS = 24 * 60 * 60;
/** How long a remembered browser may go unused. */
export const REMEMBERED_SECONDS = 30 * DAY_SECONDS;
/** Its longest, however much it is used: no session renews itself for ever. */
export const MAX_REMEMBERED_SECONDS = 365 * DAY_SECONDS;
/**
 * Most sessions one token holds. Another ends its own oldest, never someone
 * else's.
 */
export const MAX_SESSIONS_PER_TOKEN = 50;
const MAX_CLIENT = 300;

export class Sessions {
  constructor(
    private readonly repository: AuthSessionRepository,
    private readonly now: () => number = Date.now
  ) {}

  /** A new session of the token; `secret` is not stored. */
  async start(
    tokenId: string,
    {
      client,
      remember = false,
      onComputer = false,
    }: {
      client?: string | undefined;
      remember?: boolean | undefined;
      onComputer?: boolean | undefined;
    } = {}
  ): Promise<BrowserSession & { secret: string }> {
    const now = this.now();
    const at = new Date(now).toISOString();
    await this.repository.deleteExpired(at);
    const secret = newSecret();
    const session: BrowserSession = {
      id: newId(),
      hash: hashSecret(secret),
      tokenId,
      // Whoever signs in chooses it, and a terminal may show it
      client: client?.replace(/[^\x20-\x7e]/g, '?').slice(0, MAX_CLIENT),
      remembered: remember,
      onComputer,
      createdAt: at,
      lastUsedAt: at,
      expiresAt: remember
        ? rememberedUntil(now, now)
        : new Date(now + SESSION_SECONDS * 1000).toISOString(),
    };
    await this.repository.insert(session);
    await this.repository.deleteOldest(tokenId, MAX_SESSIONS_PER_TOKEN);
    return { ...session, secret };
  }

  /** The session a cookie holds, while it lasts. Its token may have ended. */
  async find(secret: string): Promise<BrowserSession | undefined> {
    const found = await this.repository.findByHash(hashSecret(secret));
    if (found === undefined || !this.isLive(found)) return undefined;
    await this.touch(found);
    return found;
  }

  /** Whether the session with this id still lasts. */
  async lasts(id: string): Promise<boolean> {
    const found = await this.repository.get(id);
    return found !== undefined && this.isLive(found);
  }

  /** Whether the session with this id is on the office's own computer. */
  async isOnComputer(id: string): Promise<boolean> {
    const found = await this.repository.get(id);
    return found !== undefined && this.isLive(found) && found.onComputer;
  }

  setOnComputer(id: string, onComputer: boolean): Promise<void> {
    return this.repository.setOnComputer(id, onComputer);
  }

  /** Those that still last; the token of one may have ended. */
  async list(): Promise<BrowserSession[]> {
    return (await this.repository.list()).filter(s => this.isLive(s));
  }

  /** End one from elsewhere; false when there is none with this id. */
  endById(id: string): Promise<boolean> {
    return this.repository.delete(id);
  }

  /** Sign out: end the session a cookie holds. */
  end(secret: string): Promise<void> {
    return this.repository.deleteByHash(hashSecret(secret));
  }

  private isLive(session: BrowserSession): boolean {
    return Date.parse(session.expiresAt) > this.now();
  }

  private async touch(session: BrowserSession): Promise<void> {
    const now = this.now();
    if (now - Date.parse(session.lastUsedAt) < USE_RESOLUTION_MS) return;
    await this.repository.used(
      session.id,
      new Date(now).toISOString(),
      session.remembered
        ? rememberedUntil(now, Date.parse(session.createdAt))
        : session.expiresAt
    );
  }
}

/** When a remembered session used `now` ends, unless it is used again. */
function rememberedUntil(now: number, createdAt: number): string {
  return new Date(
    Math.min(
      now + REMEMBERED_SECONDS * 1000,
      createdAt + MAX_REMEMBERED_SECONDS * 1000
    )
  ).toISOString();
}
