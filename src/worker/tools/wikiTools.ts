import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { VectorStore } from '../../shared/vector-store';
import { EmbeddingService } from '../../shared/embedding-service';

export function createSearchWikiTool(projectRoot: string) {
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
    execute: async ({ query, limit }) => {
      const vectorStore = new VectorStore(projectRoot);
      const embeddingService = EmbeddingService.getInstance();

      const vector = await embeddingService.embed(query);
      const results = await vectorStore.search(vector, limit);

      return results.map(r => ({
        text: r.text,
        path: r.metadata.path,
        relevance: 1, // LanceDB returns distance, but we'll simplify for now
      }));
    },
  });
}
