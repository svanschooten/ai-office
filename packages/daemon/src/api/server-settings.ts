/**
 * What a client's change to the `server` settings is checked for beyond the
 * schema: what can't work, and what opens the office further, which the user
 * has to agree to (ADR-027).
 */
import { ValidationError } from '@ai-office/core/errors';
import { resolvePath } from '@ai-office/core/paths';
import type { ServerSettings } from '../runtime/server-trial';
import type { Risk } from '../runtime/settings-guard';
import { isLoopbackAddress, proxyMatcher } from './guards';
import { loadCertificate } from './tls';

const list = (value: ServerSettings['trusted_proxy']): string[] =>
  Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];

/** What the change opens further than `was` did. */
export function serverRisks(was: ServerSettings, is: ServerSettings): Risk[] {
  const risks: Risk[] = [];
  const add = (at: string, message: string) =>
    risks.push({ path: at, message });
  const open = !isLoopbackAddress(is.host);
  if (open && is.host !== was.host) {
    add(
      'server.host',
      `Other machines that reach ${is.host} can connect to the office, and use it with a token.`
    );
  }
  if (open && is.tls === undefined && was.tls !== undefined) {
    add(
      'server.tls',
      'The office itself no longer encrypts connections: only your proxy does.'
    );
  }
  const believed = list(is.trusted_proxy).filter(
    address => !list(was.trusted_proxy).includes(address)
  );
  if (is.trusted_proxy === true && was.trusted_proxy !== true) {
    believed.push('any program on this machine');
  }
  if (believed.length > 0) {
    add(
      'server.trusted_proxy',
      `The office believes ${believed.join(', ')} about who is calling, and that the connection is encrypted. Only name your own proxy.`
    );
  }
  const origins = is.cors_origins.filter(o => !was.cors_origins.includes(o));
  if (origins.length > 0) {
    add(
      'server.cors_origins',
      `Web pages of ${origins.join(', ')} may call the office from a browser. Only add sites you control.`
    );
  }
  const names = is.allowed_hosts.filter(h => !was.allowed_hosts.includes(h));
  if (names.length > 0) {
    add(
      'server.allowed_hosts',
      `The office also answers to ${names.join(', ')}. Whoever controls such a name can have a web page reach the office through your browser, so only add your own.`
    );
  }
  if (is.socket === true && was.socket !== true) {
    add(
      'server.socket',
      'Every program that runs as your user on this machine can use the office with all rights, without a token.'
    );
  }
  return risks;
}

/** Refuse what can't work, or would have the daemon remove a file elsewhere. */
export function checkServer(
  was: ServerSettings,
  is: ServerSettings,
  home: string,
  env: NodeJS.ProcessEnv = process.env
): void {
  const port = env['AI_OFFICE_PORT'];
  if (is.port !== was.port && port !== undefined && port !== '') {
    throw new ValidationError(
      'server.port',
      `has no effect: the office was started with AI_OFFICE_PORT=${port}, which overrides it`
    );
  }
  if (typeof is.socket === 'string' && is.socket !== was.socket) {
    throw new ValidationError(
      'server.socket',
      'must be true or false; a path can only be set in config.yaml'
    );
  }
  const proxies = list(is.trusted_proxy);
  try {
    proxyMatcher(proxies);
  } catch (error) {
    throw new ValidationError(
      'server.trusted_proxy',
      error instanceof Error ? error.message : String(error)
    );
  }
  if (
    !isLoopbackAddress(is.host) &&
    is.tls === undefined &&
    is.trusted_proxy !== true &&
    proxies.length === 0
  ) {
    throw new ValidationError(
      'server.host',
      `${is.host} can be reached from other machines, but nothing encrypts the connection. Set server.tls too, or server.trusted_proxy for a proxy that terminates TLS.`
    );
  }
  if (typeof is.tls === 'object') {
    try {
      loadCertificate({
        cert: resolvePath(is.tls.cert, home),
        key: resolvePath(is.tls.key, home),
      });
    } catch (error) {
      throw new ValidationError(
        'server.tls',
        error instanceof Error ? error.message : String(error)
      );
    }
  }
}
