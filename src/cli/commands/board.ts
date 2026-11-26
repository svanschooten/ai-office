import { Command } from 'commander';
import { allPages } from '../../api/client';
import { renderBoard, Task } from '../../core/tasks';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { listWorkers } from './worker';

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

export function registerBoardCommands(program: Command, run: Runner) {
  const board = program
    .command('board')
    .description("Look at a project's tasks");

  board
    .command('show')
    .description('Show the task board of a project')
    .argument('[id]', 'Project ID (default: the current folder)')
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const projectId = await context.requireProject(id);
        const tasks = await allPages(query =>
          context.client.getProjectsByIdTasks(projectId, query)
        );
        const workers = await listWorkers(context.client);
        return {
          data: tasks,
          text: boardReport(
            tasks as Task[],
            new Map(workers.map(w => [w.id, w.name]))
          ),
        };
      })
    );
}
