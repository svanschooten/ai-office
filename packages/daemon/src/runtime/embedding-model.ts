import { pipeline, env } from '@huggingface/transformers';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** What a feature-extraction pipeline is used as here. */
type Extractor = (
  text: string,
  options: { pooling: 'mean'; normalize: boolean }
) => Promise<{ data: ArrayLike<number> }>;

export const DEFAULT_EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';

/** The model itself can't be loaded, so no text can be embedded. */
export class ModelLoadError extends Error {}

/**
 * Local embeddings with Transformers.js, on the calling thread. Computing one
 * blocks the thread, so the office runs this in a worker thread.
 */
export class LocalEmbeddingModel {
  private defaultEmbedder: Extractor | null = null;
  private projectEmbedders = new Map<string, Extractor>();
  private defaultModel = DEFAULT_EMBEDDING_MODEL;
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

  private async getEmbedder(modelName?: string): Promise<Extractor> {
    const model =
      modelName === undefined || modelName === ''
        ? this.defaultModel
        : modelName;

    if (model === this.defaultModel) {
      if (this.defaultEmbedder === null) {
        Logger.info(`Initializing shared embedding model: ${model}`);
        this.defaultEmbedder = await this.load(model);
      }
      return this.defaultEmbedder;
    }

    let embedder = this.projectEmbedders.get(model);
    if (embedder === undefined) {
      Logger.info(`Initializing project-specific embedding model: ${model}`);
      embedder = await this.load(model);
      this.projectEmbedders.set(model, embedder);
    }
    return embedder;
  }

  private async load(model: string): Promise<Extractor> {
    let extractor;
    try {
      extractor = await pipeline(
        'feature-extraction',
        model,
        this.pipelineOptions
      );
    } catch (error) {
      throw new ModelLoadError(errorMessage(error));
    }
    return extractor as unknown as Extractor;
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
