/**
 * Who follows whom for a model (ADR-040): what was chosen for this one thing,
 * then what its position or setting names, then the CEO. Everything that needs
 * a model and wasn't given one asks here.
 */
import { nonEmpty } from '../text';

/** Said wherever a model is needed and none is connected. */
export const NO_MODEL =
  'No model is connected yet. Connect one with `ai-office backend connect <provider> --ceo`, or in the web UI under Settings → Backends.';

export interface ModelRef {
  backend: string;
  model: string;
}

/** A choice; either half may be left open. */
export interface ModelChoice {
  backend?: string | undefined;
  model?: string | undefined;
}

/** What a position names, as a choice. */
export function positionChoice(
  position:
    | {
        default_backend?: string | undefined;
        default_model?: string | undefined;
      }
    | undefined
): ModelChoice {
  return {
    backend: position?.default_backend,
    model: position?.default_model,
  };
}

/**
 * `chosen` is the most particular first; what they leave open is `leader`'s,
 * the CEO's. Where `mayUse` refuses that model, the leader's or `spare` is
 * taken instead if it may be used; else the first answer stands, for the
 * caller to refuse.
 */
export function chooseModel(
  leader: ModelRef,
  chosen: readonly (ModelChoice | undefined)[],
  mayUse: (backend: string, model: string) => boolean = () => true,
  spare?: ModelRef
): ModelRef {
  const first = (key: keyof ModelRef) =>
    chosen.map(c => nonEmpty(c?.[key])).find(v => v !== undefined) ??
    leader[key];
  const picked = { backend: first('backend'), model: first('model') };
  // A CEO with no model connected has nothing to follow
  const usable = (m: ModelRef) =>
    m.backend !== '' && m.model !== '' && mayUse(m.backend, m.model);
  if (usable(picked)) return picked;
  const other = [leader, spare].find(m => m !== undefined && usable(m));
  return other === undefined
    ? picked
    : { backend: other.backend, model: other.model };
}
