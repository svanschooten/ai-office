import { describe, expect, it } from 'vitest';
import {
  changedPaths,
  fieldKind,
  humanize,
  mergePatch,
  prune,
  resolve,
  under,
} from '@/lib/settings-form';

describe('the settings form', () => {
  it('reads what kind of field a setting is', () => {
    expect(fieldKind({ type: 'boolean' }).kind).toBe('boolean');
    expect(
      fieldKind({ anyOf: [{ type: 'integer', exclusiveMinimum: 0 }, { type: 'null' }] })
    ).toEqual({ kind: 'number', integer: true, min: 1 });
    expect(fieldKind({ type: 'string', enum: ['auto', 'docker'] })).toEqual({
      kind: 'choice',
      options: ['auto', 'docker'],
    });
    expect(fieldKind({ type: ['string', 'null'] }).kind).toBe('text');
    expect(fieldKind({ type: 'array', items: { type: 'string' } }).kind).toBe('list');
    expect(fieldKind({ type: 'object', additionalProperties: { type: 'string' } }).kind).toBe(
      'json'
    );
    expect(
      fieldKind(
        { $ref: '#/components/schemas/Turns' },
        { Turns: { type: 'object', properties: { lease: { type: 'integer' } } } }
      ).kind
    ).toBe('group');
    // The safe-integer bounds zod writes are no real minimum
    expect(fieldKind({ type: 'integer', minimum: -9007199254740991 })).toMatchObject({
      min: undefined,
    });
  });

  it('keeps the default of a field it unwraps', () => {
    expect(resolve({ default: 3, anyOf: [{ type: 'integer' }, { type: 'null' }] })).toEqual({
      type: 'integer',
      default: 3,
    });
  });

  it('sends what changed as a merge patch, null for what is gone', () => {
    const before = { a: 1, turns: { lease: 120, max: 5 }, list: ['x'], gone: 'y' };
    const after = { a: 1, turns: { lease: 60, max: 5 }, list: ['x', 'z'] };
    const patch = mergePatch(before, after);
    expect(patch).toEqual({ turns: { lease: 60 }, list: ['x', 'z'], gone: null });
    expect(changedPaths(patch)).toEqual(['turns.lease', 'list', 'gone']);
    expect(mergePatch(before, structuredClone(before))).toBeUndefined();
  });

  it('says nothing about groups that hold nothing', () => {
    expect(prune({ a: {}, b: { c: {} }, d: 1 })).toEqual({ d: 1 });
    expect(mergePatch(prune({ x: 1 }), prune({ x: 1, made: {} }))).toBeUndefined();
  });

  it('finds the setting a path lies under, and names it', () => {
    expect(under('execution.network', ['server', 'execution'])).toBe('execution');
    expect(under('execution_extra', ['execution'])).toBeUndefined();
    expect(humanize('max_total_workers')).toBe('Max total workers');
  });
});
