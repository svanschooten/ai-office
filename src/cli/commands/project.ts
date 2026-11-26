import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../api/client';
import { getProjectRoot, getProjectIdFromCwd } from '../utils';
import { budgetOf, budgetOptions, spendLines } from '../budget';

export function registerProjectCommands(
  program: Command,
  client: DaemonClient
) {
  const project = program.command('project').description('Manage projects');

  project
    .command('init')
    .alias('create')
    .description('Initialize a new project in the current directory')
    .argument('<description>', 'Project description')
    .option('-n, --name <name>', 'Project name')
    .action(async (description, options) => {
      try {
        const projectRoot = getProjectRoot();
        const result = await client.submitProject({
          description,
          name: options.name,
          rootDirectory: projectRoot,
        });
        console.log(chalk.green(`Project initialized: ${result.projectId}`));
        if (result.projectUrl) {
          console.log(
            chalk.blue(`Project document created at: ${result.projectUrl}`)
          );
        }
        console.log(
          chalk.yellow('CEO is analyzing your project and proposing a team...')
        );
        console.log(chalk.yellow('Use "ai-office status" to check progress.'));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('status')
    .description('Show status of the current project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        const projectData = await client.getProject(projectId);
        console.log(chalk.bold(`Project: ${projectData.name || 'Unnamed'}`));
        console.log(`ID: ${projectData.id}`);
        console.log(`Status: ${chalk.cyan(projectData.status)}`);
        console.log(`Updated: ${projectData.updatedAt}`);
        console.log(`\nDescription: ${projectData.description}`);

        if (projectData.status === 'proposed') {
          console.log(
            chalk.yellow(`\nA team has been proposed: ${projectData.teamId}`)
          );
          console.log(
            `Use "ai-office approve ${projectData.teamId.replace('team-', '')}" to approve.`
          );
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

  project
    .command('list')
    .description('List all projects')
    .action(async () => {
      try {
        const projects = await client.listProjects();
        if (projects.length === 0) {
          console.log('No projects found.');
          return;
        }

        console.table(
          projects.map(p => ({
            ID: p.id,
            Name: p.name || 'Unnamed',
            Status: p.status,
            Updated: p.updatedAt,
          }))
        );
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('show')
    .description('Show full details of a project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        const projectData = await client.getProject(projectId);
        console.log(chalk.bold(`\nProject: ${projectData.name || 'Unnamed'}`));
        console.log(`ID: ${projectData.id}`);
        console.log(`Status: ${chalk.cyan(projectData.status)}`);
        console.log(`Directory: ${projectData.rootDirectory}`);
        console.log(`Created: ${projectData.createdAt}`);
        console.log(`Updated: ${projectData.updatedAt}`);

        console.log(chalk.blue('\nDescription:'));
        console.log(projectData.description);

        if (projectData.details) {
          console.log(chalk.blue('\nCEO Analysis Details:'));
          console.log(projectData.details);
        }

        if (projectData.questions && projectData.questions.length > 0) {
          console.log(chalk.blue('\nCEO Questions:'));
          projectData.questions.forEach((q: string, i: number) =>
            console.log(`${i + 1}. ${q}`)
          );
        }

        if (projectData.teamId) {
          console.log(chalk.blue('\nTeam:'));
          console.log(`ID: ${projectData.teamId}`);
        }

        console.log(chalk.blue('\nUsage:'));
        const usage = await client.getUsage({ project: projectId });
        for (const line of spendLines(usage)) console.log(line);
        console.log('');
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('archive')
    .description(
      'Archive a project that has ended: workers are terminated, history kept'
    )
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id ?? (await getProjectIdFromCwd());
        if (projectId === null || projectId === '') {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }
        await client.archiveProject(projectId);
        console.log(chalk.green(`Project ${projectId} archived.`));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('approve-plan')
    .description('Approve the project plan in project.md')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        await client.approveProjectPlan(projectId);
        console.log(
          chalk.green(
            `Plan approved for project ${projectId}. Execution started.`
          )
        );
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('re-evaluate')
    .description('Ask CEO to re-evaluate the project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        await client.reEvaluateProject(projectId);
        console.log(chalk.green(`Project ${projectId} re-evaluation started.`));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  budgetOptions(
    project
      .command('budget')
      .description('Change what a project may spend')
      .argument('[id]', 'Project ID (optional if in project directory)')
  ).action(async (id, options) => {
    try {
      const projectId =
        (id as string | undefined) ?? (await getProjectIdFromCwd());
      if (projectId === null) {
        throw new Error(
          'Project ID required or must be in a project directory'
        );
      }
      const budget = budgetOf(options);
      if (budget === undefined) {
        throw new Error('Give --tokens, --cost or --worker-tokens');
      }
      await client.setProjectBudget(projectId, budget);
      console.log(chalk.green(`Budget of project ${projectId} changed.`));
    } catch (error) {
      console.error(
        chalk.red(
          `Error: ${error instanceof Error ? error.message : String(error)}`
        )
      );
      process.exit(1);
    }
  });

  project
    .command('resume')
    .description('Resume a paused project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        await client.resumeProject(projectId);
        console.log(chalk.green(`Project ${projectId} resumed.`));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('pause')
    .description('Pause a project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        await client.pauseProject(projectId);
        console.log(chalk.green(`Project ${projectId} paused.`));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  project
    .command('delete')
    .description('Delete a project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .action(async id => {
      try {
        const projectId = id || (await getProjectIdFromCwd());
        if (!projectId) {
          console.error(
            chalk.red(
              'Error: Project ID required or must be in a project directory'
            )
          );
          process.exit(1);
        }

        await client.deleteProject(projectId);
        console.log(chalk.green(`Project ${projectId} deleted.`));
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
