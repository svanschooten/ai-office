import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, ApiClient, Task } from '../../api/client';
import { NotFoundError } from '../../core/errors';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { excerpt, table } from '../format';
import { listWorkers } from './worker';

export const listTasks = (client: ApiClient, projectId: string) =>
  allPages(query => client.getProjectsByIdTasks(projectId, query));

/** Names of the active workers, by id. */
export async function workerNames(
  client: ApiClient
): Promise<(id: string) => string> {
  const names = new Map((await listWorkers(client)).map(w => [w.id, w.name]));
  return id => names.get(id) ?? id;
}

async function requireTask(context: CommandContext, id: string) {
  const projectId = await context.requireProject();
  const task = (await listTasks(context.client, projectId)).find(
    t => t.id === id.toUpperCase()
  );
  if (task === undefined) throw new NotFoundError('Task', id);
  return task;
}

function taskLines(task: Task, owner: (id: string) => string): string[] {
  return [
    chalk.bold(`${task.id}: ${task.title}`),
    `Status: ${chalk.cyan(task.status)}`,
    `Owner: ${task.owner === undefined ? 'nobody' : owner(task.owner)}`,
    ...(task.workstream === undefined
      ? []
      : [`Workstream: ${task.workstream}`]),
    ...(task.dependsOn.length === 0
      ? []
      : [`Depends on: ${task.dependsOn.join(', ')}`]),
    `Updated: ${task.updatedAt}`,
    '',
    task.description,
    '',
    `Done when: ${task.definitionOfDone}`,
    ...(task.note === undefined ? [] : ['', `Note: ${task.note}`]),
  ];
}

export function registerTaskCommands(program: Command, run: Runner) {
  const task = program
    .command('task')
    .description("Look at a project's tasks (--project, or this folder's)");

  task
    .command('list')
    .description('List the tasks')
    .option('--status <status>', 'Only tasks in this status')
    .action(
      run.action(
        async (context: CommandContext, options: { status?: string }) => {
          const projectId = await context.requireProject();
          const tasks = (await listTasks(context.client, projectId)).filter(
            t => options.status === undefined || t.status === options.status
          );
          if (tasks.length === 0) return { data: tasks, text: 'No tasks.' };
          const owner = await workerNames(context.client);
          return {
            data: tasks,
            text: table(
              tasks.map(t => ({
                ID: t.id,
                Status: t.status,
                Owner: t.owner === undefined ? '' : owner(t.owner),
                Title: excerpt(t.title, 60),
              }))
            ),
          };
        }
      )
    );

  task
    .command('show <id>')
    .description('Show a task')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const found = await requireTask(context, id);
        return {
          data: found,
          text: taskLines(found, await workerNames(context.client)),
        };
      })
    );

  task
    .command('cancel <id>')
    .description('Call off a task; its project manager is told')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const found = await requireTask(context, id);
        return context.ifConfirmed(
          `cancel task ${found.id} "${found.title}"`,
          async () => ({
            data: await context.client.postProjectsByIdTasksByTaskIdCancel(
              found.projectId,
              found.id
            ),
            text: chalk.green(`Task ${found.id} cancelled.`),
          })
        );
      })
    );
}
