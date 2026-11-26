/**
 * Short-lived secrets that stand in for a token, for browsers: the session
 * cookie and the single-use stream ticket. Kept in memory: a restart ends
 * them all.
 */
import { hashSecret, newSecret } from './tokens';

export const SESSION_SECONDS = 12 * 60 * 60;
export const TICKET_SECONDS = 30;
const MAX_GRANTS = 1000;

export class Grants {
  private readonly grants = new Map<
    string,
    { tokenId: string; until: number }
  >();

  constructor(
    private readonly seconds: number,
    private readonly now: () => number = Date.now
  ) {}

  /** A new secret standing for the token. */
  issue(tokenId: string): string {
    for (const [key, grant] of this.grants) {
      if (grant.until <= this.now()) this.grants.delete(key);
    }
    while (this.grants.size >= MAX_GRANTS) {
      this.grants.delete(this.grants.keys().next().value!);
    }
    const secret = newSecret();
    this.grants.set(hashSecret(secret), {
      tokenId,
      until: this.now() + this.seconds * 1000,
    });
    return secret;
  }

  /** The token the secret stands for, while it lasts. */
  find(secret: string): string | undefined {
    const grant = this.grants.get(hashSecret(secret));
    return grant === undefined || grant.until <= this.now()
      ? undefined
      : grant.tokenId;
  }

  /** As `find`, but the secret works only this once. */
  take(secret: string): string | undefined {
    const tokenId = this.find(secret);
    this.end(secret);
    return tokenId;
  }

  end(secret: string): void {
    this.grants.delete(hashSecret(secret));
  }
}
