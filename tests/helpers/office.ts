import * as path from 'path';
import { vi } from 'vitest';
import { Office } from '@svanschooten/ai-office-daemon/agents/office';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import {
  DefaultMessageBus,
  MessageBus,
} from '@svanschooten/ai-office-core/message-bus';
import type { Embedder } from '@svanschooten/ai-office-daemon/runtime/embedding-service';
import type { ModelResolver } from '@svanschooten/ai-office-daemon/runtime/backends/backend-service';
import {
  CEOWorker,
  CEODeps,
} from '@svanschooten/ai-office-daemon/agents/ceo/agent';
import {
  StaticPositionCatalog,
  PositionConfig,
} from '@svanschooten/ai-office-core/config/positions';
import type { WorkerDeps } from '@svanschooten/ai-office-daemon/agents/worker/instance';
import {
  GitConfigSchema,
  PrivacyConfigSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import { EventSink, NO_EVENTS } from '@svanschooten/ai-office-core/events';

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
    positions: positionsOf(),
    messageBus: office.getMessageBus(),
    models: stubModels,
    embeddings: stubEmbedder(),
    events: NO_EVENTS,
    namesFile: path.resolve('packages/core/config/names.txt'),
    ...deps,
    globalConfig: {
      checkpoints: { max_proposed: 2, default: [] },
      memory: { propose: false },
      git: GitConfigSchema.parse({}),
      privacy: PrivacyConfigSchema.parse({}),
      ...deps.globalConfig,
    } as CEODeps['globalConfig'],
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
