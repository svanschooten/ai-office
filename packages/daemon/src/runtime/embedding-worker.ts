/** The worker thread that computes embeddings; see `EmbeddingService`. */
import { parentPort, workerData } from 'worker_threads';
import { LocalEmbeddingModel, ModelLoadError } from './embedding-model';

const port = parentPort!;
const model = new LocalEmbeddingModel(
  (workerData as { model?: string } | null)?.model
);

port.on('message', (request: { id: number; text: string; model?: string }) => {
  model.embed(request.text, request.model).then(
    vector => port.postMessage({ id: request.id, vector }),
    (error: unknown) =>
      port.postMessage({
        id: request.id,
        error: error instanceof Error ? error.message : String(error),
        unloadable: error instanceof ModelLoadError,
      })
  );
});
