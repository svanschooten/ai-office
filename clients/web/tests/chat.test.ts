import type { Message } from '@svanschooten/ai-office-contract';
import { describe, expect, it } from 'vitest';
import { chatOf, isCall, openQuestion, progressOf, subjectOf, unread } from '@/lib/chat';

const message = (id: string, seq: number, more: Partial<Message> = {}) =>
  ({ id, seq, subject: 'Hello', markdown: id, intent: 'request', status: 'completed', ...more }) as Message;

describe('a chat with a worker', () => {
  const lines = chatOf({
    sent: [message('ask', 1), message('later', 6, { status: 'pending' })],
    received: [message('reply', 3, { intent: 'response', replyTo: 'ask', status: 'pending' })],
    toCeo: [
      message('q', 4, { subject: 'Question' }),
      message('q2', 7, { subject: 'Question', status: 'awaiting_user' }),
      message('plan', 2, { subject: 'Submit Plan' }),
    ],
    fromCeo: [
      message('a', 5, { intent: 'response', replyTo: 'q' }),
      message('other', 8, { intent: 'response', replyTo: 'plan' }),
    ],
  });

  it("has both sides in order, with the questions and answers that went through the CEO, not the CEO's own", () => {
    expect(lines.map(l => `${l.mine ? 'me' : 'it'}: ${l.message.id}`)).toEqual([
      'me: ask', 'it: reply', 'it: q', 'me: a', 'me: later', 'it: q2',
    ]);
  });

  it('knows the question that is open and what is still in the inbox', () => {
    expect(openQuestion(lines)?.id).toBe('q2');
    expect(unread(lines).map(m => m.id)).toEqual(['reply']);
  });

  it('takes no call of a tool for a question to answer', () => {
    const call = message('c', 9, { status: 'awaiting_user', metadata: { connectionCall: 'c' } });
    expect(isCall(call)).toBe(true);
    expect(openQuestion([{ message: call, mine: false }])).toBeUndefined();
  });

  it('says how far a message has come', () => {
    const label = (m: Message, paused = false) => progressOf(m, lines, paused).label;
    expect(label(message('ask', 1))).toBe('Answered');
    expect(label(message('x', 1))).toBe('Read');
    expect(label(message('x', 1, { status: 'pending' }))).toBe('Queued');
    expect(label(message('x', 1, { status: 'pending' }), true)).toBe('Queued until it is resumed');
    expect(label(message('x', 1, { status: 'reserved' }))).toBe('Being read');
    expect(label(message('x', 1, { status: 'dead' }))).toBe('Not delivered');
  });

  it('takes the first line as the subject, cut to fit', () => {
    expect(subjectOf('\n Which port?\nAnd why?')).toBe('Which port?');
    expect(subjectOf('x'.repeat(300))).toHaveLength(60);
  });
});
