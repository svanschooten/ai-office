import { describe, expect, it } from 'vitest';
import {
  chooseModel,
  positionChoice,
} from '../../src/config/model-choice';

const ceo = { backend: 'anthropic', model: 'claude' };
const local = { backend: 'lmstudio', model: 'qwen' };

describe('who follows whom', () => {
  it("takes the hire's choice, then the position's, then the CEO's", () => {
    const position = positionChoice({
      default_backend: 'ollama',
      default_model: 'llama',
    });
    expect(chooseModel(ceo, [local, position])).toEqual(local);
    expect(chooseModel(ceo, [undefined, position])).toEqual({
      backend: 'ollama',
      model: 'llama',
    });
    expect(chooseModel(ceo, [positionChoice({})])).toEqual(ceo);
  });

  it("takes the CEO's or the spare where the choice may not be used", () => {
    const onlyLocal = (backend: string) => backend === 'lmstudio';
    expect(chooseModel(local, [ceo], onlyLocal)).toEqual(local);
    expect(chooseModel(ceo, [], onlyLocal, local)).toEqual(local);
    // Nothing may be used: the caller gets the choice, to refuse it
    expect(chooseModel(ceo, [], () => false, local)).toEqual(ceo);
  });

  it('has nothing to follow while no model is connected', () => {
    const none = { backend: '', model: '' };
    expect(chooseModel(none, [], undefined, local)).toEqual(local);
    expect(chooseModel(none, [])).toEqual(none);
  });
});
