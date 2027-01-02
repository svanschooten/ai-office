import { describe, expect, it } from 'vitest';
import { modelSource } from '@/lib/model-source';

const ceo = { backend: 'anthropic', model: 'claude' };

describe('where a model comes from', () => {
  it("names the CEO's model where a position names none", () => {
    expect(modelSource({}, ceo)).toBe('As the CEO (claude on anthropic)');
    expect(modelSource({}, { backend: '', model: '' })).toBe('As the CEO (no model connected yet)');
  });

  it('tells your own choice from one kept from before', () => {
    const own = { backend: 'lmstudio', model: 'qwen' };
    expect(modelSource(own, ceo)).toBe('qwen on lmstudio');
    expect(modelSource({ ...own, modelKept: true }, ceo)).toBe('qwen on lmstudio, kept from before 0.9.0');
  });
});
