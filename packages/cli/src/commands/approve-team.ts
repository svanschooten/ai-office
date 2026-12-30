/**
 * `approve team`: show the proposal, apply the asked changes after showing
 * them, and approve once confirmed.
 */
import { Command, InvalidArgumentError } from 'commander';
import { ApiClient } from '../api/client';
import type {
  ProposalOperation,
  TeamProposal,
  TeamSlot,
} from '@svanschooten/ai-office-core/team-proposal';
import { Runner } from '../action';
import { budgetOf, budgetOptions, positive } from '../budget';
import { CommandContext } from '../context';

export interface ApproveTeamOptions {
  pmTemplate?: string | undefined;
  set?: [string, string][] | undefined;
  pmCount?: number | undefined;
  budget?: number | undefined;
  budgetTokens?: number | undefined;
  budgetCost?: number | undefined;
  budgetWorkerTokens?: number | undefined;
}

export interface ApproveTeamIo {
  print: (line: string) => void;
  /** Whether to go ahead, e.g. with "approve this team". */
  confirm: (action: string) => Promise<boolean>;
}

type Client = Pick<
  ApiClient,
  | 'getProjectsByIdTeamProposal'
  | 'patchProjectsByIdTeamProposal'
  | 'postProjectsByIdTeamProposalApprove'
>;

function describeSlot(slot: TeamSlot): string {
  const variables = Object.entries(slot.variables)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  const network = {
    none: '',
    egress: '  [opens the internet]',
    own_network: '  [asks for the internet and your own network]',
  }[slot.network ?? 'none'];
  return `${slot.slot_id}  ${slot.template_id}  ${slot.backend}/${slot.model}${variables === '' ? '' : `  {${variables}}`}${network}`;
}

export function proposalLines(proposal: TeamProposal): string[] {
  const budget = Object.entries(proposal.budget ?? {})
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');
  return [
    `Team ${proposal.teamId} (${proposal.project_managers} project manager${proposal.project_managers === 1 ? '' : 's'})`,
    ...proposal.slots.map(s => `  ${describeSlot(s)}`),
    ...(budget === '' ? [] : [`  Budget: ${budget}`]),
    ...(proposal.smallJob === true
      ? [
          `The CEO thinks one worker can do this as a small job: quicker and cheaper, without a plan to approve, and nobody checks the work but you. To have it done that way: ai-office job from-project ${proposal.projectId}`,
        ]
      : []),
  ];
}

/** What differs between two versions of a proposal. */
function changeLines(before: TeamProposal, after: TeamProposal): string[] {
  const old = new Map(before.slots.map(s => [s.slot_id, describeSlot(s)]));
  const lines: string[] = [];
  for (const slot of after.slots) {
    const previous = old.get(slot.slot_id);
    const now = describeSlot(slot);
    old.delete(slot.slot_id);
    if (previous === undefined) lines.push(`+ ${now}`);
    else if (previous !== now) lines.push(`- ${previous}`, `+ ${now}`);
  }
  for (const removed of old.values()) lines.push(`- ${removed}`);
  const budget = JSON.stringify(after.budget);
  if (JSON.stringify(before.budget) !== budget) {
    lines.push(`+ budget ${budget}`);
  }
  return lines;
}

export async function approveTeam(
  client: Client,
  projectId: string,
  options: ApproveTeamOptions,
  io: ApproveTeamIo
): Promise<boolean> {
  // What is approved is what was shown: a proposal changed since then (the
  // CEO made a new one, say) is refused with 412
  let version: string | undefined;
  const pinned = () => ({
    ifMatch: version,
    onVersion: (etag: string | undefined) => {
      version = etag;
    },
  });
  const proposal = await client.getProjectsByIdTeamProposal(
    projectId,
    pinned()
  );
  proposalLines(proposal).forEach(io.print);

  const operations: ProposalOperation[] = [];
  const change = (asked: ProposalOperation[], dryRun: boolean) =>
    client.patchProjectsByIdTeamProposal(
      projectId,
      { operations: asked, dry_run: dryRun },
      // A dry run's answer is not the proposal's version
      dryRun ? { ifMatch: version } : pinned()
    );
  if (options.pmCount !== undefined) {
    operations.push({ op: 'set_pm_count', count: options.pmCount });
  }
  if (options.pmTemplate !== undefined) {
    // Every manager slot, including ones the count adds
    const counted =
      operations.length === 0 ? proposal : await change(operations, true);
    for (const slot of counted.slots) {
      if (slot.role !== 'project_manager') continue;
      operations.push({
        op: 'set_template',
        slot_id: slot.slot_id,
        template_id: options.pmTemplate,
      });
    }
  }
  for (const [slot, template] of options.set ?? []) {
    operations.push({
      op: 'set_template',
      slot_id: slot,
      template_id: template,
    });
  }
  const budget = {
    ...(options.budget === undefined ? {} : { cost: options.budget }),
    ...budgetOf(options as Record<string, unknown>, 'budget'),
  };
  if (Object.keys(budget).length > 0) {
    operations.push({ op: 'set_budget', budget });
  }

  if (operations.length > 0) {
    const changed = await change(operations, true);
    io.print('\nChanges:');
    changeLines(proposal, changed).forEach(line => io.print(`  ${line}`));
  }
  if (!(await io.confirm('approve this team'))) {
    io.print('Nothing was changed.');
    return false;
  }
  if (operations.length > 0) {
    await change(operations, false);
  }
  await client.postProjectsByIdTeamProposalApprove(
    projectId,
    {},
    { ifMatch: version }
  );
  io.print(`Team ${proposal.teamId} approved.`);
  return true;
}

function slotChoice(
  value: string,
  previous: [string, string][] = []
): [string, string][] {
  const [slot, template, ...rest] = value.split('=');
  if (
    slot === undefined ||
    slot === '' ||
    template === undefined ||
    template === '' ||
    rest.length > 0
  ) {
    throw new InvalidArgumentError('expected <slot>=<template>');
  }
  return [...previous, [slot, template]];
}

export function registerApproveTeam(approve: Command, run: Runner) {
  const team = approve
    .command('team')
    .description("Review, adjust and approve a project's team proposal")
    .argument('[project]', 'Project ID (default: the current folder)')
    .option('--pm-template <id>', 'Hire the project managers from a template')
    .option(
      '--set <slot=template>',
      'Fill a slot from another template (repeatable)',
      slotChoice
    )
    .option('--pm-count <n>', 'How many project managers', positive)
    .option('--budget <dollars>', 'Cost budget of the project', positive);
  budgetOptions(team, 'budget-');
  team.action(
    run.action(
      async (
        context: CommandContext,
        id: string | undefined,
        options: ApproveTeamOptions
      ) => {
        const projectId = (await context.requireProject(id)).replace(
          /^team-/,
          ''
        );
        const approved = await approveTeam(context.client, projectId, options, {
          print: line => context.print(line),
          confirm: action => context.confirm(action),
        });
        return { data: { projectId, approved } };
      }
    )
  );
}
