import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../api/client';
import type { ExecutionStatus } from '../../runtime/execution/service';

/**
 * Doctor output for the execution sandbox.
 */
export function executionReport(status: ExecutionStatus): string[] {
  if (status.available) {
    const runner = `${status.runner ?? ''} ${status.version ?? ''}`.trim();
    const lines = [chalk.green(`OK (${runner})`)];
    if (status.reason !== undefined) {
      lines.push(chalk.yellow(`  - ${status.reason}`));
    }
    return lines;
  }
  return [
    chalk.yellow('DISABLED'),
    `  - ${status.reason ?? 'No runner available'}`,
    '  - execute_code and execute_command are unavailable to workers',
  ];
}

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
            const keyWarning =
              b.api_key_source === 'literal'
                ? 'API key is stored in plain text in backends.yaml; use api_key_env instead'
                : b.literal_api_key_stored === true
                  ? `An unused plain-text API key is still in backends.yaml; remove it with: ai-office backend update ${b.id} --clear-api-key`
                  : undefined;
            if (keyWarning !== undefined) {
              console.log(chalk.yellow(`    ! ${keyWarning}`));
            }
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

        // Check execution sandbox
        process.stdout.write('Checking execution runner... ');
        let report: string[];
        try {
          report = executionReport(await client.getExecutionStatus());
        } catch {
          report = [chalk.red('FAIL (could not get execution status)')];
        }
        process.stdout.write(`${report.join('\n')}\n`);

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
