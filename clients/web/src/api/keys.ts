/**
 * The query keys of the app, and which of them an event makes stale. A key
 * is a path: invalidating `['projects', id]` also refreshes its tasks, team
 * and messages.
 */
import type { ApiEvent } from '@ai-office/contract';

export const keys = {
  status: ['office', 'status'] as const,
  snapshot: ['snapshot'] as const,
  inbox: ['inbox'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['projects', id] as const,
  plan: (id: string) => ['projects', id, 'plan'] as const,
  team: (id: string) => ['projects', id, 'team'] as const,
  proposal: (id: string) => ['projects', id, 'proposal'] as const,
  tasks: (id: string) => ['projects', id, 'tasks'] as const,
  threads: (id: string) => ['projects', id, 'threads'] as const,
  thread: (id: string, thread: string) =>
    ['projects', id, 'threads', thread] as const,
  staff: ['staff'] as const,
  positions: ['positions'] as const,
  usage: ['usage'] as const,
  audit: ['audit'] as const,
};

type Key = readonly string[];

/**
 * A query to refresh: with `exact`, that one only, else it and every query
 * under it.
 */
export interface Stale {
  queryKey: Key;
  exact?: true;
}

const all = (queryKey: Key): Stale => ({ queryKey });
const only = (queryKey: Key): Stale => ({ queryKey, exact: true });

/**
 * The queries an event may have made stale. Each is as narrow as the event
 * allows: a project's own record and list entry, say, not everything shown
 * of every project.
 */
export function staleAfter(event: ApiEvent): Stale[] {
  const id = event.project_id;
  /** Queries of the event's project; of every project when it says none. */
  const ofProject = (pick: (id: string) => Stale[]): Stale[] =>
    id === undefined ? [all(keys.projects)] : pick(id);
  const [kind, what] = event.type.split('.');
  switch (kind) {
    case 'project':
      return [
        only(keys.projects),
        // Its plan, proposal and team may have changed with it
        ...(id === undefined ? [] : [all(keys.project(id))]),
        only(keys.snapshot),
        only(keys.inbox),
        only(keys.status),
      ];
    case 'task':
      return ofProject(p => [only(keys.tasks(p))]);
    case 'staff':
      return [
        all(keys.staff),
        only(keys.inbox),
        ...ofProject(p => [only(keys.project(p)), only(keys.team(p))]),
      ];
    case 'team':
      return [
        only(keys.inbox),
        only(keys.snapshot),
        ...ofProject(p => [
          only(keys.project(p)),
          only(keys.team(p)),
          only(keys.proposal(p)),
        ]),
      ];
    case 'worker':
      return [
        only(keys.snapshot),
        only(keys.status),
        ...(id === undefined ? [] : [only(keys.team(id))]),
      ];
    case 'message':
      return [only(keys.inbox), ...ofProject(p => [all(keys.threads(p))])];
    case 'turn':
      // A finished turn changed the workers' queues; a started one only
      // what is running
      return what === 'finished'
        ? [only(keys.snapshot), only(keys.status)]
        : [only(keys.status)];
    case 'llm':
      return [all(keys.usage)];
    case 'budget':
      return [all(keys.usage), ...ofProject(p => [only(keys.project(p))])];
    case 'backend':
      return [only(keys.status)];
    case 'position':
    case 'config':
      return [only(keys.positions)];
    default:
      return [];
  }
}
