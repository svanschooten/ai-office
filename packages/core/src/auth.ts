/** Who may use the API (tickets 051 and 052). */

export const SCOPES = ['read', 'interact', 'approve', 'admin'] as const;
export type Scope = (typeof SCOPES)[number];

/** The authenticated caller of a request. */
export interface Principal {
  /** The token it authenticated with; `local-socket` over the Unix socket. */
  tokenId: string;
  name: string;
  scopes: readonly Scope[];
  /** When set, the only projects it may touch. */
  projects?: readonly string[] | undefined;
  /** How it proved who it is. */
  via: 'token' | 'session' | 'ticket' | 'link' | 'socket';
}

/** An access token as stored: never the token itself. */
export interface ApiToken {
  id: string;
  name: string;
  /** SHA-256 of the token, hex. */
  hash: string;
  scopes: Scope[];
  /** When set, the only projects it may touch. */
  projects?: string[] | undefined;
  /** The token the office writes for the CLI on its own machine. */
  bootstrap: boolean;
  createdAt: string;
  lastUsedAt?: string | undefined;
  expiresAt?: string | undefined;
  revokedAt?: string | undefined;
}
