import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SyncEngine } from '../../src/runtime/sync-engine';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';

describe('SyncEngine', () => {
  let projectRoot: string;
  let engine: SyncEngine;
  let mockIndex: any;
  let mockEmbeddingService: any;

  beforeEach(() => {
    projectRoot = path.join(tmpdir(), `ai-office-test-${Date.now()}`);
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(path.join(projectRoot, '.ai-office'), { recursive: true });

    mockIndex = {
      getHash: vi.fn().mockResolvedValue(undefined),
      listPaths: vi.fn().mockResolvedValue([]),
      chunkHashes: vi.fn().mockResolvedValue(new Set()),
      put: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };

    mockEmbeddingService = {
      embed: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
    };

    engine = new SyncEngine(projectRoot, mockIndex, mockEmbeddingService);
  });

  afterEach(async () => {
    await engine.stop();
    fs.rmSync(projectRoot, { recursive: true, force: true });
  });

  it('should index markdown files on start', async () => {
    const testFile = path.join(projectRoot, '.ai-office', 'test.md');
    fs.writeFileSync(testFile, '# Test Content');

    await engine.start();

    expect(mockEmbeddingService.embed).toHaveBeenCalledWith(
      'Test Content\nTest Content',
      undefined
    );
    expect(mockIndex.put).toHaveBeenCalledWith(
      projectRoot,
      testFile,
      expect.any(String),
      [
        {
          heading: 'Test Content',
          text: 'Test Content',
          hash: expect.any(String),
          embedding: [0.1, 0.2, 0.3],
        },
      ]
    );
  });

  it('should finish the in-flight file and skip the rest on stop', async () => {
    fs.writeFileSync(path.join(projectRoot, '.ai-office', 'a.md'), '# A');
    fs.writeFileSync(path.join(projectRoot, '.ai-office', 'b.md'), '# B');

    const calls: string[] = [];
    let releaseEmbed!: () => void;
    mockEmbeddingService.embed.mockImplementation(
      () =>
        new Promise(resolve => {
          releaseEmbed = () => resolve([0.1, 0.2, 0.3]);
        })
    );
    mockIndex.put.mockImplementation(async () => {
      calls.push('put');
    });

    const starting = engine.start();
    await vi.waitFor(() =>
      expect(mockEmbeddingService.embed).toHaveBeenCalled()
    );
    const stopping = engine.stop().then(() => calls.push('stopped'));
    releaseEmbed();
    await Promise.all([starting, stopping]);

    // The in-flight file finished before stop returned; the second was skipped
    expect(calls).toEqual(['put', 'stopped']);
    expect(mockEmbeddingService.embed).toHaveBeenCalledTimes(1);
    expect((engine as any).watcher).toBeNull();
  });

  it('should skip indexing if hash matches', async () => {
    const testFile = path.join(projectRoot, '.ai-office', 'test.md');
    const content = '# Test Content';
    fs.writeFileSync(testFile, content);

    // The first run records the hash; the second finds it unchanged
    await engine.start();
    const hash = mockIndex.put.mock.calls[0][2];
    await engine.stop();
    mockIndex.getHash.mockResolvedValue(hash);
    mockIndex.put.mockClear();
    mockEmbeddingService.embed.mockClear();
    engine = new SyncEngine(projectRoot, mockIndex, mockEmbeddingService);

    await engine.start();

    expect(mockEmbeddingService.embed).not.toHaveBeenCalled();
    expect(mockIndex.put).not.toHaveBeenCalled();
  });

  it('should remove missing files from index during cold boot', async () => {
    const testFile = path.join(projectRoot, '.ai-office', 'missing.md');
    mockIndex.listPaths.mockResolvedValue([testFile]);

    await engine.start();

    expect(mockIndex.listPaths).toHaveBeenCalledWith(projectRoot);
    expect(mockIndex.remove).toHaveBeenCalledWith(projectRoot, testFile);
  });

  it('should index files when they change (debounced)', async () => {
    await engine.start();
    mockEmbeddingService.embed.mockClear();

    const testFile = path.join(projectRoot, '.ai-office', 'change.md');
    fs.writeFileSync(testFile, 'initial content');

    await vi.waitFor(
      () =>
        expect(mockEmbeddingService.embed).toHaveBeenCalledWith(
          'initial content',
          undefined
        ),
      { timeout: 4000 }
    );
  });
});
