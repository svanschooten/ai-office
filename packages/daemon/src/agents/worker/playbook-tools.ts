/**
 * Playbooks a worker reads (ADR-023): its prompt lists each one's `when`
 * line, and `read_playbook` returns the text. A worker reads only the
 * playbooks its position lists, in the versions it is pinned to.
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type { Playbook } from '@svanschooten/ai-office-core/config/playbooks';

/** The lines a prompt carries for the playbooks; empty without any. */
export function playbookIndex(playbooks: readonly Playbook[]): string {
  if (playbooks.length === 0) return '';
  return [
    '',
    'Playbooks: before work that a line below describes, read that playbook with read_playbook and follow it.',
    ...playbooks.map(p => `- ${p.id}: ${p.when}`),
    '',
  ].join('\n');
}

/** The read_playbook tool, over the worker's playbooks as they are now. */
export function createReadPlaybookTool(playbooks: () => readonly Playbook[]) {
  return createTool({
    id: 'read_playbook',
    description:
      'Read one of your playbooks by its id, as your instructions list them. Follow it for the work its line describes.',
    inputSchema: z.object({
      id: z.string().describe('The playbook id, e.g. write-tests'),
    }),
    outputSchema: z.object({
      title: z.string(),
      text: z.string(),
    }),
    execute: async ({ id }) => {
      const own = playbooks();
      const playbook = own.find(p => p.id === id.trim());
      if (playbook === undefined) {
        throw new Error(
          own.length === 0
            ? 'You have no playbooks.'
            : `No playbook ${id}. Yours are: ${own.map(p => p.id).join(', ')}.`
        );
      }
      return { title: playbook.title, text: playbook.body };
    },
  });
}
