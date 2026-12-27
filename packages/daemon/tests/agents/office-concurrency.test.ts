import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Office } from '../../src/agents/office';
import { createTestOffice } from '../../../../tests/helpers/office';
import { Project } from '../../src/agents/ceo/types';
import { Logger } from '@svanschooten/ai-office-core/logger';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Mock SyncEngine to avoid actual file system watching and model loading
vi.mock('../../src/runtime/sync-engine', () => {
  return {
    SyncEngine: class {
      start = vi.fn().mockResolvedValue(undefined);
      stop = vi.fn().mockResolvedValue(undefined);
    },
  };
});

describe('Office Concurrency', () => {
  let office: Office;
  const projectRoot = path.join(
    os.tmpdir(),
    `ai-office-concurrency-${process.pid}`
  );

  beforeEach(async () => {
    vi.clearAllMocks();
    if (!fs.existsSync(projectRoot)) {
      fs.mkdirSync(projectRoot, { recursive: true });
    }
    office = createTestOffice();
    await office.initialize();
  });

  afterEach(async () => {
    await office.close();
    fs.rmSync(projectRoot, { recursive: true, force: true });
  });

  it('should not initialize multiple project engines for the same project', async () => {
    const infoSpy = vi.spyOn(Logger, 'info');
    const project: Project = {
      id: 'test-project',
      name: 'Test Project',
      description: 'Test Description',
      rootDirectory: projectRoot,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Call addProject multiple times simultaneously
    await Promise.all([
      office.addProject(project),
      office.addProject(project),
      office.addProject(project),
    ]);

    // Check how many times "Project engine initialized" was logged
    const initLogs = infoSpy.mock.calls.filter(call =>
      call[0].includes('Project engine initialized for project: test-project')
    );

    expect(initLogs.length).toBe(1);
  });

  function makeProject(rootDirectory: string): Project {
    return {
      id: 'test-project',
      name: 'Test Project',
      description: 'Test Description',
      rootDirectory,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  it('should start a new engine when the root directory changes', async () => {
    await office.addProject(makeProject(projectRoot));
    const oldEngine = (office as any).projectEngines.get('test-project');

    const newRoot = path.join(projectRoot, 'moved');
    await office.updateProject('test-project', { rootDirectory: newRoot });

    const newEngine = (office as any).projectEngines.get('test-project');
    expect(oldEngine.stop).toHaveBeenCalledTimes(1);
    expect(newEngine).toBeDefined();
    expect(newEngine).not.toBe(oldEngine);
    expect(newEngine.start).toHaveBeenCalledTimes(1);
  });

  it('should stop engines that are still starting when closed', async () => {
    const adding = office.addProject(makeProject(projectRoot));
    // Let addProject reach engine start-up, then close while it is in flight
    const pending = (office as any).initializationPromises as Map<
      string,
      unknown
    >;
    for (let i = 0; i < 100 && pending.size === 0; i++) {
      await Promise.resolve();
    }
    expect(pending.size).toBe(1);
    await office.close();
    await adding;

    const engine = (office as any).projectEngines.get('test-project');
    // close() waited for the engine to start, then stopped and removed it
    expect(engine).toBeUndefined();
  });

  it('indexes only projects that can still be worked on when it starts', async () => {
    const database = office.getDatabase();
    const now = new Date().toISOString();
    for (const [id, status] of [
      ['done', 'completed'],
      ['gone', 'archived'],
      ['busy', 'executing'],
      ['held', 'paused'],
    ] as const) {
      await database.projects.save({
        id,
        description: id,
        rootDirectory: projectRoot,
        status,
        createdAt: now,
        updatedAt: now,
      });
    }
    const restarted = createTestOffice({ database });
    await restarted.initialize();
    const engines = (restarted as any).projectEngines as Map<string, unknown>;
    await vi.waitFor(() => expect(engines.size).toBe(2));

    expect(Array.from(engines.keys()).sort()).toEqual(['busy', 'held']);
    // A finished project gets its index back when it is taken up again
    restarted.startProjectEngine('done');
    await vi.waitFor(() => expect(engines.has('done')).toBe(true));
    (restarted as any).projectEngines.clear();
  });
});
