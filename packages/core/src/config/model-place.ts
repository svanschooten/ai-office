/** Where a model runs, for the rule on a project's text (ADR-036). */
import { nonEmpty } from '../text';
import type { ModelPlace } from '../text-rule';
import { isLocalServer } from './providers';

/** Ollama runs these on its own servers, though it is asked on this one. */
const RUNS_ELSEWHERE = /[:-]cloud$/i;

/**
 * Where a model runs, as far as the office can tell: by the address of its
 * backend, and by what the user marked private. A server on this network
 * that passes the text on can't be told from one that doesn't.
 */
export function placeOf(
  backend: {
    type: string;
    url?: string | undefined;
    private_models?: readonly string[] | undefined;
  },
  model: string
): ModelPlace {
  const { type, private_models: marked = [] } = backend;
  const url = nonEmpty(backend.url);
  const local =
    (url === undefined || URL.canParse(url)) && isLocalServer({ type, url });
  if (local && !RUNS_ELSEWHERE.test(model)) return 'local';
  return marked.includes('*') || marked.includes(model) ? 'private' : 'other';
}
