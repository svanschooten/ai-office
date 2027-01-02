import { describe, expect, it } from 'vitest';
import { FactDrafter } from '../../../src/agents/ceo/draft-facts';
import { stubModels } from '../../../../../tests/helpers/office';

describe('what drafts facts to remember', () => {
  /** The model asked about a project with a worker on your own computer. */
  const drafts = async (local: string[]) => {
    const used: unknown[] = [];
    const memory = {
      words: async () => [{ text: 'I write British English', seq: 1 }],
      proposals: async () => [],
      list: async () => [],
      propose: async () => [],
    };
    const worker = { current_project: 'p1', backend: 'near', model: 'small' };
    await new FactDrafter({
      database: {
        memory,
        workers: { list: async () => [{ config: worker }] },
      },
      project: () => ({ id: 'p1' }),
      settings: () => ({ propose: true }),
      ceo: () => ({ backend: 'far', model: 'large' }),
      isLocal: ({ backend }: { backend: string }) => local.includes(backend),
      followsCeo: () => true,
      mayUse: () => true,
      models: stubModels,
      callModel: async (_: unknown, options: { model: unknown }) => {
        used.push(options.model);
        return {};
      },
      events: { emit: async () => undefined },
      beforeStep: async () => undefined,
      maxTokensPerCall: () => undefined,
    } as never).draft('p1');
    return used;
  };

  it('is the local worker rather than a CEO elsewhere', async () => {
    expect(await drafts(['near'])).toEqual([{ backend: 'near', id: 'small' }]);
  });

  it('is the CEO where nobody is local', async () => {
    expect(await drafts([])).toEqual([{ backend: 'far', id: 'large' }]);
  });
});
