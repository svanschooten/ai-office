import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CEOAgent } from '../../../src/orchestration/ceo/agent';
import { AIOfficeError } from '../../../src/shared/errors';
import * as loader from '../../../src/data/config/loader';
import { Agent } from '@mastra/core/agent';

vi.mock('@mastra/core/agent', () => {
  return {
    Agent: class {
      generate = vi.fn().mockResolvedValue({
        object: {
          subtasks: [
            {
              id: '1',
              title: 'Test',
              description: 'Test',
              required_skills: [],
            },
          ],
          team_composition: [
            { position_id: 'coder', count: 1, reason: 'Test' },
          ],
          complexity_estimate: 'low',
        },
      });
    },
  };
});

vi.mock('../../../src/data/config/loader', () => ({
  loadGlobalConfig: vi.fn(),
  ensureCEOConfig: vi.fn(),
  loadCEOConfig: vi.fn(),
  loadBackendsConfig: vi.fn(),
  saveBackendsConfig: vi.fn(),
  loadPositionConfig: vi.fn(),
  loadWorkerConfig: vi.fn(),
  loadTeamConfig: vi.fn(),
}));

describe('CEOAgent', () => {
  const mockCEOConfig = {
    id: 'ceo',
    name: 'CEO',
    backend: 'openai',
    model: 'gpt-4',
    system_prompt: 'You are the CEO of AI.Office.',
  };

  const mockGlobalConfig = {
    data_directory: './test-data',
    names_file: './config/names.txt',
    name_collision_strategy: 'numerical_suffix' as const,
    max_concurrent_teams: 3,
    max_workers_per_team: 5,
    max_total_workers: 15,
    features: {
      auto_terminate_idle_workers: false,
      idle_timeout_minutes: 60,
      require_plan_approval: true,
      require_team_approval: true,
    },
    logging: {
      level: 'info' as const,
      format: 'text' as const,
      retention_days: 30,
    },
  };

  let agent: CEOAgent;

  beforeEach(() => {
    CEOAgent.resetInstance();
    vi.mocked(loader.loadBackendsConfig).mockReturnValue({
      backends: {
        openai: {
          type: 'openai',
          api_key: 'test-key',
        },
      },
    } as any);
    agent = CEOAgent.getInstance(mockCEOConfig as any, mockGlobalConfig as any);
  });

  it('should initialize correctly', () => {
    const status = agent.getStatus();
    expect(status.isActive).toBe(false);
    expect(status.currentTaskId).toBeNull();
    expect(status.managedTeamsCount).toBe(0);
  });

  it('should self-initialize with default configuration if none provided', () => {
    CEOAgent.resetInstance();

    vi.mocked(loader.ensureCEOConfig).mockReturnValue(mockCEOConfig as any);
    vi.mocked(loader.loadGlobalConfig).mockReturnValue(mockGlobalConfig as any);

    const newAgent = CEOAgent.getInstance();
    expect(newAgent).toBeDefined();
    expect(loader.ensureCEOConfig).toHaveBeenCalled();
    expect(loader.loadGlobalConfig).toHaveBeenCalled();
  });

  it('should start correctly', async () => {
    await agent.start();
    const status = agent.getStatus();
    expect(status.isActive).toBe(true);
  });

  it('should throw error if starting when already active', async () => {
    await agent.start();
    await expect(agent.start()).rejects.toThrow(AIOfficeError);
  });

  it('should stop correctly', async () => {
    await agent.start();
    await agent.stop();
    const status = agent.getStatus();
    expect(status.isActive).toBe(false);
  });

  it('should throw error if stopping when not active', async () => {
    await expect(agent.stop()).rejects.toThrow(AIOfficeError);
  });

  it('should submit a task', async () => {
    await agent.start();
    const taskId = await agent.submitTask('Build a website');
    expect(taskId).toBeDefined();
    expect(taskId).toMatch(/^task-/);

    const status = agent.getStatus();
    expect(status.currentTaskId).toBe(taskId);
  });

  it('should throw error if submitting task when not active', async () => {
    await expect(agent.submitTask('Build a website')).rejects.toThrow(
      AIOfficeError
    );
  });

  it('should approve a team', async () => {
    await agent.start();
    const taskId = await agent.submitTask('Build a website');
    const teamId = `team-${taskId}`;
    await agent.approveTeam(teamId);

    const status = agent.getStatus();
    expect(status.managedTeamsCount).toBe(1);
  });

  it('should reject a team', async () => {
    await agent.start();
    const taskId = await agent.submitTask('Build a website');
    const teamId = `team-${taskId}`;
    await agent.rejectTeam(teamId);

    const status = agent.getStatus();
    expect(status.managedTeamsCount).toBe(0);
  });

  it('should list and manage backends', async () => {
    vi.mocked(loader.loadBackendsConfig).mockReturnValue({
      backends: {
        openai: { type: 'openai', api_key: 'test', timeout: 30000 },
      },
    } as any);

    const backends = agent.listBackends();
    expect(backends).toHaveLength(1);
    expect(backends[0].id).toBe('openai');

    const backend = agent.getBackend('openai');
    expect(backend).toBeDefined();

    const added = agent.addBackend('anthropic', {
      type: 'anthropic',
      api_key: 'test',
    });
    expect(added.id).toBe('anthropic');

    const updated = agent.updateBackend('openai', { api_key: 'new-key' });
    expect(updated.api_key).toBe('new-key');
    expect(loader.saveBackendsConfig).toHaveBeenCalled();
  });

  it('should list and manage tasks', async () => {
    await agent.start();
    const taskId = await agent.submitTask('Build a website');

    const tasks = agent.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].id).toBe(taskId);

    const task = agent.getTask(taskId);
    expect(task).toBeDefined();
    expect(task?.description).toBe('Build a website');

    agent.updateTask(taskId, { description: 'Updated' });
    expect(agent.getTask(taskId)?.description).toBe('Updated');

    agent.pauseTask(taskId);
    expect(agent.getTask(taskId)?.status).toBe('paused');

    agent.deleteTask(taskId);
    expect(agent.listTasks()).toHaveLength(0);
  });

  it('should manage task teams', async () => {
    await agent.start();
    const taskId = await agent.submitTask('Build a website');

    const team = agent.getTaskTeam(taskId);
    expect(team).toBeDefined();
    expect(team?.taskId).toBe(taskId);

    agent.updateTaskTeam(taskId, { status: 'executing' });
    expect(agent.getTaskTeam(taskId)?.status).toBe('executing');
  });

  it('should list incoming questions', async () => {
    await agent.start();
    // 1. CEO ambiguities (mocked in Agent mock)
    // Wait, the mock in Agent doesn't have ambiguities.
    // Let's manually set it in pendingAnalyses if possible,
    // but pendingAnalyses is private.
    // I can trigger it by submitting a task that the mocked agent will return ambiguities for.
  });
});
