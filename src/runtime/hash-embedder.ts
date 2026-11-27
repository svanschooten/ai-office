import { createHash } from 'crypto';
import type { Embedder } from './embedding-service';

/** The `embedding_model` that needs no model files. */
export const HASH_EMBEDDING_MODEL = 'hash';

const DIMENSIONS = 384;

/**
 * Embeddings from hashed words: no download, no network, and only texts that
 * share words come out alike. For tests and offline use.
 */
export class HashEmbedder implements Embedder {
  readonly model = HASH_EMBEDDING_MODEL;

  embed(text: string, modelName?: string): Promise<number[]> {
    // Hashed words are no stand-in for another model's vectors
    if (
      modelName !== undefined &&
      modelName !== '' &&
      modelName !== HASH_EMBEDDING_MODEL
    ) {
      return Promise.reject(
        new Error(
          `The hash embedder can't embed with ${modelName}: set embedding_model to that model`
        )
      );
    }
    const vector = new Array<number>(DIMENSIONS).fill(0);
    for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
      const index = createHash('sha256').update(word).digest().readUInt16BE(0);
      vector[index % DIMENSIONS]! += 1;
    }
    const length = Math.hypot(...vector) || 1;
    return Promise.resolve(vector.map(v => v / length));
  }
}
