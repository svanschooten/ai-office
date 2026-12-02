import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LocalEmbeddingModel } from '../../src/runtime/embedding-model';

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
