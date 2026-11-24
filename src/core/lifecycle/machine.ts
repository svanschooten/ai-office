import { AIOfficeError } from '../errors';

/** Thrown when an event is not allowed in the current state. The API answers 409. */
export class InvalidTransition extends AIOfficeError {
  constructor(
    readonly entity: string,
    readonly from: string,
    readonly event: string
  ) {
    super(`Cannot ${event} a ${entity} that is ${from}`, 'INVALID_TRANSITION');
  }
}

/**
 * A lifecycle as a table: for each state, the events it accepts and the
 * state each leads to.
 */
export interface Machine<S extends string, E extends string> {
  readonly entity: string;
  readonly transitions: Readonly<Record<S, Partial<Record<E, S>>>>;
}

/** Build a machine, adding the events every non-final state accepts. */
export function defineMachine<S extends string, E extends string>(
  entity: string,
  transitions: Record<S, Partial<Record<E, S>>>
): Machine<S, E> {
  return { entity, transitions };
}

/** The state `event` leads to from `from`, or `InvalidTransition`. */
export function transition<S extends string, E extends string>(
  machine: Machine<S, E>,
  from: S,
  event: E
): S {
  const to = machine.transitions[from]?.[event];
  if (to === undefined)
    throw new InvalidTransition(machine.entity, from, event);
  return to;
}

/** Whether `event` is allowed in `from`. */
export function can<S extends string, E extends string>(
  machine: Machine<S, E>,
  from: S,
  event: E
): boolean {
  return machine.transitions[from]?.[event] !== undefined;
}

/**
 * The event that leads from one state straight to another, for requests that
 * name the state they want (`PATCH` of a status).
 */
export function eventTo<S extends string, E extends string>(
  machine: Machine<S, E>,
  from: S,
  to: S
): E {
  const table = machine.transitions[from] ?? {};
  for (const [event, target] of Object.entries(table)) {
    if (target === to) return event as E;
  }
  throw new InvalidTransition(machine.entity, from, `move to ${to}:`);
}
