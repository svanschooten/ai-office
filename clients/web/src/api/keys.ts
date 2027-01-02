/**
 * The query keys of the app, and which of them an event makes stale. A key
 * is a path: invalidating `['projects', id]` also refreshes its tasks, team
 * and messages.
 */
import type { ApiEvent } from '@svanschooten/ai-office-contract';

export const keys = {
  status: ['office', 'status'] as const,
  snapshot: ['snapshot'] as const,
  inbox: ['inbox'] as const,
  /** Under the inbox: what is told is of what waits there. */
  notifications: ['inbox', 'notifications'] as const,
  /** Whether this browser is told while the web UI is closed: read again with the rest, as it may be ended elsewhere. */
  phone: ['inbox', 'notifications', 'phone'] as const,
  /** All that are; no event tells of them. */
  phones: ['phones'] as const,
  projects: ['projects'] as const,
  /** Folders on the daemon's machine, that no event tells of. */
  folders: ['folders'] as const,
  project: (id: string) => ['projects', id] as const,
  plan: (id: string) => ['projects', id, 'plan'] as const,
  answers: (id: string) => ['projects', id, 'answers'] as const,
  /** The photos and files that were sent to it. */
  attachments: (id: string) => ['projects', id, 'attachments'] as const,
  team: (id: string) => ['projects', id, 'team'] as const,
  proposal: (id: string) => ['projects', id, 'proposal'] as const,
  tasks: (id: string) => ['projects', id, 'tasks'] as const,
  checkpoints: (id: string) => ['projects', id, 'checkpoints'] as const,
  /** Files, that no event tells of. */
  notes: (id: string) => ['projects', id, 'notes'] as const,
  notesText: (id: string, notes: string) => ['projects', id, 'notes', notes] as const,
  /** What its folder holds and what changed: a new save point tells of it, as an event of the project. */
  files: (id: string) => ['projects', id, 'files'] as const,
  /** Not under its project: nothing that happens in one changes it often. */
  hidden: (id: string) => ['hidden-files', id] as const,
  threads: (id: string) => ['projects', id, 'threads'] as const,
  thread: (id: string, thread: string) =>
    ['projects', id, 'threads', thread] as const,
  /** The user's messages with a worker, or with `ceo`. */
  chat: (worker: string) => ['workers', worker, 'chat'] as const,
  /** A worker's turns. */
  history: (worker: string) => ['workers', worker, 'history'] as const,
  /** Messages of the whole office: the latest, or those of one kind. */
  mail: ['mail'] as const,
  /** Who came and went. */
  arrivals: ['arrivals'] as const,
  /** The routines, and under them the runs of each. */
  routines: ['routines'] as const,
  routineRuns: (id: string) => ['routines', id, 'runs'] as const,
  staff: ['staff'] as const,
  positions: ['positions'] as const,
  /** The lessons of the office and of each project, and the proposals. */
  lessons: ['lessons'] as const,
  lessonsOf: (project: string | undefined) => ['lessons', 'list', project ?? ''] as const,
  lessonProposals: ['lessons', 'proposals'] as const,
  /** What the office remembers of the user, and under it the proposals. */
  memory: ['memory'] as const,
  memoryProposals: ['memory', 'proposals'] as const,
  /** The connections of the office, with their tools. */
  connections: ['connections'] as const,
  connectionServices: ['connection-services'] as const,
  /** Calls of tools that wait for you; under the inbox, where each is an item. */
  connectionCalls: ['inbox', 'connection-calls'] as const,
  connectionCall: (id: string) => ['inbox', 'connection-calls', id] as const,
  /** What a project has from outside. */
  outside: (id: string) => ['projects', id, 'outside'] as const,
  /** What its workers sent there, that no event tells of. */
  outgoing: (id: string) => ['projects', id, 'outgoing'] as const,
  usage: ['usage'] as const,
  /** One project's, or the whole office's. */
  usageOf: (project: string | undefined) => ['usage', project ?? ''] as const,
  /** Files, that no event tells of. */
  benchmarks: ['benchmarks'] as const,
  benchmarkRuns: ['benchmark-runs'] as const,
  benchmarkVerdicts: ['benchmark-verdicts'] as const,
  audit: ['audit'] as const,
  // What the settings pages show; `config` is the root of all of them
  backends: ['config', 'backends'] as const,
  // Not under config: listing models calls the provider, so no settings
  // change refetches them; they keep for a few minutes
  models: (backend: string) => ['models', backend] as const,
  // Another key or address may tell another credit; the daemon keeps it from being read too often
  credit: (backend: string) => ['config', 'credit', backend] as const,
  providers: ['config', 'providers'] as const,
  ceo: ['config', 'ceo'] as const,
  settings: ['config', 'settings'] as const,
  /** Below the settings, which say the editor. */
  desktop: ['config', 'settings', 'desktop'] as const,
  names: ['config', 'names'] as const,
  webSearch: ['config', 'web-search'] as const,
  // Not under config: no event tells of them
  doctor: ['doctor'] as const,
  execution: ['execution'] as const,
  backups: ['backups'] as const,
  log: ['daemon-log'] as const,
  tokens: ['tokens'] as const,
  browserSessions: ['browser-sessions'] as const,
  // Not under config: it is the daemon's code, which no settings change
  // alters, and it is large
  settingsSchema: ['settings-schema'] as const,
  positionDetail: (id: string) => ['config', 'positions', id] as const,
  playbooks: ['config', 'playbooks'] as const,
  playbook: (id: string) => ['config', 'playbooks', id] as const,
  messageTemplates: ['config', 'messages'] as const,
  messageTemplate: (id: string) => ['config', 'messages', id] as const,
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
/** The workers a message went between. */
export function writersOf(data: unknown): string[] {
  const { from, to } = (data ?? {}) as { from?: unknown; to?: unknown };
  return [from, to].flatMap(address =>
    typeof address === 'string' && address.startsWith('worker:') ? [address.slice('worker:'.length)] : []
  );
}

/** Those the user may have a chat with that a message went between: workers, and the CEO. */
export function chatsOf(data: unknown): string[] {
  const { from, to } = (data ?? {}) as { from?: unknown; to?: unknown };
  return [...writersOf(data), ...(from === 'ceo' || to === 'ceo' ? ['ceo'] : [])];
}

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
        all(keys.inbox),
        only(keys.status),
        // Its proposals went with it
        ...(what === 'deleted' ? [all(keys.lessons)] : []),
        // A connection says which projects have it
        ...(what === 'connections' || what === 'deleted' ? [all(keys.connections)] : []),
        // Its budget, perhaps
        ...(what === 'updated' && id !== undefined ? [only(keys.usageOf(id))] : []),
      ];
    case 'lesson':
      return [all(keys.lessons), all(keys.inbox)];
    case 'memory':
      return [all(keys.memory), all(keys.inbox)];
    case 'connection':
      // One that is gone is gone from its projects
      return [all(keys.connections), all(keys.inbox), ...ofProject(p => [only(keys.outside(p))])];
    case 'routine':
      return [all(keys.routines)];
    case 'task':
      // A checkpoint holds tasks, and comes after others
      return ofProject(p => [only(keys.tasks(p)), only(keys.checkpoints(p))]);
    case 'staff':
      return [
        all(keys.staff),
        all(keys.inbox),
        ...ofProject(p => [only(keys.project(p)), only(keys.team(p))]),
      ];
    case 'team':
      return [
        all(keys.inbox),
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
        ...(what === 'hired' || what === 'terminated' ? [only(keys.arrivals)] : []),
        ...(id === undefined ? [] : [only(keys.team(id))]),
      ];
    case 'inbox':
      return [all(keys.inbox)];
    case 'message':
      return [
        all(keys.inbox),
        all(keys.mail),
        ...chatsOf(event.data).map(w => only(keys.chat(w))),
        ...ofProject(p => [all(keys.threads(p))]),
      ];
    case 'turn':
      // A finished turn changed the workers' queues; a started one only
      // what is running. The CEO's state is in the snapshot, and no
      // worker.status_changed tells of it
      return [
        ...(what === 'finished' || event.actor === 'ceo' ? [only(keys.snapshot)] : []),
        ...(event.actor === 'ceo' ? [only(keys.chat('ceo')), all(keys.mail)] : []),
        only(keys.status),
        // It took the messages it was sent, or is done with them
        ...(event.worker_id === undefined
          ? []
          : [only(keys.chat(event.worker_id)), ...(what === 'finished' ? [all(keys.history(event.worker_id))] : [])]),
      ];
    case 'llm':
      return id === undefined ? [all(keys.usage)] : [only(keys.usageOf(undefined)), only(keys.usageOf(id))];
    case 'budget':
      // The snapshot's project says whether the office warned
      return [all(keys.usage), only(keys.snapshot), ...ofProject(p => [only(keys.project(p))])];
    case 'backend':
      return [only(keys.status), only(keys.backends)];
    case 'position':
      return [only(keys.positions), all(['config', 'positions'])];
    case 'config':
      // A file changed by hand or through the API: any settings page. The
      // CEO's also shows with the office
      return [
        only(keys.positions),
        all(['config']),
        only(keys.notifications),
        // Their limit may be another, and that of projects without a budget
        all(keys.lessons),
        // Whether facts are suggested
        all(keys.memory),
        all(keys.usage),
        ...((event.data as { file?: string } | undefined)?.file === 'ceo.yaml'
          ? [only(keys.snapshot), only(keys.status)]
          : []),
      ];
    case 'server':
      return [only(keys.settings)];
    case 'office':
      // Restarted with the settings as saved
      return what === 'restarted'
        ? [only(keys.status), only(keys.snapshot), all(['config'])]
        : [only(keys.status)];
    default:
      return [];
  }
}
