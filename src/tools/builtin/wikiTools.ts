import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type { Embedder } from '../../runtime/embedding-service';
import type { DocRepository } from '../../store/repositories/docs';

/** Search over indexed project documents. */
export type DocSearch = Pick<DocRepository, 'search'>;

export function createSearchWikiTool(
  projectRoot: string,
  embeddings: Embedder,
  docs: DocSearch
) {
  return createTool({
    id: 'search_wiki',
    description:
      'Search the project wiki for relevant information using vector search.',
    inputSchema: z.object({
      query: z.string().describe('The search query'),
      limit: z
        .number()
        .optional()
        .default(5)
        .describe('Maximum number of results to return'),
    }),
    execute: async ({ query, limit }, context) => {
      const vector = await embeddings.embed(query);
      context?.abortSignal?.throwIfAborted();
      const results = await docs.search(projectRoot, vector, limit);

      return results.map(r => ({
        text: r.text,
        path: r.path,
        // Cosine distance is 0..2; report 1 for identical, 0 for unrelated
        relevance: Math.max(0, 1 - r.distance),
      }));
    },
  });
}
