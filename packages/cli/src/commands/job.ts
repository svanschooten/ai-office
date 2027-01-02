import { withAttach, withAttached, type AttachOptions } from './attach';
import { Command } from 'commander';
import chalk from 'chalk';
import type { Outcome, Runner } from '../action';
import type { ApiClient } from '../api/client';
import { budgetOf, positive, spendLines } from '../budget';
import type { CommandContext } from '../context';
import { table } from '../format';
import { withOfficeFiles } from '../office-files';
import { onDaemon } from './folder';
import { outsideOf, withOutside, type OutsideOptions } from './outside';
import { listProjects } from './project';

interface Limits {
  tokens?: number;
  cost?: number;
}

interface StartOptions extends Limits, OutsideOptions, AttachOptions {
  name?: string;
  dir?: string;
  position?: string;
  backend?: string;
  model?: string;
  /** False to leave out what the office remembers. */
  memory: boolean;
}

const limited = (command: Command, what: string) =>
  command
    .option('--tokens <number>', `Tokens it may use${what}`, positive)
    .option('--cost <dollars>', `What it may cost${what}`, positive);

const ID = 'ID of the job: see ai-office job list';

async function start(
  context: CommandContext,
  given: string,
  {
    dir,
    name,
    position,
    backend,
    model,
    memory,
    connection,
    web,
    text,
    attach,
    ...limits
  }: StartOptions
): Promise<Outcome> {
  const rootDirectory =
    dir === undefined ? context.environment.cwd : onDaemon(context, dir);
  const body: Parameters<ApiClient['postJobs']>[0] = {
    description: await context.text(given),
    rootDirectory,
    name,
    position,
    backend,
    model,
    ...(memory ? {} : { withoutMemory: true }),
    budget: budgetOf({ ...limits }),
    ...outsideOf({ connection, web, text }),
  };
  const job = await withAttached(
    context,
    { attach },
    { for: 'job', position },
    files =>
      withOfficeFiles(context, rootDirectory, accepted =>
        context.client.postJobs({ ...body, ...accepted, files })
      )
  );
  if (job === undefined) {
    return { data: { cancelled: true }, text: 'No job was started.' };
  }
  // It is started: not being able to look is no reason to fail
  const usage = await context.client
    .getUsage({ project: job.id })
    .catch(() => undefined);
  const { tokens, cost } = usage?.budget?.limit ?? {};
  const may = [
    ...(cost === undefined ? [] : [`$${cost}`]),
    ...(tokens === undefined ? [] : [`${tokens} tokens`]),
  ].join(' and ');
  if (usage !== undefined) {
    context.info(
      may === ''
        ? 'There is no limit to what it may use. Set one with --cost or --tokens.'
        : `It may use ${may}.`
    );
  }
  return {
    data: job,
    text: [
      chalk.green(`Job started: ${job.id}`),
      `The result, or a question, comes in your inbox: ai-office inbox list. Follow it with: ai-office project show ${job.id}`,
    ],
  };
}

export function registerJobCommands(program: Command, run: Runner) {
  const job = program
    .command('job')
    .description('Small jobs: one worker does it, without a team or a plan');

  const starting = limited(
    withOutside(
      job
        .command('start')
        .description('Have one worker do something, by default in this folder')
        .argument('<what>', 'What to do, or - to read it from stdin')
        .option('-n, --name <name>', 'Name of the job')
        .option(
          '-d, --dir <folder>',
          "The folder to work in, on the daemon's machine (default: this one)"
        )
        .option('--position <id>', 'Who does it (default: assistant)')
        .option(
          '--backend <id>',
          "Backend, instead of the position's own; with --model"
        )
        .option(
          '--model <model>',
          "Model, instead of the position's own; with --backend"
        )
        .option('--no-memory', 'Leave out what the office remembers of you')
    ),
    ' (default: budgets.job of the settings)'
  );
  withAttach(starting).action(run.action(start));

  job
    .command('list')
    .description('List the small jobs')
    .action(
      run.action(async (context: CommandContext) => {
        const jobs = (await listProjects(context.client)).filter(
          p => p.kind === 'job'
        );
        return {
          data: jobs,
          text:
            jobs.length === 0
              ? 'No small jobs found.'
              : table(
                  jobs.map(p => ({
                    ID: p.id,
                    Name: p.name ?? 'Unnamed',
                    Status:
                      p.acceptedAt === undefined
                        ? p.status
                        : `${p.status} (accepted)`,
                    Updated: p.updatedAt,
                  }))
                ),
        };
      })
    );

  const continuing = limited(
    job
      .command('continue')
      .description(
        'Have a job that stopped go on, or tell its worker something'
      )
      .argument('<id>', ID)
      .argument('[note]', 'Your answer or a hint, or - to read it from stdin'),
    ' on top of what it did'
  );
  withAttach(continuing).action(
    run.action(
      async (
        context: CommandContext,
        id: string,
        given: string | undefined,
        { attach, ...limits }: Limits & AttachOptions
      ) => {
        const note =
          given === undefined ? undefined : await context.text(given);
        const data = await withAttached(
          context,
          { attach },
          { for: 'job', project: id },
          files =>
            context.client.postJobsByIdContinue(id, {
              note,
              more: budgetOf({ ...limits }),
              files,
            })
        );
        return { data, text: chalk.green('The job goes on.') };
      }
    )
  );

  job
    .command('to-project')
    .description('Make a job that is too large a project with a team')
    .argument('<id>', ID)
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const usage = await context.client.getUsage({ project: id });
        for (const line of spendLines(usage)) context.info(line);
        const data = await context.client.postJobsByIdToProject(id);
        return {
          data,
          text: [
            chalk.green('It is a project now, and its worker has left.'),
            `The CEO is analyzing it and proposing a team, which you approve. Follow it with: ai-office project status ${id}`,
          ],
        };
      })
    );

  job
    .command('from-project')
    .description(
      'Have one worker do a project whose team is proposed, without that team'
    )
    .argument('[project]', 'Project ID (default: the current folder)')
    .action(
      run.action(async (context: CommandContext, given?: string) => {
        const id = await context.requireProject(given);
        const project = await context.client.getProjectsById(id);
        context.info(
          `"${project.name ?? id}" is then done by one worker, without a team or a plan. Nobody checks the work but you.`
        );
        return context.ifConfirmed('do it as a small job', async () => ({
          data: await context.client.postProjectsByIdToJob(id),
          text: [
            chalk.green(`One worker is on it now: ${id}`),
            `The result, or a question, comes in your inbox: ai-office inbox list. Follow it with: ai-office project show ${id}`,
          ],
        }));
      })
    );
}
