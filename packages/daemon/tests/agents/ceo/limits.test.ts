import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Office } from '../../../src/agents/office';
import type { CEOWorker, CEODeps } from '../../../src/agents/ceo/agent';
import type { ProjectStatus } from '@svanschooten/ai-office-core/types';
import { LimitExceededError } from '@svanschooten/ai-office-core/errors';
import {
  createTestCEO,
  createTestOffice,
  positionsOf,
} from '../../../../../tests/helpers/office';

const coder = {
  id: 'coder',
  name: 'Coder',
  system_prompt: 'You are a coder',
  default_backend: 'openai',
  default_model: 'gpt-4',
  tools: { allowed: ['manage_project_doc', 'submit_plan'] },
};

const manager = {
  ...coder,
  id: 'project-manager',
  name: 'Project Manager',
  role: 'project_manager',
};

describe('office limits', () => {
  let office: Office;
  let ceo: CEOWorker;
  let root: string;

  const start = async (limits: Record<string, number>) => {
    office = createTestOffice();
    ceo = createTestCEO(office, {
      positions: positionsOf(coder as any, manager as any),
      globalConfig: {
        name_collision_strategy: 'numerical_suffix',
        ...limits,
      } as unknown as CEODeps['globalConfig'],
    });
    await ceo.start();
    // Their turns are not what is tested here
    vi.spyOn(ceo as any, 'runTurn').mockResolvedValue({});
  };

  const propose = async (id: string, count: number) => {
    const now = new Date().toISOString();
    await office.addProject({
      id,
      description: id,
      rootDirectory: path.join(root, id),
      status: 'proposed',
      createdAt: now,
      updatedAt: now,
    });
    const teamId = `team-${id}`;
    await office.saveTeam(teamId, {
      projectId: id,
      status: 'proposed',
      analysis: {
        team_composition: [{ position_id: 'coder', count, reason: 'work' }],
      } as any,
    });
    return teamId;
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-limits-'));
  });

  afterEach(async () => {
    await ceo.stop();
    await office.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('refuses a team larger than max_workers_per_team', async () => {
    await start({ max_workers_per_team: 2 });
    const team = await propose('p1', 3);

    await expect(ceo.hiring.approveTeam(team)).rejects.toThrow(
      LimitExceededError
    );

    expect(office.getTeam(team)?.status).toBe('proposed');
    expect(office.getProject('p1')?.status).toBe('proposed');
    expect(office.getActiveWorkers().size).toBe(0);
  });

  it('refuses hiring past max_total_workers, also at the same time', async () => {
    await start({ max_total_workers: 4 });
    const first = await propose('p1', 2);
    const second = await propose('p2', 2);

    const results = await Promise.allSettled([
      ceo.hiring.approveTeam(first),
      ceo.hiring.approveTeam(second),
    ]);

    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(office.getActiveWorkers().size).toBe(3);
  });

  it('queues projects past max_concurrent_teams', async () => {
    await start({});
    office = Object.assign(office, { maxConcurrentTeams: 1 });
    await ceo.hiring.approveTeam(await propose('p1', 1));
    await ceo.hiring.approveTeam(await propose('p2', 1));

    expect(office.admission('p1')).toBe('run');
    expect(office.admission('p2')).toBe('queued');
    expect(ceo.getStatus().scheduler.queuedProjects).toEqual(['p2']);

    await ceo.projects.pauseProject('p1');
    expect(office.admission('p1')).toBe('inactive');
    expect(office.admission('p2')).toBe('run');
  });

  it('lets a project waiting for plan approval give up its slot', async () => {
    await start({});
    office = Object.assign(office, { maxConcurrentTeams: 1 });
    await ceo.hiring.approveTeam(await propose('p1', 1));
    await ceo.hiring.approveTeam(await propose('p2', 1));
    expect(office.admission('p2')).toBe('queued');

    // p1 waits for the user: p2 has work and takes the slot
    office.getProject('p1')!.status = 'awaiting_plan_approval';
    expect(office.admission('p2')).toBe('run');
    expect(office.admission('p1')).toBe('queued');

    // Approved, p1 waits for the slot like any other project
    office.getProject('p1')!.status = 'executing';
    expect(office.admission('p1')).toBe('queued');
    office.getProject('p2')!.status = 'completed';
    expect(office.admission('p1')).toBe('run');
  });

  it('lets a project that waits at a checkpoint give up its slot', async () => {
    await start({});
    office = Object.assign(office, { maxConcurrentTeams: 1 });
    await ceo.hiring.approveTeam(await propose('p1', 1));
    await ceo.hiring.approveTeam(await propose('p2', 1));
    for (const id of ['p1', 'p2']) office.getProject(id)!.status = 'executing';
    const { checkpoints } = ceo.board;
    const added = await checkpoints.add('p1', { kind: 'result' });
    expect(office.admission('p2')).toBe('queued');

    // All its work is done, and the user is asked about the result
    await ceo.board.settle('p1', () => checkpoints.atTheEnd('p1'));
    expect(office.admission('p2')).toBe('run');
    expect(office.admission('p1')).toBe('queued');
    expect(office.queuedProjects()).toEqual([]);

    await checkpoints.askForChange('p1', added.id, 'Make it shorter');
    expect(office.queuedProjects()).toEqual(['p1']);
    office.getProject('p2')!.status = 'completed';
    expect(office.admission('p1')).toBe('run');
  });

  it('gives each worker its project from the start', async () => {
    await start({});
    await ceo.hiring.approveTeam(await propose('p1', 1));
    const [record] = await office.getDatabase().workers.listActive();
    expect(record?.config.current_project).toBe('p1');
  });

  it('forgets a retired worker', async () => {
    await start({});
    await ceo.hiring.approveTeam(await propose('p1', 1));
    const worker = Array.from(office.getActiveWorkers().values()).find(
      w => w.getPosition().id === 'coder'
    );
    await vi.waitFor(async () => {
      await worker!.waitForQueue();
      expect(await worker!.getStatus()).toBe('idle');
    });
    // Not while the user has to approve the plan
    const project = office.getProject('p1')!;
    project.status = 'awaiting_plan_approval' as ProjectStatus;
    await worker!.retire();
    expect(office.getActiveWorkers().size).toBe(2);

    project.status = 'executing';
    await worker!.retire();
    expect(office.getActiveWorkers().size).toBe(1);

    // The manager stays as long as the project
    const lead = Array.from(office.getActiveWorkers().values())[0]!;
    await vi.waitFor(async () => {
      await lead.waitForQueue();
      expect(await lead.getStatus()).toBe('idle');
    });
    await lead.retire();
    expect(office.getActiveWorkers().size).toBe(1);
  });
});
