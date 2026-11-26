import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../api/client';
import { getProjectIdFromCwd } from '../utils';
import { budgetOf, budgetOptions } from '../budget';

export function registerTeamCommands(program: Command, client: DaemonClient) {
  const approve = program
    .command('approve')
    .description('Approve a team proposal, proposed staff or a project plan')
    .argument(
      '[id]',
      'Team, staff request or project ID (optional if in project directory)'
    )
    .action(async (id, options) => {
      try {
        const budget = budgetOf(options, 'budget');
        const effectiveId = id || (await getProjectIdFromCwd());
        if (!effectiveId) {
          console.error(
            chalk.red('Error: ID required or must be in a project directory')
          );
          process.exit(1);
        }

        if (effectiveId.startsWith('staff-')) {
          await client.answerStaffRequest(effectiveId, 'approve');
          console.log(chalk.green(`Staff request ${effectiveId} approved.`));
          return;
        }

        // 1. If it starts with team-, it's definitely a team
        if (effectiveId.startsWith('team-')) {
          await client.approveTeam(effectiveId, budget);
          console.log(chalk.green(`Team ${effectiveId} approved.`));
          return;
        }

        // 2. Check if it's a project ID
        try {
          const project = await client.getProject(effectiveId);
          if (project.status === 'proposed') {
            const teamId = project.teamId || `team-${effectiveId}`;
            await client.approveTeam(teamId, budget);
            console.log(
              chalk.green(`Team ${teamId} for project ${effectiveId} approved.`)
            );
          } else if (project.status === 'awaiting_plan_approval') {
            if (budget !== undefined) {
              await client.setProjectBudget(effectiveId, budget);
            }
            await client.approveProjectPlan(effectiveId);
            console.log(
              chalk.green(
                `Plan for project ${effectiveId} approved. Execution started.`
              )
            );
          } else {
            console.log(
              chalk.yellow(
                `Project ${effectiveId} is in status "${project.status}" and doesn't require approval.`
              )
            );
          }
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (error) {
          // If not a project, maybe it's a team ID without prefix?
          const teamId = effectiveId.startsWith('team-')
            ? effectiveId
            : `team-${effectiveId}`;
          await client.approveTeam(teamId, budget);
          console.log(chalk.green(`Team ${teamId} approved.`));
        }
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  budgetOptions(approve, 'budget-');

  program
    .command('reject')
    .description('Reject a proposed team or proposed staff')
    .argument('[id]', 'Team, staff request or project ID')
    .action(async id => {
      try {
        const effectiveId = id || (await getProjectIdFromCwd());
        if (!effectiveId) {
          console.error(
            chalk.red('Error: ID required or must be in a project directory')
          );
          process.exit(1);
        }

        if (effectiveId.startsWith('staff-')) {
          await client.answerStaffRequest(effectiveId, 'reject');
          console.log(chalk.green(`Staff request ${effectiveId} rejected.`));
          return;
        }

        let teamId = effectiveId;
        if (!effectiveId.startsWith('team-')) {
          try {
            const project = await client.getProject(effectiveId);
            teamId = project.teamId || `team-${effectiveId}`;
          } catch {
            teamId = `team-${effectiveId}`;
          }
        }

        await client.rejectTeam(teamId);
        console.log(chalk.green(`Team ${teamId} rejected.`));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });
}
