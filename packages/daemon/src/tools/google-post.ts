/** Posts to Google's token host and no other: no redirects, with a time limit. */
import type { GooglePost } from '../runtime/google/api';
import { DEFAULT_WEB_POLICY, guardedFetch, readTextLimited } from './web-guard';

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 100_000;

export const googlePost: GooglePost = async (url, form) => {
  const response = await guardedFetch(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
    {
      ...DEFAULT_WEB_POLICY,
      allowlist: ['oauth2.googleapis.com'],
      max_redirects: 0,
    }
  );
  return {
    status: response.status,
    body: await readTextLimited(response, MAX_BYTES, TIMEOUT_MS),
  };
};
