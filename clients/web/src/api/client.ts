/**
 * The API as this page uses it: same origin, signed in with the session
 * cookie. The cookie is HttpOnly, so the page never holds the token itself.
 */
import {
  ApiRequestError,
  FetchApiClient,
  UnreachableError,
} from '@svanschooten/ai-office-contract';
import { reactive, readonly } from 'vue';

export const api = new FetchApiClient({
  // The daemon refuses a cookie without it: another site can't send it
  headers: () => ({ 'x-requested-with': 'ai-office-web' }),
});

export type Scope = 'read' | 'interact' | 'approve' | 'admin';

interface SessionState {
  status: 'checking' | 'signed-in' | 'signed-out';
  /** The token's name, as signing in told it; for display only. */
  name: string | undefined;
  scopes: Scope[];
  /** Why the sign-in link this page was opened with didn't work. */
  linkError: string | undefined;
}

const WHO = 'aio.who';

const state = reactive<SessionState>({
  status: 'checking',
  name: undefined,
  scopes: [],
  linkError: undefined,
});

export const session = readonly(state);

function remember(name: string, scopes: Scope[]) {
  state.name = name;
  state.scopes = scopes;
  try {
    localStorage.setItem(WHO, JSON.stringify({ name, scopes }));
  } catch {
    // Only for display
  }
}

function recall() {
  try {
    const saved = JSON.parse(localStorage.getItem(WHO) ?? 'null') as {
      name?: string;
      scopes?: Scope[];
    } | null;
    state.name = saved?.name;
    state.scopes = saved?.scopes ?? [];
  } catch {
    state.name = undefined;
    state.scopes = [];
  }
}

/** Whether the cookie still holds a session. */
export async function checkSession(): Promise<void> {
  try {
    await api.getOfficeStatus({ timeoutMs: 10_000 });
    recall();
    state.status = 'signed-in';
  } catch (error) {
    if (isUnauthorized(error)) {
      state.status = 'signed-out';
      return;
    }
    // The daemon is down: show the app, which says so
    recall();
    state.status = 'signed-in';
  }
}

async function startSession(by: { token: string; remember: boolean } | { code: string }): Promise<void> {
  const answer = await api.postAuthSession(by);
  remember(answer.name, answer.scopes);
  state.linkError = undefined;
  state.status = 'signed-in';
}

export async function signIn(token: string, remember = false): Promise<void> {
  await startSession({ token, remember });
}

/**
 * The code of a sign-in link (`/sign-in#code=…`), taken out of the address so
 * that it stays in no history or bookmark.
 */
export function takeLinkCode(): string | undefined {
  const { pathname, search, hash } = window.location;
  if (pathname !== '/sign-in') return undefined;
  const code = new URLSearchParams(hash.slice(1)).get('code');
  if (code === null || code === '') return undefined;
  window.history.replaceState(window.history.state, '', pathname + search);
  return code;
}

/** Sign in with a link's code; what went wrong is kept for the sign-in page. */
export async function signInWithLink(code: string): Promise<void> {
  state.linkError = undefined;
  try {
    await startSession({ code });
  } catch (error) {
    state.linkError = isUnauthorized(error)
      ? 'This sign-in link was used already or is too old: it works once, within a minute. Make a new one with ai-office open.'
      : describeError(error);
  }
}

export async function signOut(): Promise<void> {
  try {
    await api.deleteAuthSession();
  } finally {
    signedOut();
  }
}

/** The daemon no longer knows this session. */
export function signedOut(): void {
  try {
    localStorage.removeItem(WHO);
  } catch {
    // Nothing to forget
  }
  state.name = undefined;
  state.scopes = [];
  state.status = 'signed-out';
}

/** Whether the session may; unknown scopes (an older sign-in) may try. */
export function may(scope: Scope): boolean {
  return state.scopes.length === 0 || state.scopes.includes(scope);
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 401;
}

/** What to tell the user about a failed request. */
export function describeError(error: unknown): string {
  if (error instanceof UnreachableError) {
    return 'The daemon is not reachable. Is it running?';
  }
  if (error instanceof ApiRequestError) {
    if (error.status === 412) {
      return 'It changed since you looked at it. Have another look and try again.';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
