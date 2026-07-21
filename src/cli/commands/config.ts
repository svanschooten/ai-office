import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../daemon/client';

export function registerConfigCommands(program: Command, client: DaemonClient) {
  program
    .command('doctor')
    .description('Check the system configuration and backends')
    .action(async () => {
      try {
        console.log(chalk.bold('AI.Office Doctor - System Check\n'));

        // Check backends
        process.stdout.write('Checking backends... ');
        const backends = await client.listBackends();
        if (backends.length > 0) {
          console.log(chalk.green('OK'));
          backends.forEach((b: any) => {
            console.log(`  - ${b.id} (${b.type})`);
          });
        } else {
          console.log(chalk.red('FAIL (No backends configured)'));
        }

        // Check CEO
        process.stdout.write('Checking CEO agent... ');
        // Since we don't have a direct ping, we check if we can list projects
        try {
          await client.listProjects();
          console.log(chalk.green('OK'));
        } catch {
          console.log(chalk.red('FAIL (CEO not responsive)'));
        }

        console.log(chalk.bold('\nSystem check complete.'));
      } catch (error) {
        console.error(
          chalk.red(
            `\nError during check: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });
}
