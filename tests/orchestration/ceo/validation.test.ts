import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from 'vitest';
import { CEOWorker } from '../../../src/orchestration/ceo/agent';
import { Office } from '../../../src/orchestration/office';
import { DefaultMessageBus } from '../../../src/shared/message-bus';
import * as loader from '../../../src/data/config/loader';
import { Agent } from '@mastra/core/agent';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';

// Mock EmbeddingService
vi.mock('../../../src/shared/embedding-service', () => ({
  EmbeddingService: {
    getInstance: vi.fn().mockReturnValue({
      embed: vi.fn().mockResolvedValue(new Array(384).fill(0)),
    }),
  },
}));

// Mock Mastra Agent
vi.mock('@mastra/core/agent', () => {
  return {
    Agent: class {
      generate = vi.fn();
    },
  };
});

// Mock loader
vi.mock('../../../src/data/config/loader', () => ({
  loadGlobalConfig: vi.fn(),
  ensureCEOConfig: vi.fn(),
  loadCEOConfig: vi.fn(),
  loadBackendsConfig: vi.fn(),
  saveBackendsConfig: vi.fn(),
  loadPositionConfig: vi.fn(),
  loadWorkerConfig: vi.fn(),
  loadTeamConfig: vi.fn(),
  listAvailablePositions: vi.fn(),
}));

describe('CEOWorker Validation', () => {
  const mockCEOConfig = {
    id: 'ceo',
    name: 'CEO',
    backend: 'openai',
    model: 'gpt-4',
    system_prompt: 'You are the CEO of AI.Office.',
  };

  // Worker databases go here; removed after the suite
  const dataDir = fs.mkdtempSync(path.join(tmpdir(), 'ai-office-data-'));
  afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const mockGlobalConfig = {
    data_directory: dataDir,
    logging: { level: 'info', format: 'text' },
  };

  let agent: CEOWorker;
  let office: Office;
  let mockMastraInstance: any;
  let testDir: string;

  beforeEach(async () => {
    CEOWorker.resetInstance();
    testDir = path.join(
      tmpdir(),
      `ai-office-validation-${Math.random().toString(36).slice(2)}`
    );
    fs.mkdirSync(testDir, { recursive: true });
    office = new Office(testDir, ':memory:');
    vi.mocked(loader.loadBackendsConfig).mockReturnValue({
      backends: {
        openai: { type: 'openai', api_key: 'test-key' },
      },
    } as any);

    vi.mocked(loader.listAvailablePositions).mockReturnValue([
      {
        id: 'coder',
        name: 'Coder',
        description: 'Writes code',
        tools: { allowed: ['read_file', 'write_file'] },
      },
      {
        id: 'tester',
        name: 'Tester',
        description: 'Tests code',
        tools: { allowed: ['execute_code'] },
      },
    ] as any);

    agent = CEOWorker.getInstance(
      office,
      mockCEOConfig as any,
      mockGlobalConfig as any,
      undefined,
      new DefaultMessageBus()
    );

    // Start the agent to initialize mastraAgent
    await agent.start();

    // Access the private mastraAgent for mocking
    mockMastraInstance = (agent as any).mastraAgent;
  });

  afterEach(async () => {
    if (agent && (agent as any).isActive) {
      await agent.stop();
    }
    await office.close();
    if (testDir && fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should retry when an invalid position is proposed', async () => {
    // First call returns invalid position 'hacker'
    // Second call returns valid position 'coder'
    mockMastraInstance.generate
      .mockResolvedValueOnce({
        object: {
          formal_name: 'Test Project',
          team_composition: [
            { position_id: 'hacker', count: 1, reason: 'Bad' },
          ],
        },
      })
      .mockResolvedValueOnce({
        object: {
          formal_name: 'Test Project',
          team_composition: [
            { position_id: 'coder', count: 1, reason: 'Good' },
          ],
        },
      });

    const projectId = 'test-project';
    agent.addProject({
      id: projectId,
      description: 'Test',
      rootDirectory: testDir,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // We need to call the projectManager.handleAnalyzeProject or simulate it
    await (agent as any).projectManager.handleAnalyzeProject(projectId);

    // Should have called generate twice
    expect(mockMastraInstance.generate).toHaveBeenCalledTimes(2);

    // Second call should have included feedback
    const secondCallPrompt = mockMastraInstance.generate.mock.calls[1][0];
    expect(secondCallPrompt).toContain('Your previous proposal was invalid');
    expect(secondCallPrompt).toContain('Position ID "hacker" is not available');

    // Project should now be proposed with valid team
    const project = agent.getProject(projectId);
    expect(project?.status).toBe('proposed');
  });

  it('should fail after max retries', async () => {
    // All calls return invalid positions
    mockMastraInstance.generate.mockResolvedValue({
      object: {
        formal_name: 'Test Project',
        team_composition: [{ position_id: 'hacker', count: 1, reason: 'Bad' }],
      },
    });

    const projectId = 'test-project-fail';
    agent.addProject({
      id: projectId,
      description: 'Test',
      rootDirectory: testDir,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await expect(
      (agent as any).projectManager.handleAnalyzeProject(projectId)
    ).rejects.toThrow(
      'Failed to generate a valid project analysis after multiple attempts'
    );

    expect(mockMastraInstance.generate).toHaveBeenCalledTimes(3);

    const project = agent.getProject(projectId);
    expect(project?.status).toBe('failed');
  });

  it('should include available positions in the prompt', async () => {
    mockMastraInstance.generate.mockResolvedValue({
      object: {
        formal_name: 'Test Project',
        team_composition: [{ position_id: 'coder', count: 1, reason: 'Good' }],
      },
    });

    const projectId = 'test-project-prompt';
    agent.addProject({
      id: projectId,
      description: 'Test',
      rootDirectory: testDir,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await (agent as any).projectManager.handleAnalyzeProject(projectId);

    const firstCallPrompt = mockMastraInstance.generate.mock.calls[0][0];
    expect(firstCallPrompt).toContain(
      'Available positions you can use for the team:'
    );
    expect(firstCallPrompt).toContain('ID: coder');
    expect(firstCallPrompt).toContain(
      'Capabilities (Tools): read_file, write_file'
    );
    expect(firstCallPrompt).toContain('ID: tester');
    expect(firstCallPrompt).toContain('Capabilities (Tools): execute_code');
  });
});
