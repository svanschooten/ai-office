import { Authenticator } from '../../src/api/auth/authenticator';
import { TokenService } from '../../src/api/auth/tokens';
import type { Scope } from '../../src/core/auth';
import { SCOPES } from '../../src/core/auth';
import { readCredentials } from '../../src/core/credentials';
import { OfficeDatabase } from '../../src/store/office-database';

/** Authentication over an in-memory store, with a way to get a token. */
export async function testAuth(database = new OfficeDatabase(':memory:')) {
  await database.initializeSchema();
  const auth = new Authenticator(new TokenService(database.apiTokens));
  const token = async (scopes: readonly Scope[] = SCOPES) =>
    (await auth.tokens.create({ name: 'test', scopes })).secret;
  return { auth, token, database };
}

/** The header a client on the office's own machine sends. */
export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

/** The header for the office running in `home`. */
export function officeHeaders(home: string): { Authorization: string } {
  return bearer(readCredentials(`${home}/credentials`)!);
}
