/**
 * `approve team`: show the proposal, apply the asked changes after showing
 * them, and approve once confirmed.
 */
import { Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import * as readline from 'readline/promises';
import { DaemonClient } from '../../api/client';
import type {
  ProposalOperation,
  TeamProposal,
  TeamSlot,
} from '../../core/team-proposal';
import { getProjectIdFromCwd } from '../utils';
import { budgetOf, budgetOptions, positive } from '../budget';

export interface ApproveTeamOptions {
  pmTemplate?: string | undefined;
  set?: [string, string][] | undefined;
  pmCount?: number | undefined;
  budget?: number | undefined;
  budgetTokens?: number | undefined;
  budgetCost?: number | undefined;
  budgetWorkerTokens?: number | undefined;
  yes?: boolean | undefined;
}

export interface ApproveTeamIo {
  print: (line: string) => void;
  /** Ask a yes or no question. */
  confirm: (question: string) => Promise<boolean>;
}

type Client = Pick<
  DaemonClient,
  'getTeamProposal' | 'changeTeamProposal' | 'approveTeamProposal'
>;

function describeSlot(slot: TeamSlot): string {
  const variables = Object.entries(slot.variables)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  return `${slot.slot_id}  ${slot.template_id}  ${slot.backend}/${slot.model}${variables === '' ? '' : `  {${variables}}`}`;
}

export function proposalLines(proposal: TeamProposal): string[] {
  const budget = Object.entries(proposal.budget ?? {})
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');
  return [
    `Team ${proposal.teamId} (${proposal.project_managers} project manager${proposal.project_managers === 1 ? '' : 's'})`,
    ...proposal.slots.map(s => `  ${describeSlot(s)}`),
    ...(budget === '' ? [] : [`  Budget: ${budget}`]),
  ];
}

/** What differs between two versions of a proposal. */
export function changeLines(
  before: TeamProposal,
  after: TeamProposal
): string[] {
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
  const proposal = await client.getTeamProposal(projectId);
  proposalLines(proposal).forEach(io.print);

  const operations: ProposalOperation[] = [];
  if (options.pmCount !== undefined) {
    operations.push({ op: 'set_pm_count', count: options.pmCount });
  }
  if (options.pmTemplate !== undefined) {
    // Every manager slot, including ones the count adds
    const counted =
      operations.length === 0
        ? proposal
        : await client.changeTeamProposal(projectId, operations, true);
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
    const changed = await client.changeTeamProposal(
      projectId,
      operations,
      true
    );
    io.print('\nChanges:');
    changeLines(proposal, changed).forEach(line => io.print(`  ${line}`));
  }
  if (options.yes !== true && !(await io.confirm('Approve this team?'))) {
    io.print('Nothing was changed.');
    return false;
  }
  if (operations.length > 0) {
    await client.changeTeamProposal(projectId, operations, false);
  }
  await client.approveTeamProposal(projectId);
  io.print(`Team ${proposal.teamId} approved.`);
  return true;
}

/** A yes/no prompt; without a terminal to ask on, the answer is an error. */
async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    throw new Error('Not a terminal: pass --yes to approve without asking');
  }
  const prompt = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return /^y(es)?$/i.test(
      (await prompt.question(`${question} [y/N] `)).trim()
    );
  } finally {
    prompt.close();
  }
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

export function registerApproveTeam(approve: Command, client: DaemonClient) {
  const team = approve
    .command('team')
    .description("Review, adjust and approve a project's team proposal")
    .argument('[project]', 'Project ID (optional if in project directory)')
    .option('--pm-template <id>', 'Hire the project managers from a template')
    .option(
      '--set <slot=template>',
      'Fill a slot from another template (repeatable)',
      slotChoice
    )
    .option('--pm-count <n>', 'How many project managers', positive)
    .option('--budget <dollars>', 'Cost budget of the project', positive)
    .option('-y, --yes', 'Approve without asking');
  budgetOptions(team, 'budget-');
  team.action(
    async (id: string | undefined, _options: unknown, command: Command) => {
      try {
        const options = command.optsWithGlobals<ApproveTeamOptions>();
        const projectId = (id ?? (await getProjectIdFromCwd()))?.replace(
          /^team-/,
          ''
        );
        if (projectId === undefined || projectId === '') {
          throw new Error(
            'Project ID required or must be in a project directory'
          );
        }
        await approveTeam(client, projectId, options, {
          print: line => console.log(line),
          confirm,
        });
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    }
  );
}
