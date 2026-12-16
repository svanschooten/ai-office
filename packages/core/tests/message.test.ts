import { describe, expect, it } from 'vitest';
import { replySubject } from '../src/message';

describe('the subject of an answer', () => {
  it('has one Re:, however often it was answered', () => {
    expect(replySubject('Port')).toBe('Re: Port');
    expect(replySubject(replySubject('Port'))).toBe('Re: Port');
    expect(replySubject('Re: Re: Re: Port')).toBe('Re: Port');
  });

  it('is no longer than the API takes', () => {
    expect(replySubject('x'.repeat(200))).toHaveLength(200);
  });
});
