/** Who may use the API (tickets 051 and 052). */

export const SCOPES = ['read', 'interact', 'approve', 'admin'] as const;
export type Scope = (typeof SCOPES)[number];

/** What each scope allows. They don't include one another. */
export const SCOPE_DESCRIPTIONS: Record<Scope, string> = {
  read: 'status, projects, workers, boards, inbox, usage and events',
  interact: 'send messages to agents, answer questions',
  approve:
    'submit, approve, reject, pause, resume, cancel and archive projects; set budgets; control workers',
  admin:
    'backends, positions, tokens (of any scope, so in effect all of them), stopping the daemon',
};

/** The authenticated caller of a request. */
export interface Principal {
  /** The token it authenticated with; `local-socket` over the Unix socket. */
  tokenId: string;
  name: string;
  scopes: readonly Scope[];
  /** When set, the only projects it may touch. */
  projects?: readonly string[] | undefined;
  /** How it proved who it is. */
  via: 'token' | 'session' | 'ticket' | 'socket';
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
