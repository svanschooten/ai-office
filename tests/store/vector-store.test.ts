import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { VectorStore, VectorDocument } from '../../src/store/vector-store';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';

describe('VectorStore', () => {
  let projectRoot: string;
  let vectorStore: VectorStore;

  beforeEach(() => {
    projectRoot = path.join(tmpdir(), `ai-office-vector-test-${Date.now()}`);
    fs.mkdirSync(projectRoot, { recursive: true });
    vectorStore = new VectorStore(projectRoot);
  });

  afterEach(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  });

  it('should upsert and search documents', async () => {
    const doc: VectorDocument = {
      id: 'test-1',
      text: 'Hello world',
      vector: [0.1, 0.2, 0.3],
      metadata: { path: 'test.md' },
    };

    await vectorStore.upsert(doc);

    const results = await vectorStore.search([0.1, 0.2, 0.3], 1);
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('test-1');
    expect(results[0].text).toBe('Hello world');
  });

  it('should delete documents', async () => {
    const doc: VectorDocument = {
      id: 'test-1',
      text: 'Hello world',
      vector: [0.1, 0.2, 0.3],
      metadata: { path: 'test.md' },
    };

    await vectorStore.upsert(doc);
    await vectorStore.delete('test-1');

    const results = await vectorStore.search([0.1, 0.2, 0.3], 1);
    expect(results).toHaveLength(0);
  });

  it('should handle upserting existing documents', async () => {
    const doc1: VectorDocument = {
      id: 'test-1',
      text: 'Hello world',
      vector: [0.1, 0.2, 0.3],
      metadata: { path: 'test.md' },
    };

    await vectorStore.upsert(doc1);

    const doc2: VectorDocument = {
      id: 'test-1',
      text: 'Updated world',
      vector: [0.4, 0.5, 0.6],
      metadata: { path: 'test.md' },
    };

    await vectorStore.upsert(doc2);

    const results = await vectorStore.search([0.4, 0.5, 0.6], 1);
    expect(results).toHaveLength(1);
    expect(results[0].text).toBe('Updated world');
  });
});
