import { describe, it, expect } from 'vitest';
import { refersTo, resolveRef, shortId } from '../../src/core/ids';

const id = '7bd2f35f-3074-4834-905c-115a096a63ea';

describe('short ids', () => {
  it('shortens a UUID only', () => {
    expect(shortId(id)).toBe('7bd2f35f');
    expect(shortId('m1')).toBe('m1');
    expect(shortId('q-approval-team-1')).toBe('q-approval-team-1');
  });

  it('takes the id, its short form or a mistyped full id', () => {
    expect(refersTo(id, id)).toBe(true);
    expect(refersTo(id, '7bd2f35f')).toBe(true);
    expect(refersTo(id, ' #7BD2F35F ')).toBe(true);
    expect(refersTo(id, '7bd2f35f-3074-4834-905c-11a096a63ea')).toBe(true);
    expect(refersTo(id, '7bd2f35')).toBe(false);
    expect(refersTo(id, '8bd2f35f')).toBe(false);
    expect(refersTo('m1', 'm1x')).toBe(false);
  });

  it('resolves only when one id fits', () => {
    const twin = '7bd2f35f-0000-4000-8000-000000000000';
    expect(resolveRef([id, 'm1'], '7bd2f35f')).toBe(id);
    expect(resolveRef([id, twin], '7bd2f35f')).toBeUndefined();
    expect(resolveRef([id, twin], twin)).toBe(twin);
    expect(resolveRef([id], 'nope')).toBeUndefined();
  });
});
