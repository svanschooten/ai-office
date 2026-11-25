/**
 * Team planning: who owns the project plan and what each team member is told.
 *
 * Only a position that is allowed both `manage_project_doc` and `submit_plan`
 * can write and submit the plan. Every team gets exactly one such plan owner;
 * the other members send their input to the owner.
 */

import { renderTemplate } from '../../core/template-renderer';
import { AIOfficeError } from '../../core/errors';
import type { ToolId } from '../../core/tool-catalog';

/** Tools a position needs to own the project plan. */
const PLAN_OWNER_TOOLS: readonly ToolId[] = [
  'manage_project_doc',
  'submit_plan',
];

/** Position added to a team that has no member able to own the plan. */
export const DEFAULT_PLAN_OWNER_POSITION = 'project-manager';

interface PositionLike {
  id?: string;
  tools?: { allowed?: readonly string[] | undefined } | undefined;
}

export interface TeamCompositionMember {
  position_id: string;
  count: number;
  reason: string;
}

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
 * Return the composition with a plan owner in it, adding a project manager
 * when no proposed position can own the plan. Throws when the added position
 * can't own the plan either, so a broken template fails the team loudly.
 */
export function withPlanOwner(
  composition: readonly TeamCompositionMember[],
  loadPosition: (positionId: string) => PositionLike | undefined
): TeamCompositionMember[] {
  if (
    composition.some(member => canOwnPlan(loadPosition(member.position_id)))
  ) {
    return [...composition];
  }
  if (!canOwnPlan(loadPosition(DEFAULT_PLAN_OWNER_POSITION))) {
    throw new AIOfficeError(
      `No team member can own the project plan, and the "${DEFAULT_PLAN_OWNER_POSITION}" position does not allow ${PLAN_OWNER_TOOLS.join(' and ')}`
    );
  }
  return [
    ...composition,
    {
      position_id: DEFAULT_PLAN_OWNER_POSITION,
      count: 1,
      reason: 'Owns the project plan and submits it for approval',
    },
  ];
}

const TEAM_HEADER = `You are part of team {{teamId}} for project "{{projectTitle}}".
The project objective is: {{description}}

Your team members are:
{{#teamMembers}}
- {{name}} ({{position}}): Use '{{id}}' or '{{position}}' to contact
{{/teamMembers}}
`;

const OWNER_TEMPLATE = `${TEAM_HEADER}
You own the project plan. Collaborate with your team to create a detailed execution plan in project.md.
CRITICAL: You MUST use the manage_project_doc tool with action 'update_plan' to update the 'Plan' section in project.md with your proposed steps.
Do not just talk about the plan; actually write it to project.md.

You should:
1. Discuss the technical approach with your peers ONLY if strictly necessary. Use the notify_worker tool for status updates and ask_worker ONLY when you cannot go on without an answer (it ends your turn until the reply comes). Your teammates will send you their input.
2. Use manage_project_doc tool with action 'update_plan' to update the 'Plan' section in project.md.
3. If you have questions for the user:
   a. Check '## Worker Questions' in project.md using manage_project_doc(action='read') to see if the question was already asked.
   b. If not, add your question to '## Worker Questions' section.
   c. Use the ask_user tool to actually send the question to the user.
4. Once the plan is ready, use the submit_plan tool to ask for user approval. Keep the coordination phase short.

Start by analyzing the requirements and drafting the plan and writing it to project.md immediately. Proceed with a draft plan based on available information even if you have questions.`;

const CONTRIBUTOR_TEMPLATE = `${TEAM_HEADER}
{{ownerName}} ({{ownerPosition}}) owns the project plan: they write it to project.md and submit it for approval. You do not edit project.md yourself.

You should:
1. Draft your part of the plan: the steps, estimates and risks for your specialty.
2. Send it to {{ownerName}} with the notify_worker tool (use '{{ownerId}}'). Use ask_worker ONLY when you cannot go on without an answer (it ends your turn until the reply comes).
3. If you have questions for the user, use the ask_user tool. Ask each unique question only once.

Keep the coordination phase short and send your input to {{ownerName}} as soon as you have a draft.`;

export interface PlanningInstructionInput {
  teamId: string;
  projectTitle: string;
  description: string;
  /** Team members other than the recipient. */
  teamMembers: TeamMemberRef[];
  /** The plan owner, or undefined when the recipient is the owner. */
  owner: TeamMemberRef | undefined;
}

/** The planning brief for one team member, matching the tools they have. */
export function renderPlanningInstruction(
  input: PlanningInstructionInput
): string {
  const view = {
    teamId: input.teamId,
    projectTitle: input.projectTitle,
    description: input.description,
    teamMembers: input.teamMembers,
  };
  if (input.owner === undefined) {
    return renderTemplate(OWNER_TEMPLATE, view);
  }
  return renderTemplate(CONTRIBUTOR_TEMPLATE, {
    ...view,
    ownerId: input.owner.id,
    ownerName: input.owner.name,
    ownerPosition: input.owner.position,
  });
}
