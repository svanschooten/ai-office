import { describe, it, expect } from 'vitest';
import * as path from 'path';
import {
  canOwnPlan,
  renderPlanningKickoff,
  withProjectManagers,
  workstreamNames,
} from '../../../src/agents/ceo/team';
import {
  ProjectAnalysisSchema,
  type ProjectAnalysis,
} from '../../../src/agents/ceo/types';
import { loadPositionConfig } from '@svanschooten/ai-office-core/config/loader';
import { UnprocessableError } from '@svanschooten/ai-office-core/errors';
import { validateSlots } from '../../../src/agents/ceo/proposals';
import { PositionRole, roleOf } from '@svanschooten/ai-office-core/roles';
import { validatePositionTools } from '@svanschooten/ai-office-core/position-tools';

const shipped = (id: string) =>
  loadPositionConfig(
    path.join(process.cwd(), 'packages/core/positions', `${id}.yaml`)
  );

/** Validate slots against templates, the shipped ones by default. */
const validate = (
  slots: [string, PositionRole][],
  load: (id: string) => any = id => (id === 'nobody' ? undefined : shipped(id))
) =>
  validateSlots(
    slots.map(([template_id, role], i) => ({
      slot_id: `s${i}`,
      template_id,
      role,
      template_version: 'v',
      variables: {},
      backend: 'b',
      model: 'm',
      reason: 'r',
    })),
    id => {
      const config = load(id);
      return config === undefined
        ? undefined
        : { config, version: 'v', level: 'builtin', file: '', warnings: [] };
    }
  );

const analysis = (
  team: [string, number][],
  extra: Partial<ProjectAnalysis> = {}
) =>
  ({
    team_composition: team.map(([position_id, count]) => ({
      position_id,
      count,
      reason: 'work',
    })),
    ...extra,
  }) as ProjectAnalysis;

describe('project teams', () => {
  it('only the project manager has the manager role among shipped positions', () => {
    expect(shipped('project-manager').role).toBe('project_manager');
    expect(canOwnPlan(shipped('project-manager'))).toBe(true);
    for (const id of ['coder', 'writer', 'manager', 'tester']) {
      expect(roleOf(shipped(id)), id).toBe('worker');
    }
  });

  it('takes an analysis that asks for no project manager, rather than calling again', () => {
    const count = ProjectAnalysisSchema.shape.project_managers;
    expect(count.safeParse(0).success).toBe(true);
    expect(count.safeParse(6).success).toBe(false);
  });

  it('recognises an old copy of the manager template without a role', () => {
    expect(roleOf({ id: 'project-manager' })).toBe('project_manager');
    expect(roleOf({ id: 'project-manager', role: 'worker' })).toBe('worker');
  });

  it.each([
    ['no manager asked', analysis([['coder', 2]]), 1],
    ['none asked', analysis([['coder', 2]], { project_managers: 0 }), 1],
    ['two asked', analysis([['coder', 2]], { project_managers: 2 }), 2],
    [
      'the model listed managers itself',
      analysis([
        ['project-manager', 3],
        ['coder', 2],
      ]),
      1,
    ],
    ['only managers listed', analysis([['project-manager', 1]]), 1],
    [
      'the operations manager taken for one',
      analysis([
        ['manager', 1],
        ['coder', 2],
      ]),
      1,
    ],
  ])('puts the manager slots first: %s', (_name, input, managers) => {
    const team = withProjectManagers(input, shipped);

    expect(team[0]).toMatchObject({
      position_id: 'project-manager',
      role: 'project_manager',
      count: managers,
    });
    expect(team.filter(m => m.role === 'project_manager')).toHaveLength(1);
    expect(team.map(m => m.position_id)).not.toContain('manager');
    expect(() =>
      validate(team.map(m => [m.position_id, m.role!]))
    ).not.toThrow();
  });

  it.each<[string, [string, PositionRole][]]>([
    ['no manager', [['coder', 'worker']]],
    ['a worker in a manager slot', [['coder', 'project_manager']]],
    [
      'a manager in a worker slot',
      [
        ['project-manager', 'project_manager'],
        ['project-manager', 'worker'],
      ],
    ],
    ['a template that does not exist', [['nobody', 'worker']]],
  ])('rejects a team with %s', (_name, slots) => {
    expect(() => validate(slots)).toThrow(UnprocessableError);
  });

  it('rejects a manager template that cannot own the plan', () => {
    expect(() =>
      validate([['pm', 'project_manager']], () => ({
        id: 'pm',
        role: 'project_manager',
        tools: { allowed: ['read_file'] },
      }))
    ).toThrow(/submit_plan/);
  });

  it('names a workstream for every manager after the lead', () => {
    expect(workstreamNames({ workstreams: ['web', 'web'] }, 4)).toEqual([
      'web',
      'workstream-2',
      'workstream-3',
    ]);
    expect(workstreamNames({}, 1)).toEqual([]);
  });

  it('tells the lead who is in the team', () => {
    const brief = renderPlanningKickoff({
      teamId: 'team-1',
      projectTitle: 'Demo',
      description: 'Build it',
      members: [
        {
          id: 'w-2',
          name: 'Bob',
          position: 'coder',
          role: 'worker',
          workstream: 'web',
        },
      ],
    });
    expect(brief).toContain('lead project manager');
    expect(brief).toContain('Bob (coder, workstream "web"): use \'w-2\'');
    expect(brief).toContain('submit_plan');
  });

  it('grants the manager tools by role only', () => {
    expect(validatePositionTools({}, 'project_manager')).toEqual(
      expect.arrayContaining([
        'report_status',
        'escalate',
        'request_staff',
        'project_complete',
      ])
    );
    expect(validatePositionTools({})).not.toContain('escalate');
    expect(() => validatePositionTools({ allowed: ['escalate'] })).toThrow(
      /project_manager/
    );
  });
});
