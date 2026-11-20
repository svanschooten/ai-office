import * as path from 'path';
import { vi } from 'vitest';
import { Office } from '../../src/orchestration/office';
import { OfficeDatabase } from '../../src/data/database/office';
import { DefaultMessageBus, MessageBus } from '../../src/shared/message-bus';
import type { Embedder } from '../../src/shared/embedding-service';
import type { ModelResolver } from '../../src/shared/agent-utils';
import { CEOWorker, CEODeps } from '../../src/orchestration/ceo/agent';
import {
  StaticPositionCatalog,
  PositionConfig,
} from '../../src/config/positions';
import type { WorkerDeps } from '../../src/worker/instance';

/** Embeddings that are all zeros. */
export function stubEmbedder(): Embedder {
  return { embed: vi.fn().mockResolvedValue(new Array(384).fill(0)) };
}

/** Resolves every backend/model to an empty OpenAI config. */
export const stubModels: ModelResolver = (_backend, id) => ({
  modelConfig: { provider: 'openai', id },
  type: 'openai',
});

export function createTestOffice(
  options: {
    dbPath?: string;
    messageBus?: MessageBus;
    embeddings?: Embedder;
  } = {}
): Office {
  return new Office({
    database: new OfficeDatabase(options.dbPath ?? ':memory:'),
    messageBus: options.messageBus ?? new DefaultMessageBus(),
    embeddings: options.embeddings ?? stubEmbedder(),
  });
}

export function positionsOf(
  ...positions: Partial<PositionConfig>[]
): StaticPositionCatalog {
  return new StaticPositionCatalog(positions as PositionConfig[]);
}

export function createTestCEO(
  office: Office,
  deps: Partial<Omit<CEODeps, 'office'>> = {}
): CEOWorker {
  return new CEOWorker({
    office,
    config: {
      id: 'ceo',
      name: 'CEO',
      backend: 'openai',
      model: 'gpt-4',
      system_prompt: 'You are the CEO of AI.Office. '.repeat(3),
    } as CEODeps['config'],
    globalConfig: { data_directory: '/tmp' } as CEODeps['globalConfig'],
    positions: positionsOf(),
    messageBus: office.getMessageBus(),
    models: stubModels,
    embeddings: stubEmbedder(),
    namesFile: path.resolve('config/names.txt'),
    ...deps,
  });
}

export function workerDeps(
  messageBus: MessageBus,
  extra: Partial<WorkerDeps> = {}
): WorkerDeps {
  return {
    messageBus,
    models: stubModels,
    embeddings: stubEmbedder(),
    ...extra,
  };
}
