import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Office } from '../src/orchestration/office';
import { Project } from '../src/orchestration/ceo/types';
import { Logger } from '../src/shared/logger';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Mock SyncEngine to avoid actual file system watching and model loading
vi.mock('../src/orchestration/sync-engine', () => {
  return {
    SyncEngine: class {
      start = vi.fn().mockResolvedValue(undefined);
      stop = vi.fn().mockResolvedValue(undefined);
    },
  };
});

// Mock Database
vi.mock('../src/data/database/office', () => {
  return {
    OfficeDatabase: class {
      upsertProject = vi.fn().mockResolvedValue(undefined);
      listProjects = vi.fn().mockResolvedValue([]);
      getAllProjects = vi.fn().mockResolvedValue([]);
      initializeSchema = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    },
  };
});

describe('Office Concurrency', () => {
  let office: Office;
  const projectRoot = path.join(os.tmpdir(), `ai-office-concurrency-${process.pid}`);

  beforeEach(() => {
    vi.clearAllMocks();
    if (!fs.existsSync(projectRoot)) {
      fs.mkdirSync(projectRoot, { recursive: true });
    }
    office = new Office(process.cwd(), ':memory:');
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
});
