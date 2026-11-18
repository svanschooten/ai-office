import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkerSpawner } from '../../src/worker/spawner';
import { DefaultMessageBus } from '../../src/shared/message-bus';
import * as loader from '../../src/data/config/loader';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('../../src/data/config/loader', () => ({
  loadPositionConfig: vi.fn(),
  loadGlobalConfig: vi.fn(),
  loadBackendsConfig: vi.fn(),
}));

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

  beforeEach(() => {
    if (fs.existsSync(testDataDir)) {
      fs.rmSync(testDataDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDataDir, { recursive: true });

    messageBus = new DefaultMessageBus();

    spawner = new WorkerSpawner(globalConfig as any, messageBus);
    vi.mocked(loader.loadPositionConfig).mockReturnValue(mockPosition as any);
    vi.mocked(loader.loadBackendsConfig).mockReturnValue({
      backends: {
        openai: { type: 'openai', apiKey: 'test' },
        ollama: { type: 'ollama', url: 'http://localhost:11434' },
      },
    } as any);
  });

  afterEach(() => {
    if (fs.existsSync(testDataDir)) {
      fs.rmSync(testDataDir, { recursive: true, force: true });
    }
    vi.clearAllMocks();
  });

  it('should spawn a new worker and create its database', async () => {
    const instance = await spawner.spawn('Test Worker', mockPosition as any, {
      rootDirectory: process.cwd(),
    });

    expect(instance).toBeDefined();
    expect(instance.getConfig().name).toBe('Test Worker');
    expect(instance.getConfig().position).toBe('coder');

    const workerId = instance.getConfig().id;
    const dbPath = path.join(testDataDir, 'workers', workerId, 'worker.db');
    expect(fs.existsSync(dbPath)).toBe(true);
  });

  it('should recover workers from data directory', async () => {
    // First spawn a worker to create files
    const instance = await spawner.spawn(
      'Worker To Recover',
      mockPosition as any,
      { rootDirectory: process.cwd() }
    );
    const workerId = instance.getConfig().id;

    // Close the instance to simulate system restart
    await instance.terminate();

    // Now try to recover
    const recovered = await spawner.recoverWorkers('/mock/positions');

    expect(recovered).toHaveLength(1);
    expect(recovered[0].getConfig().id).toBe(workerId);
    expect(recovered[0].getConfig().name).toBe('Worker To Recover');
    expect(loader.loadPositionConfig).toHaveBeenCalled();
  });

  it('should return empty array if no workers found', async () => {
    const recovered = await spawner.recoverWorkers('/mock/positions');
    expect(recovered).toHaveLength(0);
  });
});
