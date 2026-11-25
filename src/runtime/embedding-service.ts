import { pipeline, env } from '@huggingface/transformers';
import { Logger } from '../core/logger';

/** Turns text into an embedding vector. */
export interface Embedder {
  embed(text: string, modelName?: string): Promise<number[]>;
}

/**
 * Local embeddings with Transformers.js. Create one per office and share it:
 * each instance loads its own models.
 */
export class EmbeddingService implements Embedder {
  private defaultEmbedder: any = null;
  private projectEmbedders: Map<string, any> = new Map();
  private defaultModel = 'Xenova/all-MiniLM-L6-v2';
  /**
   * @xenova/transformers loaded quantized weights by default; @huggingface/transformers
   * loads full precision. Pin q8 to keep model size, offline model folders and
   * stored vectors compatible.
   */
  private readonly pipelineOptions = { dtype: 'q8' } as const;

  constructor(defaultModel?: string) {
    if (defaultModel !== undefined) this.defaultModel = defaultModel;
    // Configure environment for Transformers.js
    // Default to allow remote models unless AI_OFFICE_OFFLINE is set
    env.allowRemoteModels = process.env.AI_OFFICE_OFFLINE !== 'true';

    // Allow setting local model path
    const modelsPath = process.env.AI_OFFICE_MODELS_PATH;
    if (modelsPath !== undefined && modelsPath !== '') {
      env.localModelPath = modelsPath;
    }
  }

  private async getEmbedder(modelName?: string) {
    const model =
      modelName === undefined || modelName === ''
        ? this.defaultModel
        : modelName;

    if (model === this.defaultModel) {
      if (!this.defaultEmbedder) {
        Logger.info(`Initializing shared embedding model: ${model}`);
        this.defaultEmbedder = await pipeline(
          'feature-extraction',
          model,
          this.pipelineOptions
        );
      }
      return this.defaultEmbedder;
    }

    if (!this.projectEmbedders.has(model)) {
      Logger.info(`Initializing project-specific embedding model: ${model}`);
      const embedder = await pipeline(
        'feature-extraction',
        model,
        this.pipelineOptions
      );
      this.projectEmbedders.set(model, embedder);
    }
    return this.projectEmbedders.get(model);
  }

  public async embed(text: string, modelName?: string): Promise<number[]> {
    const embedder = await this.getEmbedder(modelName);
    const output = await embedder(text, {
      pooling: 'mean',
      normalize: true,
    });
    return Array.from(output.data);
  }
}
