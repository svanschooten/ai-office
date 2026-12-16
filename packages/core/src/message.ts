/**
 * The one message type. The bus, the store, the inboxes and the agents' work
 * queues all use it; a message is a row in the `messages` table (ADR-005,
 * ticket 023).
 */

/**
 * Where a message goes:
 * - `ceo`, `user`
 * - `worker:<id>` or `worker:<name>`: one worker
 * - `position:<position>@<project>`: every worker in that position and project
 * - `pm:<project>`: one project manager: the sender's workstream's, else the
 *   lead
 * - `project:<id>`: the CEO and every worker of that project
 */
export type Address =
  | 'ceo'
  | 'user'
  | `project:${string}`
  | `worker:${string}`
  | `position:${string}`
  | `pm:${string}`;

/** How the recipient treats it: work to do, mail to read, or a control signal. */
export type MessageLane = 'task' | 'mail' | 'control';

export type MessageIntent =
  | 'inform'
  | 'request'
  | 'delegate'
  | 'response'
  | 'approval'
  | 'escalation'
  | 'notification';

/**
 * Where a message is in its life.
 *
 * `pending` waits for its recipient; `reserved` is leased by a turn (and
 * `processing`, from before leases, is treated the same); `awaiting_user` is
 * a question the user has to answer; `waiting` is a task parked until the
 * reply to a question it asked arrives. The rest are final: `dead` failed
 * `max_attempts` times.
 */
export type MessageStatus =
  | 'pending'
  | 'reserved'
  | 'processing'
  | 'waiting'
  | 'awaiting_user'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'dead';

/** Statuses of a message that still needs its recipient. */
export const OPEN_STATUSES = [
  'pending',
  'reserved',
  'processing',
  'waiting',
] as const satisfies readonly MessageStatus[];

export interface Message {
  id: string;
  from: Address;
  to: Address;
  intent: MessageIntent;
  subject: string;
  markdown: string;
  createdAt: string;

  /** Defaults to `task` for requests and delegations, `mail` otherwise. */
  lane?: MessageLane | undefined;
  /** The conversation this belongs to. Defaults to the message it replies to, or itself. */
  threadId?: string | undefined;
  replyTo?: string | undefined;
  priority?: number | undefined;
  projectId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
}

/** A message as stored, with its delivery state. */
export interface StoredMessage extends Message {
  /** Strictly increasing; the order messages were sent in. */
  seq: number;
  lane: MessageLane;
  threadId: string;
  status: MessageStatus;
  /** Failed delivery or processing attempts so far. */
  attempts: number;
  /** How often a turn left this mail for later (not a failure). */
  deferrals: number;
  /** Not to be picked up before this time. */
  availableAt: string;
  /** Until when a turn holds this message. */
  leaseUntil?: string | undefined;
  /** The turn that holds it. */
  leaseId?: string | undefined;
  /** Why the last attempt failed. */
  lastError?: string | undefined;
  /** When the recipient took it; unset until then. */
  deliveredAt?: string | undefined;
  updatedAt: string;
}

/** A message in someone's inbox. */
export interface InboxMessage extends Message {
  status: MessageStatus;
  receivedAt: string;
}

/** The lane a message gets when it names none. */
export function defaultLane(intent: MessageIntent): MessageLane {
  return intent === 'request' || intent === 'delegate' ? 'task' : 'mail';
}

/** The longest subject the API takes. */
const SUBJECT_LENGTH = 200;

/** The subject of an answer: however long a conversation gets, one `Re:`. */
export function replySubject(subject: string): string {
  return `Re: ${subject.replace(/^(Re: )+/, '')}`.slice(0, SUBJECT_LENGTH);
}
