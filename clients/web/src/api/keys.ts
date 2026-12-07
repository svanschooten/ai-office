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

/** The queries an event may have made stale. */
export function staleAfter(event: ApiEvent): Key[] {
  const project = event.project_id;
  const ofProject = (...rest: string[]): Key[] =>
    project === undefined ? [keys.projects] : [['projects', project, ...rest]];
  const [kind] = event.type.split('.');
  switch (kind) {
    case 'project':
      return [keys.projects, keys.snapshot, keys.inbox, keys.status];
    case 'task':
      return ofProject('tasks');
    case 'staff':
      return [keys.staff, keys.inbox, ...ofProject()];
    case 'team':
      return [keys.inbox, keys.snapshot, ...ofProject()];
    case 'worker':
      return [keys.snapshot, keys.status];
    case 'message':
      return [keys.inbox, ...ofProject('threads')];
    case 'turn':
      return [keys.snapshot, keys.status];
    case 'llm':
      return [keys.usage];
    case 'budget':
      return [keys.usage, ...ofProject()];
    case 'backend':
      return [keys.status];
    case 'position':
    case 'config':
      return [keys.positions];
    default:
      return [];
  }
}
