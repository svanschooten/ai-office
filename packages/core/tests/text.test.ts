import { describe, expect, it } from 'vitest';
import { nonEmpty } from '../src/text';

describe('nonEmpty', () => {
  it('takes an empty text for none', () => {
    expect(nonEmpty('')).toBeUndefined();
    expect(nonEmpty(null)).toBeUndefined();
    expect(nonEmpty(undefined)).toBeUndefined();
  });

  it('keeps any other text as it is', () => {
    expect(nonEmpty('a')).toBe('a');
    expect(nonEmpty(' ')).toBe(' ');
  });
});
