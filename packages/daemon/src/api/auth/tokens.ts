/**
 * Personal access tokens: 32 random bytes, shown once. Only a SHA-256 hash is
 * kept, so the store never holds anything that can be used to get in.
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import * as fs from 'fs';
import { ApiToken, Scope, SCOPES } from '@svanschooten/ai-office-core/auth';
import { newId } from '@svanschooten/ai-office-core/ids';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  readCredentials,
  writeCredentials,
} from '@svanschooten/ai-office-core/credentials';
import type { ApiTokenRepository } from '../../store/repositories/api-tokens';

const TOKEN_PREFIX = 'aio_';

/** How often the last use of a token or session is written down. */
export const USE_RESOLUTION_MS = 60_000;

/** A secret nobody can guess, with a prefix that says what it is. */
export function newSecret(prefix: string = ''): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export interface NewToken {
  name: string;
  scopes: readonly Scope[];
  expiresAt?: string | undefined;
  projects?: readonly string[] | undefined;
  bootstrap?: boolean | undefined;
}

export class TokenService {
  constructor(
    private readonly repository: ApiTokenRepository,
    private readonly now: () => number = Date.now
  ) {}

  /** A new token; `secret` is not stored and can't be shown again. */
  async create(input: NewToken): Promise<ApiToken & { secret: string }> {
    const secret = newSecret(TOKEN_PREFIX);
    const token: ApiToken = {
      id: newId(),
      name: input.name,
      hash: hashSecret(secret),
      scopes: SCOPES.filter(s => input.scopes.includes(s)),
      bootstrap: input.bootstrap === true,
      createdAt: new Date(this.now()).toISOString(),
      expiresAt: input.expiresAt,
      projects: input.projects === undefined ? undefined : [...input.projects],
    };
    await this.repository.insert(token);
    return { ...token, secret };
  }

  list(): Promise<ApiToken[]> {
    return this.repository.list();
  }

  /** Those that may be used now, by their id. */
  async usable(): Promise<Map<string, ApiToken>> {
    const tokens = await this.repository.list();
    return new Map(tokens.filter(t => this.isLive(t)).map(t => [t.id, t]));
  }

  revoke(id: string): Promise<boolean> {
    return this.repository.revoke(id, new Date(this.now()).toISOString());
  }

  /** Whether anyone but this machine's CLI has a token that works. */
  async hasClientToken(): Promise<boolean> {
    const tokens = await this.repository.list();
    return tokens.some(t => !t.bootstrap && this.isLive(t));
  }

  /** Whether a stored token may be used now. */
  private isLive(token: ApiToken): boolean {
    return (
      token.revokedAt === undefined &&
      (token.expiresAt === undefined ||
        Date.parse(token.expiresAt) > this.now())
    );
  }

  /** The live token a secret belongs to, compared in constant time. */
  async verify(secret: string): Promise<ApiToken | undefined> {
    const found = await this.find(secret);
    if (found === undefined || !this.isLive(found)) return undefined;
    await this.touch(found);
    return found;
  }

  /** The token with this id, if it may still be used. */
  async live(id: string): Promise<ApiToken | undefined> {
    const found = await this.repository.get(id);
    if (found === undefined || !this.isLive(found)) return undefined;
    await this.touch(found);
    return found;
  }

  /**
   * Looked up by the secret's SHA-256, then compared in constant time. The
   * lookup's timing can only tell something about the hash of what was sent,
   * never about a stored token, and it costs the same however many tokens,
   * revoked ones included, the office keeps for its audit trail.
   */
  private async find(secret: string): Promise<ApiToken | undefined> {
    const hash = hashSecret(secret);
    const found = await this.repository.findByHash(hash);
    if (found === undefined) return undefined;
    const same = timingSafeEqual(
      Buffer.from(hash, 'hex'),
      Buffer.from(found.hash, 'hex')
    );
    return same ? found : undefined;
  }

  private async touch(token: ApiToken): Promise<void> {
    const last = token.lastUsedAt;
    if (
      last !== undefined &&
      this.now() - Date.parse(last) < USE_RESOLUTION_MS
    ) {
      return;
    }
    await this.repository.used(token.id, new Date(this.now()).toISOString());
  }

  /**
   * Make sure `file` holds an admin token for the CLI on this machine. A
   * token in it that was revoked stays revoked: delete the file for a new one.
   */
  async bootstrap(file: string): Promise<void> {
    const current = readCredentials(file);
    const known = current === undefined ? undefined : await this.find(current);
    if (known !== undefined) {
      fs.chmodSync(file, 0o600);
      if (!this.isLive(known)) {
        Logger.warn(
          `API: the token in ${file} no longer works. Delete the file and restart for a new one.`
        );
      }
      return;
    }
    // An earlier one can't be recovered, so it must not keep working
    for (const token of await this.repository.list()) {
      if (token.bootstrap) await this.revoke(token.id);
    }
    const token = await this.create({
      name: 'bootstrap',
      scopes: SCOPES,
      bootstrap: true,
    });
    writeCredentials(file, token.secret);
    Logger.info(`API: wrote an admin token to ${file}`);
  }
}
