import { describe, expect, it } from 'vitest';
import { cost, eventLabel, eventSummary, shortHash, timeAgo } from '@/lib/format';

describe('format', () => {
  const at = Date.parse('2026-12-02T12:00:00Z');

  it('says how long ago', () => {
    expect(timeAgo('2026-12-02T11:59:50Z', at)).toBe('just now');
    expect(timeAgo('2026-12-02T11:55:00Z', at)).toBe('5 min ago');
    expect(timeAgo('2026-12-02T09:00:00Z', at)).toBe('3 h ago');
    expect(timeAgo('2026-11-29T12:00:00Z', at)).toBe('3 d ago');
  });

  it('labels event types', () => {
    expect(eventLabel('project.plan_approved')).toBe('Project plan approved');
  });

  it('sums up event data by its most telling field', () => {
    expect(eventSummary({ subject: 'Hello', to: 'ceo' })).toBe('Hello');
    expect(eventSummary({ name: 'Alex', count: 2, nested: {} })).toBe('name: Alex · count: 2');
    expect(eventSummary(undefined)).toBe('');
  });

  it('shows costs and hashes short', () => {
    expect(cost(0.5)).toBe('$0.5000');
    expect(cost(12.345)).toBe('$12.35');
    expect(shortHash('0123456789abcdef')).toBe('0123456789ab…');
  });
});
