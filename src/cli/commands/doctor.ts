import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, Backend, ExecutionStatus } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';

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

function keyWarning(b: Backend): string | undefined {
  if (b.api_key_source === 'literal') {
    return 'API key is stored in plain text in backends.yaml; use api_key_env instead';
  }
  return b.literal_api_key_stored
    ? `An unused plain-text API key is still in backends.yaml; remove it with: ai-office backend update ${b.id} --clear-api-key`
    : undefined;
}

export function registerConfigCommands(program: Command, run: Runner) {
  program
    .command('doctor')
    .description('Check the system configuration and backends')
    .action(
      run.action(async (context: CommandContext) => {
        const { client } = context;
        const backends = (await allPages(q => client.getBackends(q))).map(
          b => ({ id: b.id, type: b.type, warning: keyWarning(b) })
        );
        // There is no ping: a daemon that lists projects has its CEO
        const ceo = await client.getProjects({ limit: 1 }).then(
          () => true,
          () => false
        );
        const execution = await client
          .getOfficeExecution()
          .catch(() => undefined);
        const lines = [
          chalk.bold('AI.Office Doctor - System Check'),
          '',
          `Checking backends... ${backends.length > 0 ? chalk.green('OK') : chalk.red('FAIL (No backends configured)')}`,
          ...backends.flatMap(b => [
            `  - ${b.id} (${b.type})`,
            ...(b.warning === undefined
              ? []
              : [chalk.yellow(`    ! ${b.warning}`)]),
          ]),
          `Checking CEO agent... ${ceo ? chalk.green('OK') : chalk.red('FAIL (CEO not responsive)')}`,
          `Checking execution runner... ${(execution === undefined
            ? [chalk.red('FAIL (could not get execution status)')]
            : executionReport(execution)
          ).join('\n')}`,
        ];
        return { data: { backends, ceo, execution }, text: lines };
      })
    );
}
