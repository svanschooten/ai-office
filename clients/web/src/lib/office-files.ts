/** Agreeing to the files a folder already holds that the office will follow. */
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { computed, ref, type Ref } from 'vue';

export type HeldFile = ApiRequestError['details'][number];

/**
 * `held` lists them once the daemon refused the folder for them, until another
 * is given. `accept` goes with each request: it agrees to those that are shown.
 */
export function useOfficeFiles(error: Readonly<Ref<unknown>>, folder: () => string) {
  /** The folder the last refusal was about. */
  const refused = ref('');
  const held = computed<readonly HeldFile[]>(() =>
    error.value instanceof ApiRequestError &&
    error.value.code === 'confirmation_required' &&
    refused.value === folder().trim()
      ? error.value.details
      : []
  );
  function accept(): { acceptOfficeFiles?: true } {
    const agreed = held.value.length > 0;
    refused.value = folder().trim();
    return agreed ? { acceptOfficeFiles: true } : {};
  }
  return { held, accept };
}
