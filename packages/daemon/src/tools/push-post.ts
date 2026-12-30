/** Posts to the push services of browsers and to nobody else: no redirects, with a time limit. */
import { PUSH_SERVICES, type PushPost } from '../runtime/push/phones';
import { DEFAULT_WEB_POLICY, guardedFetch } from './web-guard';

const TIMEOUT_MS = 20_000;

export const pushPost: PushPost = async (url, headers, body) => {
  const response = await guardedFetch(
    url,
    {
      method: 'POST',
      headers,
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
    {
      ...DEFAULT_WEB_POLICY,
      allowlist: [...PUSH_SERVICES],
      max_redirects: 0,
    }
  );
  await response.body?.cancel().catch(() => undefined);
  return response.status;
};
