import { isIP } from 'net';
import { DEFAULT_URLS } from '@svanschooten/ai-office-core/config/providers';
import { isPrivateAddress } from '../../tools/web-guard';

/**
 * Whether a backend is a server on this machine or network. A name that is
 * not an address is taken for one when it has no dot, or an ending that is
 * for that.
 */
export function isLocalServer({
  type,
  url = DEFAULT_URLS[type as keyof typeof DEFAULT_URLS],
}: {
  type: string;
  url?: string | undefined;
}): boolean {
  if (url === undefined) return true;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) !== 0) return isPrivateAddress(host);
  return (
    !host.includes('.') ||
    /\.(local|localhost|lan|home|internal|home\.arpa)$/.test(host)
  );
}
