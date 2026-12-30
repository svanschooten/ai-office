/**
 * A conversation between the user and a worker, put together from the
 * office's messages. Pure. It is mail, not instant messaging: the worker
 * reads it in a turn of its own (design/GAME.md, "Chat").
 */
import type { Message } from '@svanschooten/ai-office-contract';
import type { Tone } from './states';

/** A worker's question to the user, which goes through the CEO. */
const isQuestion = (m: Message) => m.intent === 'request' && m.subject === 'Question';

export interface Sources {
  /** From the user to the worker. */
  sent: readonly Message[];
  /** From the worker to the user. */
  received: readonly Message[];
  /** From the worker to the CEO, its questions to the user among them. */
  toCeo: readonly Message[];
  /** From the CEO to the worker, the user's answers among them. */
  fromCeo: readonly Message[];
}

export interface Line {
  message: Message;
  mine: boolean;
}

/** What the two said to each other, oldest first. */
export function chatOf({ sent, received, toCeo, fromCeo }: Sources): Line[] {
  const questions = toCeo.filter(isQuestion);
  const asked = new Set(questions.map(m => m.id));
  const answers = fromCeo.filter(m => m.replyTo !== undefined && asked.has(m.replyTo));
  return [
    ...[...sent, ...answers].map(message => ({ message, mine: true })),
    ...[...received, ...questions].map(message => ({ message, mine: false })),
  ].sort((a, b) => a.message.seq - b.message.seq);
}

/** A call of a tool that asks: allowed or refused, never answered with words. */
export const isCall = ({ metadata }: Pick<Message, 'metadata'>): boolean => metadata?.['connectionCall'] !== undefined;

/** The worker's question that still waits for an answer, if one does. */
export const openQuestion = (lines: readonly Line[]): Message | undefined =>
  lines.find(l => !l.mine && l.message.status === 'awaiting_user' && !isCall(l.message))?.message;

/** What of the worker's is still in the user's inbox, questions aside. */
export const unread = (lines: readonly Line[]): Message[] =>
  lines.filter(l => !l.mine && l.message.status === 'pending').map(l => l.message);

/** How far a message of the user's has come. */
export function progressOf(
  message: Message,
  lines: readonly Line[],
  paused: boolean
): { label: string; tone: Tone } {
  if (lines.some(l => !l.mine && l.message.replyTo === message.id && l.message.intent === 'response')) {
    return { label: 'Answered', tone: 'ok' };
  }
  switch (message.status) {
    case 'pending':
      return paused
        ? { label: 'Queued until it is resumed', tone: 'paused' }
        : { label: 'Queued', tone: 'muted' };
    case 'reserved':
    case 'processing':
      return { label: 'Being read', tone: 'info' };
    case 'waiting':
      return { label: 'Taken, waits for someone else', tone: 'warn' };
    case 'completed':
      return { label: 'Read', tone: 'muted' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'muted' };
    default:
      return { label: 'Not delivered', tone: 'danger' };
  }
}

/** A subject for a message that has none: its first line. */
export function subjectOf(markdown: string): string {
  const line = markdown.trim().split('\n', 1)[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

/** The subject of an answer: however long a conversation gets, one `Re:`, and no longer than the API takes. */
export const replySubject = (subject: string): string => `Re: ${subject.replace(/^(Re: )+/, '')}`.slice(0, 200);
