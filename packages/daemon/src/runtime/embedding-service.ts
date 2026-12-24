import { Worker } from 'worker_threads';
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_EMBEDDING_MODEL } from './embedding-model';

/** Turns text into an embedding vector. */
export interface Embedder {
  embed(text: string, modelName?: string): Promise<number[]>;
  /** The default model, so an index knows when it changes. */
  readonly model?: string | undefined;
  /** Release what it holds. */
  close?(): Promise<void>;
}

type Reply = { id: number } & (
  { vector: number[] } | { error: string; unloadable?: boolean }
);

interface Pending {
  resolve: (vector: number[]) => void;
  reject: (error: Error) => void;
}

/** What the worker thread runs: a file, or a line of code that loads it. */
interface WorkerScript {
  code: string;
  eval: boolean;
}

/** The built worker, or its source when the office runs from `src/` (tsx). */
function workerScript(): WorkerScript {
  const built = path.join(__dirname, 'embedding-worker.js');
  if (fs.existsSync(built)) return { code: built, eval: false };
  const source = path.join(__dirname, 'embedding-worker.ts');
  // A new thread has to be told to understand TypeScript itself
  return {
    code: `require('tsx/cjs'); require(${JSON.stringify(source)});`,
    eval: true,
  };
}

/**
 * Embeddings computed in a worker thread, so indexing doesn't block the API.
 * Create one per office and share it: it loads its models once. The thread
 * starts with the first text, and again after a crash.
 */
export class EmbeddingService implements Embedder {
  readonly model: string;
  private worker: Worker | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private closed = false;
  private toldUnloadable = false;

  private readonly script: WorkerScript;

  constructor(
    model: string = DEFAULT_EMBEDDING_MODEL,
    script?: string,
    /**
     * `onUnloadable` is told once that the model can't be loaded, and
     * `onWorking` that it did load after all.
     */
    private readonly listeners: {
      onUnloadable?: (error: string) => void;
      onWorking?: () => void;
    } = {}
  ) {
    this.model = model;
    this.script =
      script === undefined ? workerScript() : { code: script, eval: false };
  }

  embed(text: string, modelName?: string): Promise<number[]> {
    if (this.closed) {
      return Promise.reject(new Error('The embedding service is closed'));
    }
    const worker = this.start();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      // The process stays alive while an answer is due
      worker.ref();
      worker.postMessage({ id, text, model: modelName });
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    const worker = this.worker;
    this.worker = undefined;
    this.fail(new Error('The embedding service is closed'));
    await worker?.terminate();
  }

  private start(): Worker {
    if (this.worker !== undefined) return this.worker;
    const worker = new Worker(this.script.code, {
      eval: this.script.eval,
      workerData: { model: this.model },
    });
    worker.on('message', (reply: Reply) => {
      const waiting = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if (this.pending.size === 0) worker.unref();
      if ('error' in reply) {
        if (reply.unloadable === true && !this.toldUnloadable) {
          this.toldUnloadable = true;
          this.listeners.onUnloadable?.(reply.error);
        }
        waiting?.reject(new Error(reply.error));
      } else {
        if (this.toldUnloadable) {
          this.toldUnloadable = false;
          this.listeners.onWorking?.();
        }
        waiting?.resolve(reply.vector);
      }
    });
    const lost = (error: Error) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.fail(error);
    };
    worker.on('error', lost);
    worker.on('exit', code =>
      lost(new Error(`The embedding worker stopped (exit ${code})`))
    );
    this.worker = worker;
    return worker;
  }

  private fail(error: Error): void {
    const waiting = Array.from(this.pending.values());
    this.pending.clear();
    for (const { reject } of waiting) reject(error);
  }
}
