/** Rules for a daemon other machines can reach (ticket 053). */
import { ConfigurationError } from '@svanschooten/ai-office-core/errors';
import { isLoopbackAddress } from './guards';

export interface Binding {
  host: string;
  tls?: unknown;
  trustedProxy: readonly string[];
}

/**
 * Refuse to start where others could listen in or where only the token of
 * this machine's CLI would let them in.
 */
export async function assertSafeBinding(
  { host, tls, trustedProxy }: Binding,
  hasClientToken: () => Promise<boolean>
): Promise<void> {
  if (isLoopbackAddress(host)) return;
  if (tls === undefined && trustedProxy.length === 0) {
    throw new ConfigurationError(
      `server.host is ${host}, which other machines can reach, but nothing encrypts the connection. Set server.tls (a certificate and key, or self-signed), or server.trusted_proxy for a proxy that terminates TLS, or use 127.0.0.1.`
    );
  }
  if (!(await hasClientToken())) {
    throw new ConfigurationError(
      `server.host is ${host}, which other machines can reach, but there is no token for them. Start with server.host 127.0.0.1, run \`ai-office token create --name <client> --scopes read,interact,approve\`, then set server.host again.`
    );
  }
}
