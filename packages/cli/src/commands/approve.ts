/**
 * `approve` and `reject`: each names what it answers, shows it and asks before
 * doing it.
 */
import { proposedLines } from './checkpoint';
import { Command } from 'commander';
import chalk from 'chalk';
import { StaffRequest } from '../api/client';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { Runner } from '../action';
import { budgetOf, budgetOptions } from '../budget';
import { CommandContext } from '../context';
import { proposalLines, registerApproveTeam } from './approve-team';

const PROJECT_ARGUMENT = 'Project ID (default: --project or this folder)';

/** A team is named after its project: `team-<project>`. */
const projectOfTeam = (id: string) => id.replace(/^team-/, '');

function staffLines(request: StaffRequest): string[] {
  return [
    `Staff request ${request.id} for project ${request.projectId}`,
    `  ${request.count} x ${request.positionId}${request.replaces === undefined ? '' : `, replacing ${request.replaces}`}`,
    `  ${request.reason}`,
  ];
}

/**
 * The `ETag` of what an answer showed, for `ifMatch`: the answer then applies
 * to that version only, and a change since is refused with 412.
 */
function versionOf() {
  const seen: { etag?: string | undefined } = {};
  return {
    seen,
    onVersion: (etag: string | undefined) => {
      seen.etag = etag;
    },
  };
}

/**
 * The project and its plan, shown; refused unless it awaits an answer.
 * Returns the versions of both, which the answer applies to.
 */
async function showPlan(context: CommandContext, projectId: string) {
  const { client } = context;
  const version = versionOf();
  const project = await client.getProjectsById(projectId, {
    onVersion: version.onVersion,
  });
  if (project.status !== 'awaiting_plan_approval') {
    throw new ConflictError(
      `Project ${projectId} is "${project.status}": no plan awaits an answer`
    );
  }
  const shown = await client.getProjectsByIdPlan(projectId);
  context.print(
    chalk.bold(`Plan of project ${project.name ?? 'Unnamed'} (${projectId})`)
  );
  context.print(shown.empty ? '(the plan in project.md is empty)' : shown.plan);
  context.print();
  for (const line of await proposedLines(context, projectId)) {
    context.print(line);
  }
  return { etag: version.seen.etag, plan: shown.version, empty: shown.empty };
}

async function showStaff(context: CommandContext, id: string) {
  const request = await context.client.getStaffRequestsById(id);
  if (request.status !== 'proposed') {
    throw new ConflictError(`Staff request ${id} was ${request.status}`);
  }
  staffLines(request).forEach(line => context.print(line));
}

function registerApprove(program: Command, run: Runner) {
  const approve = program
    .command('approve')
    .description('Approve a team, a plan or proposed staff');

  registerApproveTeam(approve, run);

  budgetOptions(
    approve
      .command('plan')
      .description('Approve the execution plan and start the work')
      .argument('[project]', PROJECT_ARGUMENT),
    'budget-'
  ).action(
    run.action(
      async (
        context: CommandContext,
        id: string | undefined,
        options: Record<string, unknown>
      ) => {
        const projectId = await context.requireProject(id);
        const budget = budgetOf(options, 'budget');
        const shown = await showPlan(context, projectId);
        if (shown.empty) {
          throw new ConflictError(
            `The plan is empty, so there is nothing to approve. Have it written: ai-office reject plan ${projectId} --reason "The plan is empty"`
          );
        }
        return context.ifConfirmed('approve this plan', async () => {
          // One request: the budget is set only if the plan is approved
          const data = await context.client.postProjectsByIdApprovePlan(
            projectId,
            { budget, plan: shown.plan },
            { ifMatch: shown.etag }
          );
          return {
            data,
            text: chalk.green(
              `Plan for project ${projectId} approved. Execution started.`
            ),
          };
        });
      }
    )
  );

  approve
    .command('staff')
    .description('Hire the staff proposed for a running team')
    .argument('<request>', 'Staff request ID, from the inbox')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        await showStaff(context, id);
        return context.ifConfirmed('hire them', async () => ({
          data: await context.client.postStaffRequestsByIdApprove(id),
          text: chalk.green(`Staff request ${id} approved.`),
        }));
      })
    );
}

function registerReject(program: Command, run: Runner) {
  const reject = program
    .command('reject')
    .description('Reject a team, a plan or proposed staff');

  reject
    .command('team')
    .description('Turn down a team proposal, or send it back with a reason')
    .argument('[project]', PROJECT_ARGUMENT)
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
          const projectId = projectOfTeam(await context.requireProject(id));
          const version = versionOf();
          const proposal = await context.client.getProjectsByIdTeamProposal(
            projectId,
            { onVersion: version.onVersion }
          );
          proposalLines(proposal).forEach(line => context.print(line));
          return context.ifConfirmed('reject this team', async () => ({
            data: await context.client.postProjectsByIdTeamProposalReject(
              projectId,
              { reason: options.reason },
              { ifMatch: version.seen.etag }
            ),
            text: chalk.green(
              options.reason === undefined
                ? `Team ${proposal.teamId} rejected.`
                : `Team ${proposal.teamId} rejected; the CEO proposes a new one.`
            ),
          }));
        }
      )
    );

  reject
    .command('plan')
    .description('Send the plan back to the lead project manager')
    .argument('[project]', PROJECT_ARGUMENT)
    .requiredOption('--reason <text>', 'What to change')
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string | undefined,
          options: { reason: string }
        ) => {
          const projectId = await context.requireProject(id);
          const shown = await showPlan(context, projectId);
          return context.ifConfirmed('reject this plan', async () => ({
            data: await context.client.postProjectsByIdRejectPlan(
              projectId,
              { reason: options.reason, plan: shown.plan },
              { ifMatch: shown.etag }
            ),
            text: chalk.green(
              `Plan of project ${projectId} rejected; it is being revised.`
            ),
          }));
        }
      )
    );

  reject
    .command('staff')
    .description('Turn down the staff proposed for a running team')
    .argument('<request>', 'Staff request ID, from the inbox')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        await showStaff(context, id);
        return context.ifConfirmed('reject this request', async () => ({
          data: await context.client.postStaffRequestsByIdReject(id),
          text: chalk.green(`Staff request ${id} rejected.`),
        }));
      })
    );
}

export function registerApprovalCommands(program: Command, run: Runner) {
  registerApprove(program, run);
  registerReject(program, run);
}
