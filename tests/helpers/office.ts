import * as path from 'path';
import { vi } from 'vitest';
import { Office } from '@ai-office/daemon/agents/office';
import { OfficeDatabase } from '@ai-office/daemon/store/office-database';
import { DefaultMessageBus, MessageBus } from '@ai-office/core/message-bus';
import type { Embedder } from '@ai-office/daemon/runtime/embedding-service';
import type { ModelResolver } from '@ai-office/daemon/runtime/backends/backend-service';
import { CEOWorker, CEODeps } from '@ai-office/daemon/agents/ceo/agent';
import {
  StaticPositionCatalog,
  PositionConfig,
} from '@ai-office/core/config/positions';
import type { WorkerDeps } from '@ai-office/daemon/agents/worker/instance';
import { EventSink, NO_EVENTS } from '@ai-office/core/events';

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
    database?: OfficeDatabase;
    events?: EventSink;
  } = {}
): Office {
  return new Office({
    database:
      options.database ?? new OfficeDatabase(options.dbPath ?? ':memory:'),
    events: options.events,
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
    events: NO_EVENTS,
    namesFile: path.resolve('packages/core/config/names.txt'),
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
