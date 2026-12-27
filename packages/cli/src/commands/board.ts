import { Command } from 'commander';
import chalk from 'chalk';
import { ApiClient, SnapshotWorker, Task } from '../api/client';
import { listTasks } from '../api/lists';
import { renderBoard } from '@svanschooten/ai-office-core/tasks';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { showOnChange } from '../watch';

/** What may change the board or a worker's queue. */
const BOARD_EVENTS = 'task.*,worker.*,message.*,turn.*,project.status_changed';

/** What each worker of the project is on, and how much waits for it. */
function workerLine(w: SnapshotWorker, tasks: readonly Task[]): string {
  const current = tasks
    .filter(t => t.owner === w.id && t.status === 'in_progress')
    .map(t => t.id);
  const on = current.length === 0 ? '-' : current.join(', ');
  return `${w.name} (${w.position})  ${w.status ?? 'unknown'}  task ${on}  queue ${w.queueDepth}`;
}

/** The board for the terminal: the table, what needs attention, the team. */
function boardReport(
  tasks: readonly Task[],
  workers: readonly SnapshotWorker[]
): string[] {
  const names = new Map(workers.map(w => [w.id, w.name]));
  const notes = tasks
    .filter(t => ['blocked', 'review'].includes(t.status))
    .map(t => `${t.id} ${t.status}: ${t.note ?? ''}`);
  return [
    renderBoard(tasks, id => names.get(id) ?? id),
    ...notes,
    ...(workers.length === 0
      ? []
      : ['', chalk.bold('Workers'), ...workers.map(w => workerLine(w, tasks))]),
  ];
}

async function loadBoard(client: ApiClient, projectId: string) {
  const [tasks, snapshot] = await Promise.all([
    listTasks(client, projectId),
    client.getOfficeSnapshot(),
  ]);
  return {
    tasks,
    workers: snapshot.workers.filter(w => w.projectId === projectId),
  };
}

/** Redraw on a terminal; elsewhere, add each board that differs. */
async function watchBoard(
  context: CommandContext,
  projectId: string,
  look: () => Promise<{ data: unknown; text: string[] }>
) {
  let last = '';
  await showOnChange(
    context,
    { project: projectId, types: BOARD_EVENTS },
    async () => {
      const { data, text } = await look();
      const now = JSON.stringify(data);
      if (now === last) return;
      const redraw = context.environment.io.interactive === true;
      if (redraw && !context.json) {
        // Clear the screen and start at its top
        context.environment.io.out('\u001b[2J\u001b[H');
      }
      context.stream(data, last === '' || redraw ? text : ['', ...text]);
      last = now;
    }
  );
}

export function registerBoardCommands(program: Command, run: Runner) {
  const board = program
    .command('board')
    .description("A project's tasks and who works on them");

  board
    .command('show')
    .description('Show the task board and the queue of each worker')
    .argument('[project]', 'Project ID (default: --project or this folder)')
    .option('-w, --watch', 'Show it again as it changes, until Ctrl+C')
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string | undefined,
          options: { watch?: boolean }
        ) => {
          const projectId = await context.requireProject(id);
          // Unknown projects are told apart from empty boards
          await context.client.getProjectsById(projectId);
          const look = async () => {
            const found = await loadBoard(context.client, projectId);
            return {
              data: found,
              text: boardReport(found.tasks, found.workers),
            };
          };
          if (options.watch !== true) return look();
          await watchBoard(context, projectId, look);
          return undefined;
        }
      )
    );
}
