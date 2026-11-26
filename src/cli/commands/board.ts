import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../api/client';
import { renderBoard, Task } from '../../core/tasks';
import { getProjectIdFromCwd } from '../utils';

/** The board for the terminal: the table, then what needs attention. */
export function boardReport(
  tasks: readonly Task[],
  names: ReadonlyMap<string, string>
): string {
  const notes = tasks
    .filter(t => ['blocked', 'review'].includes(t.status))
    .map(t => `${t.id} ${t.status}: ${t.note ?? ''}`);
  return [renderBoard(tasks, id => names.get(id) ?? id), ...notes].join('\n');
}

export function registerBoardCommands(program: Command, client: DaemonClient) {
  const board = program
    .command('board')
    .description("Look at a project's tasks");

  board
    .command('show')
    .description('Show the task board of a project')
    .argument('[id]', 'Project ID (optional if in project directory)')
    .option('--json', 'Print the tasks as the API returns them')
    .action(async (id: string | undefined, options: { json?: boolean }) => {
      try {
        const projectId = id ?? (await getProjectIdFromCwd());
        if (projectId === null || projectId === '') {
          throw new Error(
            'Project ID required or must be in a project directory'
          );
        }
        const tasks = await client.listTasks(projectId);
        if (options.json === true) {
          console.log(JSON.stringify(tasks, null, 2));
          return;
        }
        const workers = await client.listWorkers();
        console.log(
          boardReport(tasks, new Map(workers.map(w => [w.id, w.config.name])))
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
}
