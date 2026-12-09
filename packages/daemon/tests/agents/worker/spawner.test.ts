import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkerSpawner } from '../../../src/agents/worker/spawner';
import { DefaultMessageBus } from '@ai-office/core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import {
  positionsOf,
  stubEmbedder,
  stubModels,
} from '../../../../../tests/helpers/office';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('WorkerSpawner', () => {
  const testDataDir = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), 'ai-office-spawner-')
  );
  const globalConfig = {
    data_directory: testDataDir,
    default_backend: 'ollama',
  };

  const mockPosition = {
    id: 'coder',
    name: 'Coder',
    default_backend: 'openai',
    default_model: 'gpt-4',
    system_prompt: 'You are a coder.',
    tools: { allowed: ['read_file', 'write_file'] },
    workspace: { sandbox_path: './workspace' },
    limits: { max_concurrent_projects: 1 },
  };

  let spawner: WorkerSpawner;
  let messageBus: DefaultMessageBus;
  let store: OfficeDatabase;

  beforeEach(async () => {
    if (fs.existsSync(testDataDir)) {
      fs.rmSync(testDataDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDataDir, { recursive: true });

    messageBus = new DefaultMessageBus();

    store = new OfficeDatabase(':memory:');
    await store.initializeSchema();
    spawner = new WorkerSpawner(globalConfig as any, {
      store,
      messageBus,
      models: stubModels,
      embeddings: stubEmbedder(),
    });
  });

  afterEach(async () => {
    await store.close();
    if (fs.existsSync(testDataDir)) {
      fs.rmSync(testDataDir, { recursive: true, force: true });
    }
    vi.clearAllMocks();
  });

  it('should spawn a new worker and save it in office.db', async () => {
    const instance = await spawner.spawn('Test Worker', mockPosition as any, {
      rootDirectory: process.cwd(),
    });

    expect(instance).toBeDefined();
    expect(instance.getConfig().name).toBe('Test Worker');
    expect(instance.getConfig().position).toBe('coder');

    const workerId = instance.getConfig().id;
    expect((await store.workers.get(workerId))?.config.name).toBe(
      'Test Worker'
    );
  });

  it('should recover workers that are not terminated', async () => {
    // First spawn a worker to create files
    const instance = await spawner.spawn(
      'Worker To Recover',
      mockPosition as any,
      { rootDirectory: process.cwd() }
    );
    const workerId = instance.getConfig().id;

    // Now try to recover (after a restart, the instance in memory is gone)
    const recovered = await spawner.recoverWorkers(
      positionsOf(mockPosition as any)
    );

    expect(recovered).toHaveLength(1);
    expect(recovered[0].getConfig().id).toBe(workerId);
    expect(recovered[0].getConfig().name).toBe('Worker To Recover');
  });

  it('does not recover a terminated worker', async () => {
    const instance = await spawner.spawn('Gone', mockPosition as any, {
      rootDirectory: process.cwd(),
    });
    await instance.terminate();
    expect(
      await spawner.recoverWorkers(positionsOf(mockPosition as any))
    ).toHaveLength(0);
  });

  it('should return empty array if no workers found', async () => {
    const recovered = await spawner.recoverWorkers(positionsOf());
    expect(recovered).toHaveLength(0);
  });
});
