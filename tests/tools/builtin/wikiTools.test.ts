import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSearchWikiTool } from '../../../src/tools/builtin/wikiTools';
import { OfficeDatabase } from '../../../src/store/office-database';

describe('wikiTools', () => {
  const projectRoot = '/test/project';
  let store: OfficeDatabase;

  beforeEach(async () => {
    store = new OfficeDatabase(':memory:');
    await store.initializeSchema();
  });

  afterEach(async () => {
    await store.close();
  });

  it('searches the project index, nearest first', async () => {
    await store.docs.put(projectRoot, 'file1.md', 'h1', [
      { text: 'Result 1', embedding: [1, 0, 0] },
    ]);
    await store.docs.put(projectRoot, 'file2.md', 'h2', [
      { text: 'Result 2', embedding: [0, 1, 0] },
    ]);
    // Another project's documents are never returned
    await store.docs.put('/other', 'other.md', 'h3', [
      { text: 'Other', embedding: [1, 0, 0] },
    ]);
    const embed = vi.fn().mockResolvedValue([0.9, 0.1, 0]);
    const tool = createSearchWikiTool(projectRoot, { embed }, store.docs);

    const result = await tool.execute({ query: 'test query', limit: 5 });

    expect(embed).toHaveBeenCalledWith('test query');
    expect(result.map((r: any) => r.path)).toEqual(['file1.md', 'file2.md']);
    expect(result[0].text).toBe('Result 1');
    expect(result[0].relevance).toBeGreaterThan(result[1].relevance);
    expect(result[0].relevance).toBeLessThanOrEqual(1);
  });
});
