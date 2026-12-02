import { describe, it, expect } from 'vitest';
import * as YAML from 'yaml';
import { describeVerify, formatEvents } from '../../src/cli/commands/events';

const events = [
  {
    seq: 1,
    ts: '2026-01-01T00:00:00.000Z',
    type: 'project.paused',
    actor: 'user',
    projectId: 'p1',
    data: {},
    prevHash: '0'.repeat(64),
    hash: 'a'.repeat(64),
  },
  {
    seq: 2,
    ts: '2026-01-01T00:00:01.000Z',
    type: 'project.resumed',
    actor: 'user',
    projectId: 'p1',
    data: {},
    prevHash: 'a'.repeat(64),
    hash: 'b'.repeat(64),
  },
] as any;

describe('events CLI', () => {
  it('exports JSON Lines, one event per line', () => {
    const text = formatEvents(events, 'jsonl');
    const lines = text.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!)).toEqual(events[1]);
    expect(formatEvents([], 'jsonl')).toBe('');
  });

  it('exports YAML that parses back to the events', () => {
    expect(YAML.parse(formatEvents(events, 'yaml'))).toEqual(events);
    expect(YAML.parse(formatEvents([], 'yaml'))).toEqual([]);
  });

  it('describes verify results', () => {
    expect(describeVerify({ ok: true, count: 2, head: 'b' })).toContain(
      'intact: 2 events'
    );
    expect(
      describeVerify({
        ok: false,
        count: 1,
        seq: 2,
        reason: 'hash does not match content',
      })
    ).toContain('broken at event 2');
  });
});
