/**
 * Short-lived secrets that stand in for a token and work once: the stream
 * ticket and the code of a sign-in link. Kept in memory: a restart ends them
 * all.
 */
import { hashSecret, newSecret } from './tokens';

export const TICKET_SECONDS = 30;
/** How long a sign-in link works: until the browser has opened it. */
export const LINK_SECONDS = 60;
const MAX_GRANTS = 1000;
/**
 * Most grants one token holds. Asking for more ends its own oldest, never
 * someone else's: no token can crowd the others out of `MAX_GRANTS`.
 */
export const MAX_GRANTS_PER_TOKEN = 50;

/** What a grant stands for. */
export interface Grant {
  tokenId: string;
}

export class Grants<T extends Grant = Grant> {
  private readonly grants = new Map<string, { grant: T; until: number }>();

  constructor(
    private readonly seconds: number,
    private readonly now: () => number = Date.now
  ) {}

  /** A new secret standing for the grant. */
  issue(grant: T): string {
    const own: string[] = [];
    for (const [key, held] of this.grants) {
      if (held.until <= this.now()) this.grants.delete(key);
      else if (held.grant.tokenId === grant.tokenId) own.push(key);
    }
    // Oldest first, as the map keeps them in the order they were issued
    const excess = own.length - MAX_GRANTS_PER_TOKEN + 1;
    for (const key of own.slice(0, Math.max(0, excess))) {
      this.grants.delete(key);
    }
    while (this.grants.size >= MAX_GRANTS) {
      this.grants.delete(this.grants.keys().next().value!);
    }
    const secret = newSecret();
    this.grants.set(hashSecret(secret), {
      grant,
      until: this.now() + this.seconds * 1000,
    });
    return secret;
  }

  /** What the secret stands for, while it lasts; it works only this once. */
  take(secret: string): T | undefined {
    const hash = hashSecret(secret);
    const held = this.grants.get(hash);
    this.grants.delete(hash);
    return held === undefined || held.until <= this.now()
      ? undefined
      : held.grant;
  }
}
