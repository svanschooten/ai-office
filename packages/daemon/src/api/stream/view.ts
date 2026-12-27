/** An event as the API shows it, and who may see which. */
import type { Principal } from '@svanschooten/ai-office-core/auth';
import {
  EVENT_TYPES,
  EventType,
  OfficeEvent,
} from '@svanschooten/ai-office-core/events';

export interface EventView {
  seq: number;
  ts: string;
  type: EventType;
  actor: string;
  project_id?: string | undefined;
  worker_id?: string | undefined;
  data: unknown;
}

export function eventView(event: OfficeEvent): EventView {
  return {
    seq: event.seq,
    ts: event.ts,
    type: event.type,
    actor: event.actor,
    project_id: event.projectId,
    worker_id: event.workerId,
    data: event.data,
  };
}

/** About what only `admin` manages: tokens, backends and templates. */
const ADMIN_EVENTS: readonly EventType[] = [
  'api.mutation',
  'config.updated',
  'position.updated',
];

/**
 * The types a caller asked for that it may see; undefined for all of them.
 * An empty list means none.
 */
export function visibleTypes(
  principal: Principal,
  asked: readonly EventType[] | undefined
): readonly EventType[] | undefined {
  if (principal.scopes.includes('admin') && principal.projects === undefined) {
    return asked;
  }
  return (asked ?? EVENT_TYPES).filter(t => !ADMIN_EVENTS.includes(t));
}
