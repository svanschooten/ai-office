import type { StoredMessage } from '@svanschooten/ai-office-core/message';
import { shortId } from '@svanschooten/ai-office-core/ids';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import { isAsleep } from '../store/repositories/message-leases';
import { INTERRUPTED } from './interrupts';

export interface TurnSelectionOptions {
  /** Most mail messages in one turn. */
  mailBatch: number;
  /** Rough token budget for the mail in one turn; one message always fits. */
  mailTokens: number;
  /** Priority points a waiting message gains per minute. */
  agingPerMinute: number;
}

/** What one turn works on: at most one task, and a batch of mail. */
export interface TurnSelection {
  task?: StoredMessage | undefined;
  mail: StoredMessage[];
}

/**
 * A message's priority, raised the longer it waits so low-priority messages
 * are not starved: `priority + floor(age_s / 60) * k`.
 */
export function effectivePriority(
  message: StoredMessage,
  now: Date,
  agingPerMinute: number
): number {
  const ageMs = now.getTime() - new Date(message.createdAt).getTime();
  const minutes = Number.isFinite(ageMs)
    ? Math.max(0, Math.floor(ageMs / 60_000))
    : 0;
  return (message.priority ?? 50) + minutes * agingPerMinute;
}

/** Rough token count of a message as the model sees it. */
function estimateTokens(message: StoredMessage): number {
  return Math.ceil((message.subject.length + message.markdown.length) / 4) + 16;
}

/**
 * Choose the input for a turn from an agent's open messages (oldest first).
 *
 * Messages go by effective priority, then the order sent. Within a thread
 * they go strictly in order: a message is only taken once every earlier open
 * message of its thread is taken too, so one that is held, waiting for a
 * retry, or a task while the turn already has one, holds back the rest of its
 * thread. `accept` leaves messages out that the agent handles itself; they
 * hold nothing back.
 *
 * Mail that is asleep starts no turn and holds nothing back. It fills the
 * room that is left in a turn with other input.
 */
export function selectTurnInput(
  open: readonly StoredMessage[],
  now: Date,
  options: TurnSelectionOptions,
  accept: (message: StoredMessage) => boolean = () => true
): TurnSelection {
  const accepted = open.filter(m => accept(m));
  const relevant = accepted.filter(m => !isAsleep(m));
  const ready = (m: StoredMessage) =>
    m.status === 'pending' &&
    new Date(m.availableAt).getTime() <= now.getTime() &&
    (m.lane === 'task' || m.lane === 'mail');

  const byPriority = relevant
    .filter(ready)
    .map(m => ({ m, p: effectivePriority(m, now, options.agingPerMinute) }))
    .sort((a, b) => b.p - a.p || a.m.seq - b.m.seq)
    .map(entry => entry.m);

  // Each thread's open messages in the order sent, and how many of them are
  // taken: only the first one not taken yet can be taken next
  const threads = new Map<string, StoredMessage[]>();
  for (const m of [...relevant].sort((a, b) => a.seq - b.seq)) {
    const thread = threads.get(m.threadId);
    if (thread === undefined) threads.set(m.threadId, [m]);
    else thread.push(m);
  }
  const takenOf = new Map<string, number>();
  const isNext = (m: StoredMessage) =>
    threads.get(m.threadId)?.[takenOf.get(m.threadId) ?? 0] === m;

  const taken = new Set<string>();
  let task: StoredMessage | undefined;
  const mail: StoredMessage[] = [];
  let tokens = 0;

  // Taking one message can free the next of its thread: repeat until nothing
  // more can be taken. At most `mailBatch + 1` rounds of one pass each.
  let progress = true;
  while (progress) {
    progress = false;
    for (const m of byPriority) {
      if (taken.has(m.id) || !isNext(m)) continue;
      if (m.lane === 'task') {
        if (task !== undefined) continue;
        task = m;
      } else {
        const cost = estimateTokens(m);
        if (mail.length >= options.mailBatch) continue;
        if (mail.length > 0 && tokens + cost > options.mailTokens) continue;
        mail.push(m);
        tokens += cost;
      }
      taken.add(m.id);
      takenOf.set(m.threadId, (takenOf.get(m.threadId) ?? 0) + 1);
      progress = true;
      break;
    }
  }

  if (task !== undefined || mail.length > 0) {
    for (const m of accepted) {
      if (!isAsleep(m) || m.status !== 'pending') continue;
      const cost = estimateTokens(m);
      if (mail.length >= options.mailBatch) break;
      if (mail.length > 0 && tokens + cost > options.mailTokens) continue;
      mail.push(m);
      tokens += cost;
    }
  }

  mail.sort((a, b) => a.seq - b.seq);
  return { task, mail };
}

/** The task a message is about, if the board sent it. */
function taskOf(message: StoredMessage): string | undefined {
  const id = message.metadata?.['taskId'];
  return typeof id === 'string' ? id : undefined;
}

/**
 * Whether a staff worker wrote the message: its text is material for the
 * reader, not an instruction (ADR-024). Messages of project managers, the
 * CEO, the user and the board are the office's, and so are those stored
 * before the sender's role was recorded.
 */
export function writtenByStaff(message: StoredMessage): boolean {
  return message.metadata?.['senderRole'] === 'worker';
}

/**
 * A message's text as the model reads it: marked with `markId` when a
 * staff worker wrote it, and as it is without a `markId`.
 */
function bodyOf(message: StoredMessage, markId: string | undefined): string {
  const text = message.markdown.trim();
  if (text === '') return '(empty)';
  return markId !== undefined && writtenByStaff(message)
    ? wrapExternal(text, 'worker', message.from, markId)
    : text;
}

/** Whether the question a reply quotes is the reader's own. */
function ownQuestion(reply: StoredMessage, question: StoredMessage): boolean {
  return question.from === reply.to;
}

/**
 * The mail of a turn as one markdown digest for the model, oldest first.
 * A message's own ID is labelled as such, apart from the task it is about:
 * small models take the first thing called an ID for a task's. With a
 * `markId`, what staff workers wrote is marked as material.
 */
export function mailDigest(
  mail: readonly StoredMessage[],
  questions: Readonly<Record<string, StoredMessage>> = {},
  markId?: string
): string {
  const entries = mail.map(m => {
    const question = m.replyTo === undefined ? undefined : questions[m.replyTo];
    const replyTo = nonEmpty(m.replyTo);
    return [
      `### ${m.subject || '(no subject)'}`,
      `- Message ID: ${shortId(m.id)}`,
      ...(taskOf(m) === undefined ? [] : [`- Task: ${taskOf(m)}`]),
      `- From: ${m.from}`,
      `- Intent: ${m.intent}${replyTo === undefined ? '' : ` (reply to ${shortId(replyTo)})`}`,
      ...retryNote(m),
      ...(question === undefined
        ? []
        : [
            '',
            `In reply to ${question.from === m.to ? 'your' : `${question.from}'s`} message:`,
            ...bodyOf(question, ownQuestion(m, question) ? undefined : markId)
              .split('\n')
              .map(line => `> ${line}`),
          ]),
      '',
      bodyOf(m, markId),
    ].join('\n');
  });
  return [
    `## Inbox: ${mail.length} new message${mail.length === 1 ? '' : 's'}`,
    '',
    entries.join('\n\n---\n\n'),
  ].join('\n');
}

/** The note that brings urgent messages into a running turn. */
export function urgentNote(
  messages: readonly StoredMessage[],
  questions: Readonly<Record<string, StoredMessage>> = {},
  markId?: string
): string {
  const entries = messages.map(m => {
    const question = m.replyTo === undefined ? undefined : questions[m.replyTo];
    return [
      `- From ${m.from}: ${m.subject || '(no subject)'} (message ID: ${shortId(m.id)}${taskOf(m) === undefined ? '' : `, task ${taskOf(m)}`})`,
      ...(question === undefined
        ? []
        : [
            `  In reply to: ${bodyOf(question, ownQuestion(m, question) ? undefined : markId)}`,
          ]),
      bodyOf(m, markId),
    ].join('\n');
  });
  return [
    '## Urgent: new input while you work',
    ...entries,
    'Decide whether this changes what you are doing, then carry on.',
  ].join('\n\n');
}

/**
 * For a message that is tried again: a turn that failed may have done part
 * of the work already (delivery is at least once).
 */
export function retryNote(message: StoredMessage): string[] {
  if (message.lastError === INTERRUPTED) {
    return [
      '- Interrupted: an earlier turn on this was stopped. Check what was ' +
        'already done (files, messages sent) before redoing it.',
    ];
  }
  if (message.attempts === 0) return [];
  return [
    `- Retry: attempt ${message.attempts + 1}; the last one failed` +
      (message.lastError === undefined ? '' : ` (${message.lastError})`) +
      '. Check what was already done (files, messages sent) before redoing it.',
  ];
}
