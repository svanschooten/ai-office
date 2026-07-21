import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSearchWikiTool } from '../src/worker/tools/wikiTools';
import { VectorStore } from '../src/shared/vector-store';
import { EmbeddingService } from '../src/shared/embedding-service';

vi.mock('../src/shared/vector-store');
vi.mock('../src/shared/embedding-service');

describe('wikiTools', () => {
  const projectRoot = '/test/project';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should search the wiki and return formatted results', async () => {
    const tool = createSearchWikiTool(projectRoot);
    const mockEmbed = vi.fn().mockResolvedValue([0.1, 0.2, 0.3]);
    const mockSearch = vi.fn().mockResolvedValue([
      {
        text: 'Result 1',
        metadata: { path: 'file1.md' },
      },
      {
        text: 'Result 2',
        metadata: { path: 'file2.md' },
      },
    ]);

    vi.mocked(EmbeddingService.getInstance).mockReturnValue({
      embed: mockEmbed,
    } as any);

    vi.mocked(VectorStore).mockImplementation(function () {
      return {
        search: mockSearch,
      } as any;
    });

    const result = await tool.execute({ query: 'test query', limit: 2 });

    expect(mockEmbed).toHaveBeenCalledWith('test query');
    expect(mockSearch).toHaveBeenCalledWith([0.1, 0.2, 0.3], 2);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      text: 'Result 1',
      path: 'file1.md',
      relevance: 1,
    });
  });
});
