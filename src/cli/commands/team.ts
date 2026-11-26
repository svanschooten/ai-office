import { Command } from 'commander';
import chalk from 'chalk';
import { ConflictError } from '../../core/errors';
import { Runner } from '../action';
import { budgetOf, budgetOptions } from '../budget';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { registerApproveTeam } from './approve-team';

/** A team is named after its project: `team-<project>`. */
const projectOfTeam = (id: string) => id.replace(/^team-/, '');

export function registerTeamCommands(program: Command, run: Runner) {
  const approve = program
    .command('approve')
    .description('Approve a team proposal, proposed staff or a project plan')
    .argument(
      '[id]',
      'Team, staff request or project ID (default: the current folder)'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string | undefined,
          options: Record<string, unknown>
        ) => {
          const budget = budgetOf(options, 'budget');
          const target = await context.requireProject(id);
          const { client } = context;

          if (target.startsWith('staff-')) {
            const data = await client.postStaffRequestsByIdApprove(target);
            return {
              data,
              text: chalk.green(`Staff request ${target} approved.`),
            };
          }
          if (target.startsWith('team-')) {
            const data = await client.postProjectsByIdTeamProposalApprove(
              projectOfTeam(target),
              { budget }
            );
            return { data, text: chalk.green(`Team ${target} approved.`) };
          }

          const project = await client.getProjectsById(target);
          if (project.status === 'proposed') {
            const data = await client.postProjectsByIdTeamProposalApprove(
              target,
              { budget }
            );
            const teamId = project.teamId ?? `team-${target}`;
            return {
              data,
              text: chalk.green(
                `Team ${teamId} for project ${target} approved.`
              ),
            };
          }
          if (project.status !== 'awaiting_plan_approval') {
            throw new ConflictError(
              `Project ${target} is "${project.status}" and doesn't await approval`
            );
          }
          if (budget !== undefined) {
            await client.putProjectsByIdBudget(target, budget);
          }
          const data = await client.postProjectsByIdApprovePlan(target);
          return {
            data,
            text: chalk.green(
              `Plan for project ${target} approved. Execution started.`
            ),
          };
        }
      )
    );

  budgetOptions(approve, 'budget-');
  registerApproveTeam(approve, run);

  program
    .command('reject')
    .description('Reject a proposed team or proposed staff')
    .argument('[id]', 'Team, staff request or project ID')
    .option(
      '--reason <text>',
      'Send the proposal back to the CEO with what to change'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string | undefined,
          options: { reason?: string }
        ) => {
          const target = await context.requireProject(id);
          if (target.startsWith('staff-')) {
            if (options.reason !== undefined) {
              throw new UsageError('A staff request takes no --reason');
            }
            const data =
              await context.client.postStaffRequestsByIdReject(target);
            return {
              data,
              text: chalk.green(`Staff request ${target} rejected.`),
            };
          }
          const projectId = projectOfTeam(target);
          const teamId = `team-${projectId}`;
          const data = await context.client.postProjectsByIdTeamProposalReject(
            projectId,
            { reason: options.reason }
          );
          return {
            data,
            text: chalk.green(
              options.reason === undefined
                ? `Team ${teamId} rejected.`
                : `Team ${teamId} rejected; the CEO proposes a new one.`
            ),
          };
        }
      )
    );
}
