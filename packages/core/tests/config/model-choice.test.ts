import { describe, expect, it } from 'vitest';
import {
  chooseModel,
  positionChoice,
  staysLocal,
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
    expect(chooseModel(local, [ceo], { mayUse: onlyLocal })).toEqual(local);
    expect(chooseModel(ceo, [], { mayUse: onlyLocal, spare: local })).toEqual(
      local
    );
    // Nothing may be used: the caller gets the choice, to refuse it
    expect(chooseModel(ceo, [], { mayUse: () => false, spare: local })).toEqual(
      ceo
    );
  });

  it("fills in half a choice only where it is the CEO's own half", () => {
    // Only a backend
    expect(chooseModel(ceo, [{ backend: 'anthropic' }])).toEqual(ceo);
    expect(() => chooseModel(ceo, [{ backend: 'lmstudio' }])).toThrow(
      'Only the backend "lmstudio" is named'
    );
    // Only a model
    expect(chooseModel(ceo, [{ model: 'claude' }])).toEqual(ceo);
    expect(() => chooseModel(ceo, [{ model: 'qwen' }])).toThrow(
      'Only the model "qwen" is named'
    );
  });

  it('fills in half a choice as before in an office from before 0.9.0', () => {
    const asBefore = { asBefore: true };
    expect(chooseModel(ceo, [{ backend: 'lmstudio' }], asBefore)).toEqual({
      backend: 'lmstudio',
      model: 'claude',
    });
    expect(chooseModel(ceo, [{ model: 'qwen' }], asBefore)).toEqual({
      backend: 'anthropic',
      model: 'qwen',
    });
  });

  it('never takes a backend from one place and its model from another', () => {
    const position = { backend: 'lmstudio', model: 'qwen' };
    expect(() => chooseModel(ceo, [{ model: 'other' }, position])).toThrow();
  });

  it('keeps what only local models saw with one of them', () => {
    const isLocal = (m: { backend: string }) => m.backend === 'lmstudio';
    expect(staysLocal(ceo, [undefined, local], isLocal)).toEqual(local);
    expect(staysLocal(ceo, [ceo], isLocal)).toEqual(ceo);
    expect(staysLocal(local, [ceo], isLocal)).toEqual(local);
  });

  it('has nothing to follow while no model is connected', () => {
    const none = { backend: '', model: '' };
    expect(chooseModel(none, [], { spare: local })).toEqual(local);
    expect(chooseModel(none, [])).toEqual(none);
  });
});
