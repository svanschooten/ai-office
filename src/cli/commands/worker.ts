import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient, WorkerSummary } from '../../api/client';

export function registerWorkerCommands(program: Command, client: DaemonClient) {
  const worker = program.command('worker').description('Manage workers');

  worker
    .command('list')
    .description('List all active workers')
    .action(async () => {
      try {
        const workers = await client.listWorkers();
        if (workers.length === 0) {
          console.log(chalk.yellow('No active workers.'));
          return;
        }
        for (const w of workers) console.log(describeWorker(w));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  worker
    .command('reload <name>')
    .description(
      'Move a worker to the latest version of its template at its next turn'
    )
    .action(async (name: string) => {
      try {
        const { id, from, to } = await client.reloadWorker(name);
        console.log(
          from === to
            ? chalk.yellow(`Worker ${name} (${id}) is up to date (${to}).`)
            : chalk.green(
                `Worker ${name} (${id}) moves to version ${to} at its next turn.`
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

  for (const [command, description, done] of COMMANDS) {
    worker
      .command(`${command} <name>`)
      .description(description)
      .action(async (name: string) => {
        try {
          const { id } = await client.controlWorker(name, command);
          console.log(chalk.green(`Worker ${name} (${id}) ${done}.`));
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
}

const COMMANDS = [
  ['pause', 'Stop a worker, now, until it is resumed (name or id)', 'paused'],
  ['resume', 'Let a paused worker work again (name or id)', 'resumed'],
  ['terminate', 'Stop a worker for good (name or id)', 'terminated'],
] as const;

/** One line per worker, e.g. `Ada (coder)  waiting: capacity  worker-…`. */
function describeWorker(w: WorkerSummary): string {
  const state =
    w.status === 'waiting' && typeof w.waitReason === 'string'
      ? `waiting: ${w.waitReason}`
      : (w.status ?? 'unknown');
  return `${w.config.name} (${w.config.position})  ${chalk.cyan(state)}  ${chalk.gray(w.id)}`;
}
