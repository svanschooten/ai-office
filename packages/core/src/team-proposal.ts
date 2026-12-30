/**
 * A team proposal the user can review and adjust before approving it: one
 * slot per hire, and the changes that can be made to it.
 */
import { z } from 'zod';
import type { PositionRole } from './roles';
import type { ProjectBudget, ProjectId, TeamId } from './types';

export interface TeamSlot {
  /** `pm-1`, `coder-2`, … */
  slot_id: string;
  role: PositionRole;
  template_id: string;
  /** The template's version when the slot was set. */
  template_version: string;
  /** Values for the template's variables. */
  variables: Record<string, string>;
  backend: string;
  model: string;
  reason: string;
  /** Set where a proposal is shown: its position opens the sandbox's network. */
  network?: 'egress' | 'own_network' | undefined;
}

/** What is stored of a proposal, with its team. */
export interface ProposalState {
  slots: TeamSlot[];
  budget?: ProjectBudget | undefined;
}

export interface TeamProposal extends ProposalState {
  projectId: ProjectId;
  teamId: TeamId;
  status: string;
  project_managers: number;
  /** The CEO thinks one worker can do it, as a small job; the user chooses. */
  smallJob?: true | undefined;
}

const slotId = z.string().min(1);
const variables = z.record(z.string(), z.string().max(2000));
/** An existing template by id, or a custom one to save in the project. */
const templateChoice = {
  template_id: z.string().min(1).optional(),
  template: z.string().min(1).max(100_000).optional(),
};

const budget = z
  .object({
    tokens: z.number().int().positive().optional(),
    cost: z.number().positive().optional(),
    workerTokens: z.number().int().positive().optional(),
  })
  .strict()
  .refine(b => Object.keys(b).length > 0, 'names no limit');

const ProposalOperationSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('set_template'),
      slot_id: slotId,
      ...templateChoice,
    })
    .strict(),
  z
    .object({ op: z.literal('set_variables'), slot_id: slotId, variables })
    .strict(),
  z
    .object({
      op: z.literal('set_model'),
      slot_id: slotId,
      backend: z.string().min(1).optional(),
      model: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('add_slot'),
      ...templateChoice,
      variables: variables.optional(),
      reason: z.string().max(500).optional(),
    })
    .strict(),
  z.object({ op: z.literal('remove_slot'), slot_id: slotId }).strict(),
  z
    .object({
      op: z.literal('set_pm_count'),
      count: z.number().int().min(1).max(5),
    })
    .strict(),
  z.object({ op: z.literal('set_budget'), budget }).strict(),
]);

export type ProposalOperation = z.infer<typeof ProposalOperationSchema>;

export const ProposalPatchSchema = z
  .object({
    operations: z.array(ProposalOperationSchema).min(1).max(50),
    /** Show the result without saving it. */
    dry_run: z.boolean().optional(),
  })
  .strict();

/** Reviewing, changing and deciding on a project's team proposal. */
export interface ProposalService {
  getTeamProposal(projectId: ProjectId): Promise<TeamProposal>;
  /** Apply every operation, or none. */
  changeTeamProposal(
    projectId: ProjectId,
    operations: readonly ProposalOperation[],
    options?: { dryRun?: boolean | undefined }
  ): Promise<TeamProposal>;
  approveTeamProposal(
    projectId: ProjectId,
    options?: { budget?: ProjectBudget | undefined }
  ): Promise<void>;
  /** Send the proposal back to the CEO, who makes a new one. */
  rejectTeamProposal(projectId: ProjectId, reason: string): Promise<void>;
}
