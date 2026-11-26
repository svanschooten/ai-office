import { Command } from 'commander';
import chalk from 'chalk';
import { ApiClient, allPages, Worker } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';

export const listWorkers = (client: ApiClient) =>
  allPages(query => client.getWorkers(query));

const COMMANDS = [
  [
    'pause',
    'Stop a worker, now, until it is resumed (name or id)',
    'paused',
    (c: ApiClient, name: string) => c.postWorkersByIdPause(name),
  ],
  [
    'resume',
    'Let a paused worker work again (name or id)',
    'resumed',
    (c: ApiClient, name: string) => c.postWorkersByIdResume(name),
  ],
  [
    'terminate',
    'Stop a worker for good (name or id)',
    'terminated',
    (c: ApiClient, name: string) => c.postWorkersByIdTerminate(name),
  ],
] as const;

/** One line per worker, e.g. `Ada (coder)  waiting: capacity  worker-…`. */
function describeWorker(w: Worker): string {
  const state =
    w.status === 'waiting' && w.waitReason !== null
      ? `waiting: ${w.waitReason}`
      : (w.status ?? 'unknown');
  return `${w.name} (${w.position})  ${chalk.cyan(state)}  ${chalk.gray(w.id)}`;
}

export function registerWorkerCommands(program: Command, run: Runner) {
  const worker = program.command('worker').description('Manage workers');

  worker
    .command('list')
    .description('List all active workers')
    .action(
      run.action(async (context: CommandContext) => {
        const workers = await listWorkers(context.client);
        return {
          data: workers,
          text:
            workers.length === 0
              ? chalk.yellow('No active workers.')
              : workers.map(describeWorker),
        };
      })
    );

  worker
    .command('reload <name>')
    .description(
      'Move a worker to the latest version of its template at its next turn'
    )
    .action(
      run.action(async (context: CommandContext, name: string) => {
        const data = await context.client.postWorkersByIdReload(name);
        const { id, from, to } = data;
        return {
          data,
          text:
            from === to
              ? chalk.yellow(`Worker ${name} (${id}) is up to date (${to}).`)
              : chalk.green(
                  `Worker ${name} (${id}) moves to version ${to} at its next turn.`
                ),
        };
      })
    );

  for (const [command, description, done, act] of COMMANDS) {
    worker
      .command(`${command} <name>`)
      .description(description)
      .action(
        run.action(async (context: CommandContext, name: string) => {
          const data = await act(context.client, name);
          return {
            data,
            text: chalk.green(`Worker ${name} (${data.id}) ${done}.`),
          };
        })
      );
  }
}
