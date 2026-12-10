import { describe, it, expect } from 'vitest';
import { looseSchemas } from '../../src/agents/base-agent';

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
