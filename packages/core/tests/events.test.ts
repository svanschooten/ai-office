import { describe, it, expect } from 'vitest';
import {
  EVENT_TYPES,
  GENESIS_HASH,
  canonicalJson,
  hashEvent,
} from '../../src/core/events';

describe('event catalogue', () => {
  it('lists each event type once', () => {
    expect(new Set(EVENT_TYPES).size).toBe(EVENT_TYPES.length);
    for (const prefix of [
      'project.',
      'team.',
      'worker.',
      'message.',
      'turn.',
    ]) {
      expect(EVENT_TYPES.some(t => t.startsWith(prefix))).toBe(true);
    }
  });
});

describe('canonicalJson', () => {
  it('sorts keys at every level and drops undefined', () => {
    expect(
      canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: undefined } })
    ).toBe('{"a":{"d":[3,{"x":2,"y":1}]},"b":1}');
  });

  it('serializes equal values identically', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
});

describe('hashEvent', () => {
  const event = {
    seq: 1,
    ts: '2026-01-01T00:00:00.000Z',
    type: 'project.created',
    actor: 'user',
    projectId: 'p1',
    data: { rootDirectory: '/x' },
  };

  it('is deterministic and depends on the previous hash and content', () => {
    const h = hashEvent(GENESIS_HASH, event);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashEvent(GENESIS_HASH, { ...event })).toBe(h);
    expect(hashEvent('1'.repeat(64), event)).not.toBe(h);
    expect(
      hashEvent(GENESIS_HASH, { ...event, data: { rootDirectory: '/y' } })
    ).not.toBe(h);
    expect(hashEvent(GENESIS_HASH, { ...event, seq: 2 })).not.toBe(h);
  });

  it('treats a missing and a null project id the same', () => {
    const { projectId: _, ...rest } = event;
    expect(hashEvent(GENESIS_HASH, rest)).toBe(
      hashEvent(GENESIS_HASH, { ...rest, projectId: null })
    );
  });
});
