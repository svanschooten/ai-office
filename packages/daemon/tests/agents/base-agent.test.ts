import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  CallDeadline,
  looseSchemas,
  lookupFilters,
} from '../../src/agents/base-agent';
import { LookupFilter } from '../../src/agents/lookup-filter';

describe('tool schemas on a backend that is not OpenAI', () => {
  const tools = { read_file: { id: 'read_file' } };

  it('skips the strict schema rewrite on local backends only', () => {
    for (const type of ['openai-compatible', 'ollama']) {
      expect(looseSchemas(tools, type)).toEqual({
        read_file: { id: 'read_file', strict: false },
      });
    }
    for (const type of ['openai', 'anthropic', 'fake']) {
      expect(looseSchemas(tools, type)).toBe(tools);
    }
    expect(looseSchemas(undefined, 'ollama')).toBeUndefined();
  });

  it('skips it for an openai backend pointed at another server', () => {
    expect(looseSchemas(tools, 'openai', 'http://192.168.1.5:1234/v1')).toEqual(
      { read_file: { id: 'read_file', strict: false } }
    );
    for (const url of [
      undefined,
      '',
      'https://api.openai.com/v1',
      'not a url',
    ]) {
      expect(looseSchemas(tools, 'openai', url)).toBe(tools);
    }
  });
});

describe('lookups kept in the prompt', () => {
  it("are cleared in batches on OpenAI's own server only", () => {
    const batches = [new LookupFilter('batches')];
    const steps = [new LookupFilter('steps')];
    expect(lookupFilters('openai')).toEqual(batches);
    expect(lookupFilters('openai', 'https://api.openai.com/v1')).toEqual(
      batches
    );
    expect(lookupFilters('openai', 'http://localhost:1234/v1')).toEqual(steps);
    expect(lookupFilters('openai-compatible')).toEqual(steps);
    expect(lookupFilters('ollama')).toEqual(steps);
    expect(lookupFilters('anthropic', 'https://proxy.example')).toEqual(steps);
    expect(lookupFilters('anthropic')).toEqual([]);
  });
});

describe('the deadline of a model call', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('does not count the time that the PC slept', async () => {
    const deadline = new CallDeadline(60_000);
    await vi.advanceTimersByTimeAsync(10_000);
    vi.setSystemTime(Date.now() + 8 * 3_600_000);
    await deadline.hold(Promise.resolve());
    await vi.advanceTimersByTimeAsync(40_000);
    expect(deadline.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(deadline.signal.aborted).toBe(true);
  });
});
