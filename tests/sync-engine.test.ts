import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SyncEngine } from '../src/orchestration/sync-engine';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';

describe('SyncEngine', () => {
  let projectRoot: string;
  let engine: SyncEngine;
  let mockDb: any;
  let mockVectorStore: any;
  let mockEmbeddingService: any;

  beforeEach(() => {
    projectRoot = path.join(tmpdir(), `ai-office-test-${Date.now()}`);
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(path.join(projectRoot, '.ai-office'), { recursive: true });

    mockDb = {
      initializeSchema: vi.fn().mockResolvedValue(undefined),
      getStoredHash: vi.fn().mockResolvedValue(null),
      updateHash: vi.fn().mockResolvedValue(undefined),
      removeHash: vi.fn().mockResolvedValue(undefined),
      getAllStoredFiles: vi.fn().mockResolvedValue([]),
      close: vi.fn().mockResolvedValue(undefined),
    };

    mockVectorStore = {
      upsert: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };

    mockEmbeddingService = {
      embed: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
    };

    engine = new SyncEngine(
      projectRoot,
      mockDb,
      mockVectorStore,
      mockEmbeddingService
    );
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
      '# Test Content',
      undefined
    );
    expect(mockVectorStore.upsert).toHaveBeenCalled();
    expect(mockDb.updateHash).toHaveBeenCalledWith(
      testFile,
      expect.any(String)
    );
  });

  it('should wait for the cold boot before closing stores on stop', async () => {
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
    mockVectorStore.upsert.mockImplementation(async () => {
      calls.push('upsert');
    });
    mockVectorStore.close.mockImplementation(async () => {
      calls.push('close');
    });

    const starting = engine.start();
    await vi.waitFor(() =>
      expect(mockEmbeddingService.embed).toHaveBeenCalled()
    );
    const stopping = engine.stop();
    releaseEmbed();
    await Promise.all([starting, stopping]);

    // The in-flight file finished before close; the second file was skipped
    expect(calls).toEqual(['upsert', 'close']);
    expect(mockEmbeddingService.embed).toHaveBeenCalledTimes(1);
    expect((engine as any).watcher).toBeNull();
  });

  it('should skip indexing if hash matches', async () => {
    const testFile = path.join(projectRoot, '.ai-office', 'test.md');
    const content = '# Test Content';
    fs.writeFileSync(testFile, content);

    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update(content).digest('hex');

    mockDb.getStoredHash.mockResolvedValue(hash);

    await engine.start();

    expect(mockEmbeddingService.embed).not.toHaveBeenCalled();
    expect(mockVectorStore.upsert).not.toHaveBeenCalled();
  });

  it('should remove missing files from index during cold boot', async () => {
    const testFile = path.join(projectRoot, '.ai-office', 'missing.md');
    mockDb.getAllStoredFiles.mockResolvedValue([testFile]);

    await engine.start();

    expect(mockVectorStore.delete).toHaveBeenCalledWith(testFile);
    expect(mockDb.removeHash).toHaveBeenCalledWith(testFile);
  });

  it('should index files when they change (debounced)', async () => {
    vi.useFakeTimers();
    await engine.start();
    mockEmbeddingService.embed.mockClear();

    const testFile = path.join(projectRoot, '.ai-office', 'change.md');
    fs.writeFileSync(testFile, 'initial content');

    // Simulate chokidar event
    (engine as any).onFileChange(testFile);

    // Fast-forward time and wait for async tasks
    vi.advanceTimersByTime(1000);

    // We need to wait for the async processPending to complete
    await vi.runAllTimersAsync();

    expect(mockEmbeddingService.embed).toHaveBeenCalledWith(
      'initial content',
      undefined
    );
    vi.useRealTimers();
  });
});
