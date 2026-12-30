/** What a service may ask of the user, and which answers fit. */
import { describe, expect, it } from 'vitest';
import { questionOf } from '../../src/tools/mcp-question';

const form = (properties: object, required: string[] = []) =>
  questionOf('Sure?', { type: 'object', properties, required });

describe('the form of a question', () => {
  it('never runs a pattern of the service', () => {
    const { check } = form({ a: { type: 'string', pattern: '^(a+)+$' } })!;
    const start = Date.now();
    expect(check({ a: `${'a'.repeat(60)}!` })).toBeUndefined();
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('keeps to the limits and the choices', () => {
    const { check } = form({
      note: { type: 'string', maxLength: 3 },
      many: { type: 'integer', minimum: 1, maximum: 5 },
      room: { type: 'string', enum: ['r1', 'r2'] },
      days: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', enum: ['mo', 'tu'] },
      },
    })!;
    expect(
      check({ note: 'abc', many: 5, room: 'r2', days: ['mo'] })
    ).toBeUndefined();
    for (const wrong of [
      { note: 'abcd' },
      { many: 6 },
      { many: 1.5 },
      { room: 'r3' },
      { days: [] },
      { days: ['we'] },
    ]) {
      expect(check(wrong), JSON.stringify(wrong)).toBeDefined();
    }
  });

  it('does not take what every object has for a field', () => {
    expect(form({}, ['constructor'])).toBeUndefined();
    expect(form({})!.check({ constructor: 'x' })).toContain('not asked for');
    expect(
      form({ constructor: { type: 'string' } }, ['constructor'])!.check({})
    ).toContain('is needed');
  });
});
