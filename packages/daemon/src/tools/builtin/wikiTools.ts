import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as path from 'path';
import { matchesForbidden } from '@svanschooten/ai-office-core/fs-guard';
import type { Embedder } from '../../runtime/embedding-service';
import type { DocRepository } from '../../store/repositories/docs';

/** Search over indexed project documents. */
export type DocSearch = Pick<DocRepository, 'search'>;

const MAX_RESULTS = 20;

export function createSearchWikiTool(
  projectRoot: string,
  embeddings: Embedder,
  docs: DocSearch,
  /** The position's forbidden paths: their content is not shown. */
  forbiddenPaths: readonly string[] = []
) {
  return createTool({
    id: 'search_wiki',
    description:
      "Search the project's markdown documents (wiki, notes and written deliverables) by meaning. Returns the matching sections.",
    inputSchema: z.object({
      query: z.string().describe('The search query'),
      limit: z
        .number()
        .optional()
        .default(5)
        .describe('Maximum number of results to return'),
    }),
    execute: async ({ query, limit }, context) => {
      const wanted = Math.max(1, Math.min(MAX_RESULTS, Math.floor(limit ?? 5)));
      const vector = await embeddings.embed(query);
      context?.abortSignal?.throwIfAborted();
      // Asked for more, as some may be hidden from this position
      const results = await docs.search(
        projectRoot,
        vector,
        forbiddenPaths.length === 0 ? wanted : wanted * 4
      );

      return results
        .map(r => ({
          ...r,
          file: path.relative(projectRoot, r.path).split(path.sep).join('/'),
        }))
        .filter(r => !forbiddenPaths.some(p => matchesForbidden(r.file, p)))
        .slice(0, wanted)
        .map(r => ({
          file: r.file,
          heading: r.heading,
          snippet: r.text,
          // Cosine distance is 0..2; report 1 for identical, 0 for unrelated
          score: Math.max(0, 1 - r.distance),
        }));
    },
  });
}
