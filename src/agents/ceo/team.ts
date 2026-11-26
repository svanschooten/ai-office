/**
 * The shape of a project team (ADR-016): its project manager slots, its
 * workstreams and what the managers are told.
 *
 * The first manager is the lead: it owns the plan, gets the kick-offs and is
 * the CEO's one contact. Each further manager owns a workstream.
 */

import { renderTemplate } from '../../core/template-renderer';
import { ValidationError } from '../../core/errors';
import { PM_TEMPLATE_ID, PositionRole, roleOf } from '../../core/roles';
import type { ToolId } from '../../core/tool-catalog';
import type { ProjectAnalysis, TeamCompositionMember } from './types';

/** Tools a position needs to own the project plan. */
const PLAN_OWNER_TOOLS: readonly ToolId[] = [
  'manage_project_doc',
  'submit_plan',
];

interface PositionLike {
  id?: string | undefined;
  role?: PositionRole | undefined;
  tools?: { allowed?: readonly string[] | undefined } | undefined;
}

type LoadPosition = (positionId: string) => PositionLike | undefined;

export interface TeamMemberRef {
  id: string;
  name: string;
  position: string;
}

/** True when the position may write and submit the project plan. */
export function canOwnPlan(position: PositionLike | undefined): boolean {
  const allowed = position?.tools?.allowed ?? [];
  return PLAN_OWNER_TOOLS.every(tool => allowed.includes(tool));
}

/**
 * The analysis' team with its project manager slots first: as many as it
 * asks for (at least one), filled with the `project-manager` template.
 * Managers the model listed as team members are folded into those slots.
 */
export function withProjectManagers(
  analysis: ProjectAnalysis,
  loadPosition: LoadPosition
): TeamCompositionMember[] {
  const workers = analysis.team_composition.filter(
    member => roleOf(loadPosition(member.position_id)) === 'worker'
  );
  return [
    {
      position_id: PM_TEMPLATE_ID,
      role: 'project_manager',
      count: Math.max(1, analysis.project_managers ?? 1),
      reason: 'Owns the project plan, coordinates the team and reports',
    },
    ...workers.map(member => ({ ...member, role: 'worker' as const })),
  ];
}

/**
 * Check a team before it is hired: it has a project manager, every manager
 * slot holds a manager template that can own the plan, and no other slot
 * holds a manager.
 */
export function validateTeam(
  team: readonly TeamCompositionMember[],
  loadPosition: LoadPosition
): void {
  let managers = 0;
  for (const member of team) {
    const position = loadPosition(member.position_id);
    const slot = member.role ?? 'worker';
    if (roleOf(position) !== slot) {
      throw new ValidationError(
        'team',
        slot === 'project_manager'
          ? `"${member.position_id}" is not a project_manager template and can't fill a manager slot`
          : `"${member.position_id}" is a project_manager template and can only fill a manager slot`
      );
    }
    if (slot !== 'project_manager') continue;
    if (!canOwnPlan(position)) {
      throw new ValidationError(
        'team',
        `the project manager template "${member.position_id}" must allow ${PLAN_OWNER_TOOLS.join(' and ')}`
      );
    }
    const count = member.count ?? 1;
    if (!Number.isInteger(count) || count < 1) {
      throw new ValidationError(
        'team',
        `"${member.position_id}" needs a count of at least 1`
      );
    }
    managers += count;
  }
  if (managers === 0) {
    throw new ValidationError('team', 'every team needs a project manager');
  }
}

/** The workstream names for `managers` managers: one per non-lead manager. */
export function workstreamNames(
  analysis: Pick<ProjectAnalysis, 'workstreams'>,
  managers: number
): string[] {
  const names: string[] = [];
  for (let i = 0; i < managers - 1; i++) {
    const wanted = analysis.workstreams?.[i]?.trim();
    names.push(
      wanted === undefined || wanted === '' || names.includes(wanted)
        ? `workstream-${i + 1}`
        : wanted
    );
  }
  return names;
}

/** A hired member as the lead is told about them. */
export interface RosterMember extends TeamMemberRef {
  role: PositionRole;
  workstream?: string | undefined;
}

const KICKOFF = `You are the lead project manager of team {{teamId}} for project "{{projectTitle}}".
The project objective is: {{description}}

Your team:
{{#members}}
- {{name}} ({{position}}{{#manager}}, project manager{{/manager}}{{#workstream}}, workstream "{{workstream}}"{{/workstream}}): use '{{id}}'
{{/members}}

Plan the project now:
1. Write the plan into the 'Plan' section of project.md with the manage_project_doc tool, action 'update_plan'. Don't just talk about the plan.
2. Ask a team member with ask_worker only when you cannot plan their part without them (it ends your turn until the reply comes).
3. Questions only the user can answer: check '## Worker Questions' in project.md first, record new ones there and send them with ask_user.
4. Once the plan is ready, use submit_plan to ask the user for approval.

Draft the plan from what you know even if some questions are still open.`;

/** The planning brief for the lead project manager. */
export function renderPlanningKickoff(input: {
  teamId: string;
  projectTitle: string;
  description: string;
  /** Team members other than the lead. */
  members: readonly RosterMember[];
}): string {
  return renderTemplate(KICKOFF, {
    ...input,
    members: input.members.map(m => ({
      ...m,
      manager: m.role === 'project_manager',
      workstream: m.workstream ?? '',
    })),
  });
}

/** The execution brief for the lead project manager. */
export function renderExecutionKickoff(
  projectId: string,
  members: readonly RosterMember[]
): string {
  return renderTemplate(
    `The plan for project {{projectId}} has been approved. The project is now in the EXECUTION phase.

Your team:
{{#members}}
- {{name}} ({{position}}{{#workstream}}, workstream "{{workstream}}"{{/workstream}}): use '{{id}}'
{{/members}}

Lead the execution now:
1. Put the work on the board with task_create: small tasks, each with an owner, its dependencies and a definition of done. Ready tasks are sent to their owners for you.
2. You are told when a task is submitted or blocked. Review submitted work and mark it done with task_update, or send it back with a note.
3. Report milestones and blockers with report_status.
4. When every task is done or cancelled and the deliverables match the project description, call project_complete with a summary. The project only ends when you do.`,
    {
      projectId,
      members: members.map(m => ({ ...m, workstream: m.workstream ?? '' })),
    }
  );
}
