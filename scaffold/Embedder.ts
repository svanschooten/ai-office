
export class Embedder {
  constructor(path: string) {
    // TODO Initialize embedding model: Xenova/all-MiniLM-L6-v2
    // TODO Initialize embeddings cache database at <path>/embeddings.db if it doesn't exist
    // TODO load embeddings from the database if it exists
  }

  embed(value: string): string {
    // TODO Check cache and return on hit
    // TODO Embed value using model and return embedding
    return ''
  }
}
