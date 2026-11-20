import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSearchWikiTool } from '../../../src/tools/builtin/wikiTools';
import { VectorStore } from '../../../src/store/vector-store';

vi.mock('../../../src/store/vector-store');

describe('wikiTools', () => {
  const projectRoot = '/test/project';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should search the wiki and return formatted results', async () => {
    const mockEmbed = vi.fn().mockResolvedValue([0.1, 0.2, 0.3]);
    const tool = createSearchWikiTool(projectRoot, { embed: mockEmbed });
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
