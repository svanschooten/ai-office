import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmbeddingService } from '../src/shared/embedding-service';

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

describe('EmbeddingService', () => {
  it('should be a singleton', () => {
    const instance1 = EmbeddingService.getInstance();
    const instance2 = EmbeddingService.getInstance();
    expect(instance1).toBe(instance2);
  });

  it('should return embeddings', async () => {
    const service = EmbeddingService.getInstance();
    const vector = await service.embed('hello world');
    expect(vector).toBeInstanceOf(Array);
    expect(vector).toHaveLength(3);
    expect(vector[0]).toBeCloseTo(0.1);
  });

  it('should load quantized (q8) weights', async () => {
    const { pipeline } = await import('@huggingface/transformers');
    await EmbeddingService.getInstance().embed('hello world');
    expect(pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      'Xenova/all-MiniLM-L6-v2',
      { dtype: 'q8' }
    );
  });

  it('should handle configuration from environment variables', async () => {
    // Reset singleton
    (EmbeddingService as any).instance = undefined;

    const { env } = await import('@huggingface/transformers');

    process.env.AI_OFFICE_OFFLINE = 'true';
    process.env.AI_OFFICE_MODELS_PATH = '/custom/path';

    EmbeddingService.getInstance();

    expect(env.allowRemoteModels).toBe(false);
    expect(env.localModelPath).toBe('/custom/path');

    // Clean up
    delete process.env.AI_OFFICE_OFFLINE;
    delete process.env.AI_OFFICE_MODELS_PATH;
  });
});
