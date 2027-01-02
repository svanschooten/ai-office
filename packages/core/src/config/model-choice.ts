/**
 * Who follows whom for a model (ADR-040): what was chosen for this one thing,
 * else what its position or setting names, else the CEO. Everything that needs
 * a model and wasn't given one asks here.
 */
import { UnprocessableError } from '../errors';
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
 * Text that only models on your own computers saw doesn't leave them by
 * itself: where `leader` is elsewhere, the first of `saw` that is local leads
 * instead. A setting you filled in still goes before either.
 */
export function staysLocal(
  leader: ModelRef,
  saw: readonly (ModelRef | undefined)[],
  isLocal: (model: ModelRef) => boolean
): ModelRef {
  if (leader.backend !== '' && isLocal(leader)) return leader;
  const local = saw.find(m => m !== undefined && isLocal(m));
  return local === undefined
    ? leader
    : { backend: local.backend, model: local.model };
}

/**
 * A backend and its model come from one place: a model's name on another
 * provider means nothing. Half a choice is the leader's only where the leader's
 * own half agrees with it. An office from before 0.9.0 filled in the other
 * half from the leader whatever it was, and keeps doing so (`asBefore`).
 */
function pair(
  leader: ModelRef,
  choice: ModelChoice,
  asBefore: boolean
): ModelRef {
  const backend = nonEmpty(choice.backend);
  const model = nonEmpty(choice.model);
  if (backend !== undefined && model !== undefined) return { backend, model };
  const filled = {
    backend: backend ?? leader.backend,
    model: model ?? leader.model,
  };
  if (
    asBefore ||
    (filled.backend === leader.backend && filled.model === leader.model)
  ) {
    return filled;
  }
  throw new UnprocessableError(
    backend === undefined
      ? `Only the model "${model}" is named: name its backend too, or neither`
      : `Only the backend "${backend}" is named: name a model too, or neither`
  );
}

/**
 * `chosen` is the most particular first; the first that names anything is
 * taken, else `leader`, the CEO. Where `mayUse` refuses that model, the
 * leader's or `spare` is taken instead if it may be used; else the first
 * answer stands, for the caller to refuse.
 */
export function chooseModel(
  leader: ModelRef,
  chosen: readonly (ModelChoice | undefined)[],
  options: {
    mayUse?: (backend: string, model: string) => boolean;
    spare?: ModelRef | undefined;
    asBefore?: boolean;
  } = {}
): ModelRef {
  const { mayUse = () => true, spare, asBefore = false } = options;
  const choice = chosen.find(
    c => nonEmpty(c?.backend) !== undefined || nonEmpty(c?.model) !== undefined
  );
  const picked =
    choice === undefined
      ? { backend: leader.backend, model: leader.model }
      : pair(leader, choice, asBefore);
  // A CEO with no model connected has nothing to follow
  const usable = (m: ModelRef) =>
    m.backend !== '' && m.model !== '' && mayUse(m.backend, m.model);
  if (usable(picked)) return picked;
  const other = [leader, spare].find(m => m !== undefined && usable(m));
  return other === undefined
    ? picked
    : { backend: other.backend, model: other.model };
}
