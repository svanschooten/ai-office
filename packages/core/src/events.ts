/**
 * The event catalogue. Every meaningful state change is one event in the
 * `events` table; the same events feed the audit trail, `office watch` and
 * the API stream.
 */
import { createHash } from 'crypto';
import type { CheckOutcome } from './checks';

/**
 * Why a message died:
 * - `model`: a model call failed (the backend, the model or its output)
 * - `agent`: the agent failed on it some other way (a tool, a crash in its
 *   own code, a message it can't handle)
 * - `lease`: its turn never finished, as when the daemon stopped mid-turn
 */
export type DeadMessageCause = 'model' | 'agent' | 'store' | 'lease';

/** The data each event type carries. */
export interface EventDataMap {
  'project.created': { name?: string | undefined; rootDirectory: string };
  'project.updated': { fields: string[] };
  'project.status_changed': { from: string; to: string };
  'project.paused': Record<string, never>;
  'project.resumed': Record<string, never>;
  'project.deleted': Record<string, never>;
  'project.analyzed': { teamId: string; positions: string[] };
  'project.plan_approved': Record<string, never>;
  'project.plan_rejected': { reason: string };
  /** The required checks ran on the result, before completing the project. */
  'project.checks': ProjectChecksEventData;
  'project.completed': Record<string, never>;
  /** You accepted the result. */
  'project.accepted': Record<string, never>;
  /** You asked for a change, which is on the board as `taskId`. */
  'project.change_requested': { taskId: string };
  /** One of its checkpoints changed; `reached` and `reopened` are by the office. */
  'project.checkpoint': {
    checkpoint: string;
    what:
      | 'proposed'
      | 'added'
      | 'changed'
      | 'dropped'
      | 'reached'
      | 'approved'
      | 'change_requested'
      /** There is work for it again after it was reached. */
      | 'reopened';
    /** What it is after that. */
    status: string;
    /** The change asked for, on the board. */
    taskId?: string | undefined;
  };
  /** Its files were saved, to compare with and to go back to. */
  'project.saved': { savePoint: string; reason: string };
  /** Its files went back to a save point; `tasks` are open again or not. */
  'project.restored': { savePoint: string; before: string; tasks: string[] };
  /** Its work was put on a branch of your own git (ADR-035). */
  'project.committed': { id: string; commit: string; branch: string };
  /** That branch was pushed; `remote` is its name in your git. */
  'project.pushed': {
    id: string;
    commit: string;
    branch: string;
    remote: string;
  };
  'project.cancelled': Record<string, never>;
  'project.archived': Record<string, never>;
  'project.status_reported': StatusReport;
  'project.manager_lost': { workerId: string; reason: string };

  /** You changed a routine; `stopped` is by the office. */
  'routine.changed': {
    routine: string;
    name: string;
    what: 'added' | 'changed' | 'paused' | 'resumed' | 'removed' | 'stopped';
  };
  /** A run started, ended or was skipped. */
  'routine.run': {
    routine: string;
    run: number;
    outcome: string;
    note?: string | undefined;
  };

  /** You changed a connection; `tools` are those turned on (+) or off (-). */
  'connection.changed': {
    connection: string;
    what: 'added' | 'key' | 'tools' | 'removed';
    tools?: string[] | undefined;
  };
  /** A call of a tool that asks; never what is in it. */
  'connection.call': {
    callId: string;
    connection: string;
    tool: string;
    what:
      | 'waits'
      | 'allowed'
      | 'refused'
      /** The service asks the user something first, and the answer. */
      | 'asks'
      | 'confirmed'
      | 'denied'
      | 'sent'
      | 'failed'
      | 'unknown'
      | 'closed';
    /** The answer was remembered for the tool. */
    remember?: true | undefined;
  };
  /** What a project has from outside, after you changed it. */
  'project.connections': { connections: string[]; web: boolean };

  'task.created': TaskEventData;
  'task.updated': TaskEventData;
  /** The checks of a task ran, when it was handed in. */
  'task.checks': TaskChecksEventData;

  /** What the office remembers of the user changed; the text is not told. */
  'memory.changed': {
    action: 'added' | 'edited' | 'removed';
    factId: string;
  };
  /** The office drafted a fact from what the user typed: it waits for them. */
  'memory.proposed': { proposalId: string };
  /** The user turned it down, and it is erased. */
  'memory.rejected': { proposalId: string };

  /** A lesson was drafted from a project's reviews: it waits for the user. */
  'lesson.proposed': {
    proposalId: string;
    position: string;
    text: string;
    /** The text of the lesson it changes. */
    replaces?: string | undefined;
  };
  /** The user approved a proposal: `lesson.changed` has what was written. */
  'lesson.approved': {
    proposalId: string;
    lessonId: string;
    /** The drafted text, when the user approved another. */
    drafted?: string | undefined;
  };
  /** The user turned a proposal down. */
  'lesson.rejected': { proposalId: string; position: string; text: string };
  /** A draft was left out: it is much like one the user turned down. */
  'lesson.dropped': { position: string; text: string; like: string };
  /** The user changed what earlier reviews taught. */
  'lesson.changed': {
    action: 'added' | 'replaced' | 'edited' | 'removed';
    lessonId: string;
    position: string;
    text: string;
    /** The texts it took the place of. */
    was: string[];
  };

  'staff.requested': StaffEventData;
  'staff.approved': StaffEventData;
  'staff.rejected': StaffEventData;

  'team.proposed': { teamId: string; positions: string[] };
  'team.approved': { teamId: string };
  'team.rejected': { teamId: string; reason?: string | undefined };
  /** The user changed the proposal. */
  'team.overridden': {
    teamId: string;
    operation: string;
    slotId?: string | undefined;
    templateId?: string | undefined;
    detail?: unknown;
  };
  'team.status_changed': { teamId: string; from: string; to: string };
  'team.updated': { teamId: string; fields: string[] };

  'worker.hired': {
    name: string;
    position: string;
    teamId?: string | undefined;
  };
  'worker.recovered': { name: string; position: string };
  'worker.status_changed': { from?: string | undefined; to: string };
  'worker.terminated': { name: string };
  /** Moved to another version of its template, or of its playbooks. */
  'worker.reloaded': {
    from?: string | undefined;
    to: string;
    /** The playbook versions it moved to, by id, when they changed. */
    playbooks?: Record<string, string> | undefined;
  };

  'message.sent': MessageEventData;
  'message.delivered': MessageEventData;
  /** Something new waits in the user's inbox. */
  'inbox.added': { messageId: string; subject: string };
  'message.failed': MessageEventData & {
    reason: string;
    /** It won't be tried again; the user was told. */
    dead?: boolean | undefined;
    /** Why it died; set when `dead`. */
    cause?: DeadMessageCause | undefined;
  };
  /** One that waited for the user was settled. */
  'message.closed': MessageEventData & {
    /** `completed`: what it told of is over; `cancelled`: dismissed. */
    status: 'completed' | 'cancelled';
  };

  'turn.started': TurnEventData;
  'turn.finished': TurnEventData & {
    ok: boolean;
    durationMs: number;
    error?: string | undefined;
    /** It reached its limit on steps or tokens. */
    cutShort?: true | undefined;
  };
  /** An answer claimed a call that did not run. */
  'turn.unbacked_claim': {
    turnId: string;
    /** The tools it said were called. */
    unbacked: string[];
    /** Whether it held a tool call written as text. */
    markup: boolean;
  };

  'llm.call': {
    backend: string;
    model: string;
    durationMs: number;
    ok: boolean;
    error?: string | undefined;
    /** Token usage, when the backend reports it. */
    inputTokens?: number | undefined;
    outputTokens?: number | undefined;
    /** Input tokens served from the provider's prompt cache. */
    cachedTokens?: number | undefined;
    /** Input tokens written to that cache. */
    cacheWriteTokens?: number | undefined;
  };
  'tool.call': {
    tool: string;
    durationMs: number;
    ok: boolean;
    error?: string | undefined;
  };

  'backend.unavailable': {
    backend: string;
    model?: string | undefined;
    reason: string;
    error: string;
  };
  'backend.resumed': { backend: string };

  'budget.exceeded': { scope: string; limit: number; used: number };
  'budget.warning': { scope: string; limit: number; used: number };
  'position.updated': {
    positionId: string;
    level: string;
    /** Unset when the template was removed. */
    version?: string | undefined;
    /** Set when the template opens the sandbox's network. */
    network?: 'egress' | 'own_network' | undefined;
    /** The sandbox images the template names. */
    images?: string[] | undefined;
  };
  /**
   * The daemon started. With `error` it could not use the saved settings, and
   * runs with the previous value of `refused`, or all of them when it is empty.
   */
  'office.started': {
    refused?: string[] | undefined;
    error?: string | undefined;
    /** New `server` settings are on trial until then. */
    trial_until?: string | undefined;
  };
  /**
   * No new turns start; the office restarts once they are done (`quiet`) or
   * after the shutdown grace (`now`).
   */
  'office.restarting': { when: 'quiet' | 'now' };
  /**
   * Started again in the same process, with the settings as saved. With
   * `error` it could not, and runs with the previous value of `refused`.
   */
  'office.restarted': {
    refused?: string[] | undefined;
    error?: string | undefined;
    /** New `server` settings are on trial until then. */
    trial_until?: string | undefined;
  };
  /**
   * New `server` settings that were on trial are kept, or the ones before
   * come back: `asked` by a client, or `expired` as none said they work.
   */
  'server.trial':
    { state: 'kept' } | { state: 'undone'; reason: 'asked' | 'expired' };
  /**
   * Called off before the office stopped, so it gives out turns again:
   * `asked` by a client, or `invalid_settings` when the settings saved
   * meanwhile don't load (`error` says why).
   */
  'office.restart_cancelled': {
    reason: 'asked' | 'invalid_settings';
    error?: string | undefined;
  };
  'config.updated': {
    file: string;
    key?: string | undefined;
    /** The settings a client changed, by top-level key. */
    keys?: string[] | undefined;
    /** Those that give workers more reach, which the user agreed to. */
    confirmed?: string[] | undefined;
    action: string;
  };
  'api.mutation': ApiMutation;
}

/** A change asked for through the API, and how it ended. */
export interface ApiMutation {
  method: string;
  path: string;
  /** The declared route, e.g. `/projects/:id/approve-plan`. */
  route: string;
  /** What it was about. */
  resourceId?: string | undefined;
  /** The response status. */
  status: number;
  /** The name and id of the token that asked. */
  token: string;
  tokenId: string;
}

/** A project manager's report. */
export interface StatusReport {
  status: string;
  done: string;
  next: string;
  blockers: string;
  risks: string;
}

export interface TaskEventData {
  taskId: string;
  from?: string | undefined;
  to: string;
  owner?: string | undefined;
}

export interface TaskChecksEventData {
  taskId: string;
  owner?: string | undefined;
  /** Whether failed required checks sent the task straight back. */
  sentBack: boolean;
  results: CheckEventResult[];
}

export interface ProjectChecksEventData {
  /** Whether none failed, so that the project could be completed. */
  passed: boolean;
  results: CheckEventResult[];
}

export interface CheckEventResult {
  id: string;
  outcome: CheckOutcome;
  required: boolean;
  exitCode?: number | undefined;
  durationMs?: number | undefined;
}

export interface StaffEventData {
  requestId: string;
  positionId: string;
  count: number;
  /** The worker being replaced. */
  replaces?: string | undefined;
}

export interface TurnEventData {
  /** The first message of the turn: its task, or else its first mail. */
  messageId: string;
  /** `task` or `mail`. */
  messageType: string;
  turnId?: string | undefined;
  /** Every message the turn claimed. */
  messageIds?: string[] | undefined;
}

export interface MessageEventData {
  messageId: string;
  from: string;
  to: string;
  intent: string;
  subject: string;
}

export type EventType = keyof EventDataMap;

export const EVENT_TYPES = [
  'project.created',
  'project.updated',
  'project.status_changed',
  'project.paused',
  'project.resumed',
  'project.deleted',
  'project.analyzed',
  'project.plan_approved',
  'project.plan_rejected',
  'project.checks',
  'project.completed',
  'project.accepted',
  'project.change_requested',
  'project.checkpoint',
  'project.saved',
  'project.restored',
  'project.committed',
  'project.pushed',
  'project.cancelled',
  'project.archived',
  'project.status_reported',
  'project.manager_lost',
  'routine.changed',
  'routine.run',
  'connection.changed',
  'connection.call',
  'project.connections',
  'task.created',
  'task.updated',
  'task.checks',
  'memory.changed',
  'memory.proposed',
  'memory.rejected',
  'lesson.proposed',
  'lesson.dropped',
  'lesson.approved',
  'lesson.rejected',
  'lesson.changed',
  'staff.requested',
  'staff.approved',
  'staff.rejected',
  'team.proposed',
  'team.approved',
  'team.rejected',
  'team.overridden',
  'team.status_changed',
  'team.updated',
  'worker.hired',
  'worker.recovered',
  'worker.status_changed',
  'worker.terminated',
  'worker.reloaded',
  'message.sent',
  'message.delivered',
  'inbox.added',
  'message.failed',
  'message.closed',
  'turn.started',
  'turn.finished',
  'turn.unbacked_claim',
  'llm.call',
  'tool.call',
  'backend.unavailable',
  'backend.resumed',
  'budget.exceeded',
  'budget.warning',
  'position.updated',
  'office.started',
  'office.restarting',
  'office.restarted',
  'office.restart_cancelled',
  'server.trial',
  'config.updated',
  'api.mutation',
] as const satisfies readonly EventType[];

/** What a caller emits. The store adds `seq`, `ts` and the hashes. */
export type EventInput<T extends EventType = EventType> = {
  [K in T]: {
    type: K;
    /** Who caused it: `ceo`, `user`, `system`, `api` or `worker:<id>`. */
    actor: string;
    projectId?: string | undefined;
    workerId?: string | undefined;
    data: EventDataMap[K];
  };
}[T];

/** A committed event. */
export type OfficeEvent<T extends EventType = EventType> = EventInput<T> & {
  seq: number;
  ts: string;
  prevHash: string;
  hash: string;
};

/** Anything that records events. */
export interface EventSink {
  emit<T extends EventType>(event: EventInput<T>): Promise<unknown>;
}

/** An event sink that drops everything, for code without an office. */
export const NO_EVENTS: EventSink = {
  emit: () => Promise.resolve(undefined),
};

/** The `prev_hash` of the first event. */
export const GENESIS_HASH = '0'.repeat(64);

/**
 * JSON with object keys sorted at every level, so equal values always
 * serialize the same way. `undefined` fields are left out.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(v => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** The hashed part of an event: everything except the hashes. */
export interface HashedFields {
  seq: number;
  ts: string;
  type: string;
  actor: string;
  projectId?: string | null | undefined;
  workerId?: string | null | undefined;
  data: unknown;
}

/** `sha256(prev_hash || canonical(event))`, hex encoded. */
export function hashEvent(prevHash: string, event: HashedFields): string {
  const canonical = canonicalJson({
    seq: event.seq,
    ts: event.ts,
    type: event.type,
    actor: event.actor,
    project_id: event.projectId ?? null,
    worker_id: event.workerId ?? null,
    data: event.data ?? null,
  });
  return createHash('sha256').update(prevHash).update(canonical).digest('hex');
}
