import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from 'vitest';
import { CEOWorker } from '../../../src/agents/ceo/agent';
import { Office } from '../../../src/agents/office';
import {
  createTestCEO,
  createTestOffice,
  positionsOf,
} from '../../../../../tests/helpers/office';
import { Agent } from '@mastra/core/agent';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';

// Mock Mastra Agent
vi.mock('@mastra/core/agent', () => {
  return {
    Agent: class {
      generate = vi.fn();
    },
  };
});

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
    testDir = path.join(
      tmpdir(),
      `ai-office-validation-${Math.random().toString(36).slice(2)}`
    );
    fs.mkdirSync(testDir, { recursive: true });
    office = createTestOffice();

    agent = createTestCEO(office, {
      config: mockCEOConfig as any,
      globalConfig: mockGlobalConfig as any,
      positions: positionsOf(
        {
          id: 'coder',
          name: 'Coder',
          description: 'Writes code',
          tools: { allowed: ['read_file', 'write_file'] },
        } as any,
        {
          id: 'tester',
          name: 'Tester',
          description: 'Tests code',
          tools: { allowed: ['execute_code'] },
        } as any
      ),
    });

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
    agent.projects.addProject({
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
    const project = agent.projects.getProject(projectId);
    expect(project?.status).toBe('proposed');
  });

  it('asks again when the answer holds no analysis at all', async () => {
    mockMastraInstance.generate
      .mockResolvedValueOnce({
        text: 'Here is my analysis.',
        object: undefined,
      })
      .mockResolvedValueOnce({
        object: {
          formal_name: 'Test Project',
          team_composition: [
            { position_id: 'coder', count: 1, reason: 'Good' },
          ],
        },
      });
    agent.projects.addProject({
      id: 'empty-answer',
      description: 'Test',
      rootDirectory: testDir,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await (agent as any).projectManager.handleAnalyzeProject('empty-answer');

    expect(mockMastraInstance.generate.mock.calls[1][0]).toContain(
      'Your answer had no team_composition'
    );
    expect(agent.projects.getProject('empty-answer')?.status).toBe('proposed');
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
    agent.projects.addProject({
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

    const project = agent.projects.getProject(projectId);
    expect(project?.status).toBe('failed');

    // The user hears of it, with how to try again
    const inbox = await office.getDatabase().messages.mailbox('user');
    expect(inbox.map(m => m.subject)).toEqual([
      'Analysis failed: ' + projectId,
    ]);
    expect(inbox[0]!.markdown).toContain('ai-office project resume');
    expect(inbox[0]!.markdown).toContain('```text\nFailed to generate');

    // A retried message for the failed project does nothing
    await (agent as any).projectManager.handleAnalyzeProject(projectId);
    expect(mockMastraInstance.generate).toHaveBeenCalledTimes(3);
    expect(project?.status).toBe('failed');
  });

  it('drops an analysis that comes after the project was paused', async () => {
    const projectId = 'test-project-paused';
    agent.projects.addProject({
      id: projectId,
      description: 'Test',
      rootDirectory: testDir,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    mockMastraInstance.generate.mockImplementation(async () => {
      // The user pauses while the model works
      await office.lifecycle.project(
        agent.projects.getProject(projectId)!,
        'pause',
        'user'
      );
      return {
        object: {
          formal_name: 'Test Project',
          team_composition: [
            { position_id: 'coder', count: 1, reason: 'Good' },
          ],
        },
      };
    });

    await (agent as any).projectManager.handleAnalyzeProject(projectId);

    expect(agent.projects.getProject(projectId)?.status).toBe('paused');
    expect(office.getTeam(`team-${projectId}`)).toBeUndefined();
    expect(await office.getDatabase().messages.mailbox('user')).toEqual([]);
  });

  it('should include available positions in the prompt', async () => {
    mockMastraInstance.generate.mockResolvedValue({
      object: {
        formal_name: 'Test Project',
        team_composition: [{ position_id: 'coder', count: 1, reason: 'Good' }],
      },
    });

    const projectId = 'test-project-prompt';
    agent.projects.addProject({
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
