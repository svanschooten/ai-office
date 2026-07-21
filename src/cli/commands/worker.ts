import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../daemon/client';

export function registerWorkerCommands(program: Command, client: DaemonClient) {
  const worker = program.command('worker').description('Manage workers');

  worker
    .command('list')
    .description('List all active workers')
    .action(async () => {
      try {
        await client.getStatus();
        console.log(
          chalk.yellow(
            'Detailed worker list not fully implemented in client yet. Check "ai-office status" for counts.'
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
}
