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
    await store.docs.put(projectRoot, '/test/project/file1.md', 'h1', [
      {
        heading: 'H1',
        text: 'Result 1',
        hash: '1',
        embedding: [1, 0, 0],
      },
    ]);
    await store.docs.put(projectRoot, '/test/project/secret/file2.md', 'h2', [
      {
        heading: 'H2',
        text: 'Result 2',
        hash: '2',
        embedding: [0, 1, 0],
      },
    ]);
    // Another project's documents are never returned
    await store.docs.put('/other', 'other.md', 'h3', [
      { heading: '', text: 'Other', hash: 'o', embedding: [1, 0, 0] },
    ]);
    const embed = vi.fn().mockResolvedValue([0.9, 0.1, 0]);
    const tool = createSearchWikiTool(projectRoot, { embed }, store.docs);

    const result = await tool.execute({ query: 'test query', limit: 5 });

    expect(embed).toHaveBeenCalledWith('test query');
    expect(result.map((r: any) => r.file)).toEqual([
      'file1.md',
      'secret/file2.md',
    ]);
    expect(result[0]).toMatchObject({ heading: 'H1', snippet: 'Result 1' });
    expect(result[0].score).toBeGreaterThan(result[1].score);
    expect(result[0].score).toBeLessThanOrEqual(1);

    // A position that may not read a folder doesn't see it here either
    const guarded = createSearchWikiTool(projectRoot, { embed }, store.docs, [
      'secret/',
    ]);
    const visible = await guarded.execute({ query: 'test query', limit: 5 });
    expect(visible.map((r: any) => r.file)).toEqual(['file1.md']);
  });
});
