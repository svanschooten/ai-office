/**
 * The shape of a project team (ADR-016): its project manager slots, its
 * workstreams and what the managers are told.
 *
 * The first manager is the lead: it owns the plan, gets the kick-offs and is
 * the CEO's one contact. Each further manager owns a workstream.
 */

import type {
  MessageRenderer,
  MessageTemplateSet,
} from '@svanschooten/ai-office-core/message-templates';
import { builtinMessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import {
  JOB_TEMPLATE_ID,
  PM_TEMPLATE_ID,
  PositionRole,
  roleOf,
} from '@svanschooten/ai-office-core/roles';
import type { ToolId } from '@svanschooten/ai-office-core/tool-catalog';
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

/** Coordinates several teams: no work next to a team's own manager. */
const OPERATIONS_MANAGER_ID = 'manager';

/** Not in a team: one works for itself, the other above several. */
const NOT_IN_A_TEAM: readonly string[] = [
  OPERATIONS_MANAGER_ID,
  JOB_TEMPLATE_ID,
];

/**
 * Whether the CEO may pick a position for a team. The office adds the
 * project managers itself, and asked for one, a small model that doesn't see
 * it listed takes the operations manager. The user can still add that one, or
 * the assistant, who does small jobs alone.
 */
export function mayPropose(position: PositionLike | undefined): boolean {
  return (
    roleOf(position) === 'worker' && !NOT_IN_A_TEAM.includes(position?.id ?? '')
  );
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
  const workers = analysis.team_composition.filter(member =>
    mayPropose(loadPosition(member.position_id))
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

/** The planning brief for the lead project manager. */
export function renderPlanningKickoff(
  input: {
    teamId: string;
    projectTitle: string;
    description: string;
    /** Team members other than the lead. */
    members: readonly RosterMember[];
  },
  templates: MessageRenderer = builtinMessageTemplates(),
  own?: MessageTemplateSet
): string {
  return templates.render(
    'planning_kickoff',
    {
      ...input,
      members: input.members.map(m => ({
        ...m,
        manager: m.role === 'project_manager',
        workstream: m.workstream ?? '',
      })),
    },
    own
  );
}

/** The execution brief for the lead project manager. */
export function renderExecutionKickoff(
  projectId: string,
  members: readonly RosterMember[],
  templates: MessageRenderer = builtinMessageTemplates(),
  own?: MessageTemplateSet
): string {
  return templates.render(
    'execution_kickoff',
    {
      projectId,
      members: members.map(m => ({ ...m, workstream: m.workstream ?? '' })),
    },
    own
  );
}
