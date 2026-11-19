import { describe, it, expect } from 'vitest';
import * as path from 'path';
import {
  DEFAULT_PLAN_OWNER_POSITION,
  canOwnPlan,
  renderPlanningInstruction,
  withPlanOwner,
} from '../../../src/orchestration/ceo/planning';
import { loadPositionConfig } from '../../../src/data/config/loader';
import { AIOfficeError } from '../../../src/shared/errors';

const shipped = (id: string) =>
  loadPositionConfig(path.join(process.cwd(), 'positions', `${id}.yaml`));

describe('team planning', () => {
  it('only the project manager can own the plan among shipped positions', () => {
    expect(canOwnPlan(shipped('project-manager'))).toBe(true);
    for (const id of ['coder', 'writer', 'researcher', 'tester']) {
      expect(canOwnPlan(shipped(id)), id).toBe(false);
    }
  });

  it('adds a project manager when nobody can own the plan', () => {
    const team = withPlanOwner(
      [{ position_id: 'coder', count: 2, reason: 'code' }],
      shipped
    );
    expect(team.map(m => m.position_id)).toEqual([
      'coder',
      DEFAULT_PLAN_OWNER_POSITION,
    ]);
  });

  it('keeps the team as is when it already has a plan owner', () => {
    const composition = [
      { position_id: 'project-manager', count: 1, reason: 'plan' },
      { position_id: 'writer', count: 1, reason: 'write' },
    ];
    expect(withPlanOwner(composition, shipped)).toEqual(composition);
  });

  it('fails loudly when the project manager template cannot own the plan', () => {
    expect(() =>
      withPlanOwner(
        [{ position_id: 'coder', count: 1, reason: 'code' }],
        () => ({ tools: { allowed: ['read_file'] } })
      )
    ).toThrow(AIOfficeError);
  });

  it('only tells the owner to use the plan tools', () => {
    const base = {
      teamId: 'team-1',
      projectTitle: 'Demo',
      description: 'Build it',
      teamMembers: [{ id: 'w-2', name: 'Bob', position: 'coder' }],
    };
    const ownerBrief = renderPlanningInstruction({ ...base, owner: undefined });
    expect(ownerBrief).toContain('You own the project plan');
    expect(ownerBrief).toContain('manage_project_doc');
    expect(ownerBrief).toContain('submit_plan');

    const contributorBrief = renderPlanningInstruction({
      ...base,
      owner: { id: 'w-1', name: 'Alice', position: 'project-manager' },
    });
    expect(contributorBrief).toContain('Alice (project-manager) owns');
    expect(contributorBrief).toContain("'w-1'");
    expect(contributorBrief).not.toContain('manage_project_doc');
    expect(contributorBrief).not.toContain('submit_plan');
  });
});
