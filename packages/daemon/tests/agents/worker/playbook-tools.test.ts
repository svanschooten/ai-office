import { describe, expect, it, vi } from 'vitest';
import type { Playbook } from '@svanschooten/ai-office-core/config/playbooks';
import { ValidationError } from '@svanschooten/ai-office-core/errors';
import {
  createReadPlaybookTool,
  playbookIndex,
} from '../../../src/agents/worker/playbook-tools';
import {
  pinPlaybooks,
  samePins,
} from '../../../src/agents/worker/playbook-pins';

const tests: Playbook = {
  id: 'write-tests',
  title: 'Writing tests',
  when: 'Before you change code that has tests',
  body: 'Write the test first.',
};
const cite: Playbook = {
  id: 'cite-sources',
  title: 'Citing sources',
  when: 'When you write down what you found',
  body: 'Name the page.',
};

type Execute = (input: { id: string }) => Promise<unknown>;
const read = (playbooks: readonly Playbook[]) =>
  (createReadPlaybookTool(() => playbooks) as unknown as { execute: Execute })
    .execute;

describe('playbookIndex', () => {
  it('lists each playbook by its when line', () => {
    expect(playbookIndex([tests, cite])).toBe(
      [
        '',
        'Playbooks: before work that a line below describes, read that playbook with read_playbook and follow it.',
        '- write-tests: Before you change code that has tests',
        '- cite-sources: When you write down what you found',
        '',
      ].join('\n')
    );
  });

  it('is empty without playbooks', () => {
    expect(playbookIndex([])).toBe('');
  });
});

describe('read_playbook', () => {
  it('returns the title and text', async () => {
    expect(await read([tests])({ id: ' write-tests ' })).toEqual({
      title: 'Writing tests',
      text: 'Write the test first.',
    });
  });

  it('names the playbooks a worker has when it asks for another', async () => {
    await expect(read([tests, cite])({ id: 'review' })).rejects.toThrow(
      'No playbook review. Yours are: write-tests, cite-sources.'
    );
    await expect(read([])({ id: 'review' })).rejects.toThrow(
      'You have no playbooks.'
    );
  });
});

describe('pinPlaybooks', () => {
  const catalog = {
    find: (id: string) =>
      id === tests.id ? { config: tests, version: 'v1' } : undefined,
  };

  it('saves each version and returns them by id', async () => {
    const save = vi.fn(async () => undefined);
    expect(
      await pinPlaybooks(['write-tests'], { catalog, store: { save } })
    ).toEqual({ 'write-tests': 'v1' });
    expect(save).toHaveBeenCalledWith('v1', tests);
  });

  it('refuses a missing playbook, or leaves it out when lenient', async () => {
    const store = { save: vi.fn(async () => undefined) };
    await expect(
      pinPlaybooks(['write-tests', 'review'], { catalog, store })
    ).rejects.toThrow(ValidationError);
    expect(
      await pinPlaybooks(
        ['write-tests', 'review'],
        { catalog, store },
        { lenient: true }
      )
    ).toEqual({ 'write-tests': 'v1' });
  });

  it('leaves out a playbook the office no longer ships', async () => {
    // Named by a position saved, or a team proposed, before it went
    const store = { save: vi.fn(async () => undefined) };
    expect(
      await pinPlaybooks(['write-tests', 'review-submission'], {
        catalog,
        store,
      })
    ).toEqual({ 'write-tests': 'v1' });
  });

  it('tells whether pins differ, in any order', () => {
    expect(samePins({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(samePins({ a: '1' }, { a: '2' })).toBe(false);
    expect(samePins(undefined, {})).toBe(true);
  });
});
