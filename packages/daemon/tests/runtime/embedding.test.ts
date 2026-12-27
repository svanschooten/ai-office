import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { isClientEmbeddingModel } from '@svanschooten/ai-office-core/config/settings';
import {
  LocalEmbeddingModel,
  ModelLoadError,
} from '../../src/runtime/embedding-model';

// Mock transformers
vi.mock('@huggingface/transformers', () => ({
  pipeline: vi.fn().mockResolvedValue(async (text: string) => ({
    data: new Float32Array([0.1, 0.2, 0.3]),
  })),
  env: {
    allowRemoteModels: true,
    localModelPath: '',
  },
}));

describe('LocalEmbeddingModel', () => {
  it('should reuse the loaded model across calls', async () => {
    const { pipeline } = await import('@huggingface/transformers');
    vi.mocked(pipeline).mockClear();
    const service = new LocalEmbeddingModel();
    await service.embed('a');
    await service.embed('b');
    expect(pipeline).toHaveBeenCalledTimes(1);
  });

  it('should use the configured default model', async () => {
    const { pipeline } = await import('@huggingface/transformers');
    await new LocalEmbeddingModel('custom/model').embed('a');
    expect(pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      'custom/model',
      {
        dtype: 'q8',
      }
    );
  });

  it('should return embeddings', async () => {
    const service = new LocalEmbeddingModel();
    const vector = await service.embed('hello world');
    expect(vector).toBeInstanceOf(Array);
    expect(vector).toHaveLength(3);
    expect(vector[0]).toBeCloseTo(0.1);
  });

  it('should load quantized (q8) weights', async () => {
    const { pipeline } = await import('@huggingface/transformers');
    await new LocalEmbeddingModel().embed('hello world');
    expect(pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      'Xenova/all-MiniLM-L6-v2',
      { dtype: 'q8' }
    );
  });

  it('should handle configuration from environment variables', async () => {
    const { env } = await import('@huggingface/transformers');

    process.env.AI_OFFICE_OFFLINE = 'true';
    process.env.AI_OFFICE_MODELS_PATH = '/custom/path';

    new LocalEmbeddingModel();

    expect(env.allowRemoteModels).toBe(false);
    expect(env.localModelPath).toBe('/custom/path');

    // Clean up
    delete process.env.AI_OFFICE_OFFLINE;
    delete process.env.AI_OFFICE_MODELS_PATH;
  });
});

describe('a model that can not be loaded', () => {
  it('is told apart from a text that can not be embedded', async () => {
    const { pipeline } = await import('@huggingface/transformers');
    vi.mocked(pipeline).mockRejectedValueOnce(new Error('not found'));

    await expect(new LocalEmbeddingModel('a/b').embed('x')).rejects.toThrow(
      ModelLoadError
    );
  });
});

describe('the model names a client may set', () => {
  // Transformers.js looks for anything else under the daemon's working folder
  it('are all names to it, not paths', async () => {
    const file = path.resolve(
      __dirname,
      '../../../../node_modules/@huggingface/transformers/src/utils/hub/utils.js'
    );
    const { isValidHfModelId } = await import(pathToFileURL(file).href);
    const names = ['a/b', 'a.b/c_d-1', 'a/..', 'a..b/c', 'a--b/c', 'a/b.git'];
    names.push('a/b.ipynb', '.a/b', 'a/b.', '-a/b', 'a b/c', 'a/b\n');

    const taken = names.filter(isClientEmbeddingModel);

    expect(taken).toEqual(['a/b', 'a.b/c_d-1']);
    for (const name of taken) expect(isValidHfModelId(name)).toBe(true);
  });
});
