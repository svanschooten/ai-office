import { describe, expect, it } from 'vitest';
import { placeOf } from '@svanschooten/ai-office-core/config/model-place';
import { mayGoTo } from '@svanschooten/ai-office-core/text-rule';

const compatible = (url?: string, private_models?: string[]) => ({
  type: 'openai-compatible',
  url,
  private_models,
});

describe('where a model runs', () => {
  it.each([
    ['http://localhost:1234/v1', 'local'],
    ['http://192.168.178.20:1234/v1', 'local'],
    ['http://[::1]:1234/v1', 'local'],
    ['https://api.venice.ai/api/v1', 'other'],
    ['http://8.8.8.8/v1', 'other'],
    // Its provider's own server
    [undefined, 'other'],
    ['', 'other'],
    ['no address', 'other'],
  ])('goes by the address: %s', (url, place) => {
    expect(placeOf(compatible(url), 'a')).toBe(place);
  });

  it('takes a provider for one elsewhere, and Ollama for one here', () => {
    expect(placeOf({ type: 'anthropic' }, 'claude')).toBe('other');
    expect(placeOf({ type: 'openai' }, 'gpt')).toBe('other');
    expect(placeOf({ type: 'ollama' }, 'qwen3:4b')).toBe('local');
  });

  it('knows the models that Ollama runs on its own servers', () => {
    const ollama = { type: 'ollama', url: 'http://localhost:11434' };
    expect(placeOf(ollama, 'gpt-oss:120b-cloud')).toBe('other');
    expect(placeOf(ollama, 'some-model:cloud')).toBe('other');
    expect(placeOf(ollama, 'cloudy:4b')).toBe('local');
  });

  it('takes the word of the user for what is private', () => {
    const url = 'https://api.venice.ai/api/v1';
    expect(placeOf(compatible(url, ['a']), 'a')).toBe('private');
    expect(placeOf(compatible(url, ['a']), 'b')).toBe('other');
    expect(placeOf(compatible(url, ['*']), 'b')).toBe('private');
  });
});

it('allows what the rule says, and no more', () => {
  const places = ['local', 'private', 'other'] as const;
  const allowed = (rule: 'anywhere' | 'private' | 'local') =>
    places.filter(place => mayGoTo(rule, place));
  expect(allowed('anywhere')).toEqual(places);
  expect(allowed('private')).toEqual(['local', 'private']);
  expect(allowed('local')).toEqual(['local']);
});
