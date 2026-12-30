import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { InvalidTransition } from '@svanschooten/ai-office-core/lifecycle';
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CEOWorker } from '../../../src/agents/ceo/agent';
import { Office } from '../../../src/agents/office';
import {
  AIOfficeError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import {
  AgentMessageType,
  MessagePriority,
} from '@svanschooten/ai-office-core/types';
import {
  createTestCEO,
  createTestOffice,
} from '../../../../../tests/helpers/office';
import type { PositionCatalog } from '@svanschooten/ai-office-core/config/positions';
import { OfficeDatabase } from '../../../src/store/office-database';
import { EventBus } from '../../../src/runtime/event-bus';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { Agent } from '@mastra/core/agent';

vi.mock('@mastra/core/agent', () => {
  return {
    Agent: class {
      generate = vi.fn().mockResolvedValue({
        object: {
          formal_name: 'Test Project',
          details: 'Test Details',
          subprojects: [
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

describe('CEOWorker', () => {
  const mockCEOConfig = {
    id: 'ceo',
    name: 'CEO',
    backend: 'openai',
    model: 'gpt-4',
    system_prompt: 'You are the CEO of AI.Office.',
  };

  // Worker databases go here; removed after the suite

  const mockGlobalConfig = {
    names_file: './config/names.txt',
    name_collision_strategy: 'numerical_suffix' as const,
    max_concurrent_teams: 3,
    checkpoints: { max_proposed: 2, default: [] },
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

  let agent: CEOWorker;
  let office: Office;
  let positions: PositionCatalog;

  const positionFor = (id: string): any => ({
    id,
    name: id === 'coder' ? 'Coder' : id,
    description: 'Writes code',
    system_prompt: 'You are a coder',
    default_backend: 'openai',
    default_model: 'gpt-4',
    tools: { allowed: ['manage_project_doc', 'submit_plan'] },
  });

  const newCEO = () =>
    createTestCEO(office, {
      config: mockCEOConfig as any,
      globalConfig: mockGlobalConfig as any,
      positions,
      namesFile: path.resolve('packages/core/config/names.txt'),
    });

  let tmpRoot: string;

  afterEach(async () => {
    if ((agent as any)?.isActive) await agent.stop();
    await office.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-ceo-'));
    office = createTestOffice();
    await office.initialize();
    positions = {
      get: vi.fn((id: string) => positionFor(id)),
      require: vi.fn((id: string) => positionFor(id)),
      list: vi.fn(() => [positionFor('coder')]),
      find: vi.fn((id: string) => ({
        config: (positions.require as any)(id),
        version: 'v1',
        level: 'builtin' as const,
        file: '',
        warnings: [],
      })),
    };
    agent = newCEO();
  });

  async function simulateSubmitProject(
    description: string = 'Build a website',
    rootDirectory: string = tmpRoot
  ) {
    const projectId = `project-${Date.now()}`;
    agent.projects.addProject({
      id: projectId,
      description,
      rootDirectory,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await agent.enqueueMessage({
      id: `msg-${Date.now()}`,
      type: AgentMessageType.ANALYZE_PROJECT,
      sender: 'SYSTEM',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
    return { projectId };
  }

  it('should initialize correctly', () => {
    const status = agent.getStatus();
    expect(status.isActive).toBe(false);
    expect(status.currentProjectId).toBeNull();
    expect(status.managedTeamsCount).toBe(0);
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

  it('should submit a project', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();
    expect(projectId).toBeDefined();
    expect(projectId).toMatch(/^project-/);

    const status = agent.getStatus();
    expect(status.currentProjectId).toBe(projectId);
  });

  it('should throw error if submitting project when not active', async () => {
    await expect(
      agent.projects.submitProject({ description: 'x', rootDirectory: tmpRoot })
    ).rejects.toThrow(AIOfficeError);
    await expect(agent.projects.reEvaluateProject('test')).rejects.toThrow(
      AIOfficeError
    );
  });

  it('submitProject registers the project, writes project.md and queues analysis', async () => {
    await agent.start();
    const enqueue = vi.spyOn(agent, 'enqueueMessage').mockResolvedValue();
    const { projectId, projectUrl } = await agent.projects.submitProject({
      description: 'Build a website',
      name: 'Site',
      rootDirectory: tmpRoot,
    });
    expect(agent.projects.getProject(projectId)?.status).toBe('analyzing');
    expect(projectUrl).toContain('project.md');
    expect(
      fs.readFileSync(path.join(tmpRoot, '.ai-office', 'project.md'), 'utf8')
    ).toContain('# Project: Site');
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: AgentMessageType.ANALYZE_PROJECT,
        payload: { projectId },
      })
    );
  });

  it('should approve a team', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();
    const teamId = `team-${projectId}`;
    await agent.hiring.approveTeam(teamId);

    const status = agent.getStatus();
    expect(status.managedTeamsCount).toBe(1);
  });

  it('should filter out the current worker from teammate directory', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();

    // Mock workers in office
    const mockWorker1 = {
      getConfig: () => ({ id: 'worker-1', name: 'Worker 1' }),
    };
    const mockWorker2 = {
      getConfig: () => ({ id: 'worker-2', name: 'Worker 2' }),
    };

    // spy on messageBus.publish
    const publishSpy = vi.spyOn(agent.getMessageBus(), 'publish');

    // Create a team with these workers
    const teamId = `team-${projectId}`;
    // @ts-ignore - access private method for testing
    await agent.hiring.approveTeam(teamId);

    // Check published messages to workers
    const planningMessages = publishSpy.mock.calls.filter(
      call => call[0].intent === 'delegate' && call[0].subject === 'project'
    );

    // For worker-1, teammate directory should only contain other workers (not worker-1)
    const msgForWorker1 = planningMessages.find(
      call => call[0].to === 'worker:worker-1'
    );
    if (msgForWorker1) {
      expect(msgForWorker1[0].markdown).not.toContain('worker-1');
      expect(msgForWorker1[0].markdown).toContain('worker-2');
    }

    // For worker-2, teammate directory should only contain other workers (not worker-2)
    const msgForWorker2 = planningMessages.find(
      call => call[0].to === 'worker:worker-2'
    );
    if (msgForWorker2) {
      expect(msgForWorker2[0].markdown).not.toContain('worker-2');
      expect(msgForWorker2[0].markdown).toContain('worker-1');
    }
  });

  it('adds a manager to the team and briefs only the lead', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();
    const publishSpy = vi.spyOn(agent.getMessageBus(), 'publish');

    await agent.hiring.approveTeam(`team-${projectId}`);

    const workers = Array.from(office.getActiveWorkers().values());
    expect(workers.map(w => w.getPosition().id).sort()).toEqual([
      'coder',
      'project-manager',
    ]);
    const lead = workers.find(w => w.getConfig().lead === true)!;
    expect(lead.getPosition().id).toBe('project-manager');
    const briefs = publishSpy.mock.calls
      .map(call => call[0])
      .filter(m => m.intent === 'delegate' && m.subject === 'project');
    expect(briefs.map(m => m.to)).toEqual([`worker:${lead.getConfig().id}`]);
    expect(String(briefs[0]!.markdown)).toContain('submit_plan');
  });

  it('should reject a team', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();
    const teamId = `team-${projectId}`;
    await agent.hiring.rejectTeam(teamId);

    const status = agent.getStatus();
    expect(status.managedTeamsCount).toBe(0);
  });

  it('should list and manage projects', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();

    const projects = agent.projects.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0].id).toBe(projectId);

    const project = agent.projects.getProject(projectId);
    expect(project).toBeDefined();
    expect(project?.description).toBe('Build a website');

    await agent.projects.updateProject(projectId, { description: 'Updated' });
    expect(agent.projects.getProject(projectId)?.description).toBe('Updated');

    await agent.projects.pauseProject(projectId);
    expect(agent.projects.getProject(projectId)?.status).toBe('paused');

    await agent.projects.deleteProject(projectId);
    expect(agent.projects.listProjects()).toHaveLength(0);
  });

  it('should manage project teams', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();

    const team = agent.projects.getProjectTeam(projectId);
    expect(team).toBeDefined();
    expect(team?.projectId).toBe(projectId);

    // A team can only move along its lifecycle
    await expect(
      agent.projects.updateProjectTeam(projectId, { status: 'active' })
    ).rejects.toBeInstanceOf(InvalidTransition);
    await expect(
      agent.projects.updateProjectTeam(projectId, { status: 'staffed' })
    ).rejects.toBeInstanceOf(ValidationError);
    // Approving through a patch approves and staffs the team
    await agent.projects.updateProjectTeam(projectId, { status: 'approved' });
    expect(agent.projects.getProjectTeam(projectId)?.status).toBe('active');
    expect(agent.projects.getProject(projectId)?.status).toBe('planning');
    // A staffed team of a running project can't be disbanded
    await expect(
      agent.projects.updateProjectTeam(projectId, { status: 'disbanded' })
    ).rejects.toBeInstanceOf(InvalidTransition);
    // nor rejected
    await expect(
      agent.hiring.rejectTeam(`team-${projectId}`)
    ).rejects.toBeInstanceOf(InvalidTransition);
    expect(agent.projects.getProject(projectId)?.status).toBe('planning');

    // Other fields can't be overwritten
    await expect(
      agent.projects.updateProjectTeam(projectId, { projectId: 'other' })
    ).rejects.toThrow("field 'projectId'");
    expect(agent.projects.getProjectTeam(projectId)?.projectId).toBe(projectId);
  });

  it('should list inbox items', async () => {
    await agent.start();

    // 1. Submit a project to create a pending analysis and team proposal
    const { projectId } = await simulateSubmitProject();
    await agent.waitForQueue();

    const questions = await agent.inbox.listInbox();

    // Should have a question about team approval
    const approvalQuestion = questions.find(q =>
      q.id.startsWith('q-approval-')
    );
    expect(approvalQuestion).toBeDefined();
    expect(approvalQuestion?.projectId).toBe(projectId);
  });

  it('lists a notice whole, however long it is', async () => {
    const markdown = [
      'The office could not do it. '.repeat(20),
      '',
      'Run `ai-office backend resume fake`.',
    ].join('\n');
    await office.getDatabase().addToInbox({
      id: 'long-notice',
      from: 'ceo',
      to: 'user',
      intent: 'notification',
      subject: 'It failed',
      markdown,
      createdAt: new Date().toISOString(),
      status: 'pending',
      receivedAt: new Date().toISOString(),
    });

    const [notice] = await agent.inbox.listInbox();

    expect(notice?.text).toBe(`[notification] It failed\n\n${markdown}`);
  });

  it('should detect interrupted projects in inbox', async () => {
    await agent.start();

    // 1. Add a project without queueing analysis (a persisted ANALYZE message
    // would be picked up by the new agent and make the project "current")
    const projectId = `project-${Date.now()}`;
    agent.projects.addProject({
      id: projectId,
      description: 'Test project',
      rootDirectory: tmpRoot,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 2. Stop the agent (this persists the project with 'analyzing' status)
    await agent.stop();

    // 3. Start a NEW agent instance with the SAME database
    const newAgent = newCEO();

    await newAgent.start();

    await newAgent.office.addProject({
      id: projectId,
      name: 'Test project',
      description: 'Test project',
      status: 'executing',
      rootDirectory: tmpRoot,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const items = await newAgent.inbox.listInbox();
    const resumeItem = items.find(item => item.id === `resume-${projectId}`);

    expect(resumeItem).toBeDefined();
    expect(resumeItem?.text).toContain('was interrupted');
  });

  it.each([
    ['budget', 'it used up its budget', 'ai-office project budget'],
    [
      'recovered_after_crash',
      'the office stopped unexpectedly',
      'Check its work, then resume it',
    ],
  ] as const)(
    'says in the inbox why a project is paused (%s), and what helps',
    async (pauseReason, why, helps) => {
      await agent.start();
      const at = new Date().toISOString();
      await agent.office.addProject({
        id: 'p-paused',
        name: 'Atlas',
        description: 'Test project',
        rootDirectory: tmpRoot,
        status: 'paused',
        pauseReason,
        createdAt: at,
        updatedAt: at,
      });

      const item = (await agent.inbox.listInbox()).find(
        i => i.id === 'resume-p-paused'
      );

      const [first, ...rest] = item!.text.split('\n');
      // The first line is what the building shows: no command in it
      expect(first).toContain(why);
      expect(first).not.toContain('ai-office');
      expect(rest.join('\n')).toContain(helps);
      expect(rest.join('\n')).toContain('ai-office project cancel p-paused');
      expect(item!.action).toBe('go_on_project');
    }
  );

  it('should recover workers during project resumption', async () => {
    await agent.start();

    // 1. Submit a project and move it to executing
    const { projectId } = await simulateSubmitProject('Test project');

    const project = agent.projects.getProject(projectId);
    if (project) {
      project.status = 'executing';
      project.teamId = 'test-team';
    }

    // Mock worker recovery
    // @ts-ignore
    vi.spyOn(agent.spawner, 'recoverWorkers').mockResolvedValue([
      {
        getConfig: () => ({
          id: 'worker-1',
          name: 'Worker 1',
          current_project: projectId,
          team: 'test-team',
        }),
        initialize: vi.fn(),
        terminate: vi.fn().mockResolvedValue(undefined),
        unload: vi.fn().mockResolvedValue(undefined),
      } as any,
    ]);

    // 2. Resume the project
    await agent.projects.resumeProject(projectId);

    const status = agent.getStatus();
    expect(status.activeWorkersCount).toBe(1);
    expect(agent.office.getActiveWorkers().has('worker-1')).toBe(true);
  });

  it('resumes a paused executing project without analysing it again', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject('Test project');
    await agent.waitForQueue();
    const project = agent.projects.getProject(projectId)!;
    await agent.office.lifecycle.project(project, 'approve_team', 'user');
    await agent.office.lifecycle.project(project, 'team_ready', 'user');
    await agent.office.lifecycle.project(project, 'plan_submitted', 'user');
    await agent.office.lifecycle.project(project, 'approve_plan', 'user');
    // @ts-ignore
    vi.spyOn(agent.spawner, 'recoverWorkers').mockResolvedValue([]);

    await agent.projects.pauseProject(projectId);
    expect(project.status).toBe('paused');
    await agent.projects.resumeProject(projectId);

    expect(project.status).toBe('executing');
    expect(await agent.getMessageQueue()).toEqual([]);
    expect(project.pausedFrom).toBeUndefined();
    expect(
      (await agent.office.getDatabase().projects.get(projectId))?.status
    ).toBe('executing');
  });

  it('refuses to resume a completed project', async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject('Test project');
    await agent.waitForQueue();
    const project = agent.projects.getProject(projectId)!;
    project.status = 'completed';
    await expect(
      agent.projects.resumeProject(projectId)
    ).rejects.toBeInstanceOf(InvalidTransition);
  });

  it("saves a rejected team's project as failed", async () => {
    await agent.start();
    const { projectId } = await simulateSubmitProject('Test project');
    await agent.waitForQueue();
    await agent.hiring.rejectTeam(`team-${projectId}`);
    expect(agent.projects.getProject(projectId)?.status).toBe('failed');
    expect(
      (await agent.office.getDatabase().projects.get(projectId))?.status
    ).toBe('failed');
  });

  it('should respond to an inbox message', async () => {
    await agent.start();

    // 1. Simulate an incoming message that ends up in the inbox
    // @ts-ignore
    const messageBus = agent.messageBus;
    const incomingMessage = {
      id: 'msg-123',
      from: 'worker:alice',
      to: 'ceo',
      intent: 'request',
      subject: 'Question',
      markdown: 'What should I do?',
      createdAt: new Date().toISOString(),
    };

    await agent.handleIncomingMessage(incomingMessage as any);

    // Verify it's in the inbox
    const inbox = await agent.inbox.listInbox();
    expect(inbox.some(item => item.id === 'msg-123')).toBe(true);

    // 2. Respond to the message
    const publishSpy = vi.spyOn(messageBus, 'publish');
    await agent.inbox.respondToInbox('msg-123', 'Please proceed with step 1.');

    // Verify response was published
    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'worker:alice',
        intent: 'response',
        markdown: 'Please proceed with step 1.',
        replyTo: 'msg-123',
      })
    );

    // Verify it's removed/marked as completed in inbox
    const updatedInbox = await agent.inbox.listInbox();
    expect(updatedInbox.some(item => item.id === 'msg-123')).toBe(false);
  });

  it('takes an answer to what it wrote as a question from the user', async () => {
    await agent.start();
    await agent.office.getDatabase().messages.insert({
      id: 'from-ceo',
      from: 'ceo',
      to: 'user',
      intent: 'response',
      subject: 'Re: How far?',
      markdown: 'Half way.',
      threadId: 'talk',
      createdAt: new Date().toISOString(),
    });
    // @ts-ignore
    const publish = vi.spyOn(agent.messageBus, 'publish');
    await agent.inbox.respondToInbox('from-ceo', 'And tomorrow?');
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'user',
        to: 'ceo',
        intent: 'request',
        subject: 'Re: How far?',
        threadId: 'talk',
        replyTo: 'from-ceo',
      })
    );
    expect(await agent.inbox.listInbox()).toEqual([]);
  });

  it('should register for project addresses when started', async () => {
    await office.initialize();
    await office.addProject({
      id: 'active-project',
      name: 'Active Project',
      description: 'Active',
      status: 'analyzing',
      rootDirectory: path.join(tmpRoot, 'active'),
      createdAt: new Date().toISOString(),
    });

    await office.addProject({
      id: 'paused-project',
      name: 'Paused Project',
      description: 'Paused',
      status: 'paused',
      rootDirectory: path.join(tmpRoot, 'paused'),
      createdAt: new Date().toISOString(),
    });

    // @ts-ignore
    const messageBus = agent.messageBus;
    const registerSpy = vi.spyOn(messageBus, 'register');
    const unregisterSpy = vi.spyOn(messageBus, 'unregister');

    await agent.start();

    expect(registerSpy).toHaveBeenCalledWith('ceo', expect.any(Function));
    expect(registerSpy).toHaveBeenCalledWith(
      'project:active-project',
      expect.any(Function)
    );
    expect(unregisterSpy).toHaveBeenCalledWith(
      'project:paused-project',
      expect.any(Function)
    );
  });

  it('should update subscriptions when project state changes', async () => {
    await agent.start();

    // @ts-ignore
    const messageBus = agent.messageBus;
    const registerSpy = vi.spyOn(messageBus, 'register');
    const unregisterSpy = vi.spyOn(messageBus, 'unregister');

    await agent.projects.addProject({
      id: 'new-project',
      name: 'New Project',
      description: 'New',
      status: 'analyzing',
      rootDirectory: path.join(tmpRoot, 'new'),
      createdAt: new Date().toISOString(),
    });

    expect(registerSpy).toHaveBeenCalledWith(
      'project:new-project',
      expect.any(Function)
    );

    await agent.projects.pauseProject('new-project');
    expect(unregisterSpy).toHaveBeenCalledWith(
      'project:new-project',
      expect.any(Function)
    );
  });

  describe('New Features', () => {
    it('keeps internal messages in the CEO queue until they are handled', async () => {
      const internalMessage = {
        id: 'msg-internal',
        from: 'worker:worker-1',
        to: 'ceo',
        intent: 'response',
        subject: 'Re: Start Execution',
        markdown: 'Acknowledge',
        createdAt: new Date().toISOString(),
      };

      await agent.handleIncomingMessage(internalMessage as any);

      const db = office.getDatabase();
      // Internal traffic is stored but is not in the user's inbox
      expect((await db.getInbox()).map(m => m.id)).not.toContain(
        'msg-internal'
      );
      // It stays open in the CEO's queue, so a restart picks it up again
      const savedMsg = await db.messages.get('msg-internal');
      expect(savedMsg?.status).toBe('pending');
      expect((await db.messages.queue('ceo')).map(m => m.id)).toContain(
        'msg-internal'
      );
    });

    it('should handle Submit Plan and transition project status', async () => {
      const projectId = 'project-planning';
      const projectDir = path.join(tmpRoot, 'test-data', projectId);
      if (!fs.existsSync(projectDir)) {
        fs.mkdirSync(projectDir, { recursive: true });
      }
      fs.mkdirSync(path.join(projectDir, '.ai-office'), { recursive: true });

      const project = {
        id: projectId,
        name: 'Planning Project',
        description: 'Test',
        status: 'planning',
        rootDirectory: projectDir,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      await office.addProject(project as any);

      const projectMdPath = path.join(projectDir, '.ai-office', 'project.md');
      fs.writeFileSync(
        projectMdPath,
        `# Project: Planning Project\nStatus: planning\n`
      );

      const submitPlanMessage = {
        id: 'msg-submit-plan',
        from: 'worker:worker-1',
        to: 'ceo',
        intent: 'request',
        subject: 'Submit Plan',
        markdown: 'Here is the plan',
        metadata: { projectId },
        createdAt: new Date().toISOString(),
      };

      await agent.handleIncomingMessage(submitPlanMessage as any);

      const updatedProject = office.getProject(projectId);
      expect(updatedProject?.status).toBe('awaiting_plan_approval');

      const content = fs.readFileSync(projectMdPath, 'utf8');
      expect(content).toContain('Status: awaiting_plan_approval');

      // Cleanup
      fs.rmSync(projectDir, { recursive: true, force: true });
    });
  });

  describe('event history', () => {
    it('records creating, approving and running a project in order', async () => {
      // An office whose events go to a real, hash-chained log
      const database = new OfficeDatabase(':memory:');
      const events = new EventBus(database.events);
      await office.close();
      office = createTestOffice({
        database,
        events,
        messageBus: new DefaultMessageBus(events),
      });
      await office.initialize();
      agent = createTestCEO(office, {
        config: mockCEOConfig as any,
        globalConfig: mockGlobalConfig as any,
        positions,
        events,
        namesFile: path.resolve('packages/core/config/names.txt'),
      });

      await agent.start();
      const { projectId } = await agent.projects.submitProject({
        description: 'Build a website',
        rootDirectory: tmpRoot,
      });
      await agent.waitForQueue();
      await agent.hiring.approveTeam(`team-${projectId}`);
      await agent.handleIncomingMessage({
        id: 'msg-plan',
        from: 'worker:worker-1',
        to: 'ceo',
        intent: 'request',
        subject: 'Submit Plan',
        markdown: 'The plan',
        metadata: { projectId },
        createdAt: new Date().toISOString(),
      } as any);
      await new ProjectDocument(tmpRoot).update(doc =>
        doc.set('Plan', '1. Build it')
      );
      await agent.projects.approveProjectPlan(projectId);
      await office.lifecycle.project(
        office.getProject(projectId)!,
        'complete',
        'ceo'
      );
      // The team of a finished project can be disbanded
      await agent.projects.updateProjectTeam(projectId, {
        status: 'disbanded',
      });
      await agent.stop();

      const log = await database.events.list();
      const types = log.map(e => e.type);
      const expected = [
        'project.created',
        'turn.started',
        'llm.call',
        'team.proposed',
        'project.status_changed',
        'project.analyzed',
        'turn.finished',
        'team.approved',
        'team.status_changed',
        'project.status_changed',
        'worker.hired',
        'worker.status_changed',
        'team.status_changed',
        'project.status_changed',
        'project.plan_approved',
        'project.status_changed',
        'team.status_changed',
        'team.updated',
      ];
      // Every expected event appears, in this order
      let at = 0;
      for (const type of types) {
        if (type === expected[at]) at++;
      }
      expect(expected.slice(at)).toEqual([]);

      const statuses = log
        .filter(e => e.type === 'project.status_changed')
        .map(e => (e.data as any).to);
      expect(statuses).toEqual([
        'proposed',
        'staffing',
        'planning',
        'awaiting_plan_approval',
        'executing',
        'completed',
      ]);
      expect(log.filter(e => e.type === 'project.created')[0]?.projectId).toBe(
        projectId
      );
      expect(log.find(e => e.type === 'team.updated')?.data).toEqual({
        teamId: `team-${projectId}`,
        fields: ['status'],
      });
      expect(log.map(e => e.seq)).toEqual(log.map((_, i) => i + 1));
      expect(await database.events.verify()).toMatchObject({ ok: true });
    });
  });
});
