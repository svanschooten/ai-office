import { Command } from 'commander';
import chalk from 'chalk';
import type { DaemonClient } from '../../api/client';
import { Logger } from '../../core/logger';
import { ModelInfo } from '../../core/types';

function printFormatted(models: ModelInfo[]) {
  models.forEach(model => {
    Logger.infoC(
      `  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`
    );
  });
}

/** Ask the daemon, so this works against a remote office too. */
export function registerModelCommands(program: Command, client: DaemonClient) {
  const models = program.command('models').description('Manage models');

  models
    .command('list')
    .description('List available models')
    .option('-b, --backend <backendId>', 'Filter by backend ID')
    .action(async options => {
      try {
        Logger.infoC(chalk.blue.bold('Available Models'));
        Logger.infoC(chalk.gray('=================='));

        const ids: string[] = options.backend
          ? [options.backend]
          : (await client.listBackends()).map(b => b.id as string);
        for (const id of ids) {
          Logger.infoC(chalk.cyan(`Backend: ${id}`));
          try {
            const found = await client.listBackendModels(id);
            if (found.length === 0) {
              Logger.infoC(chalk.gray('  No models found'));
            }
            printFormatted(found);
          } catch (error) {
            Logger.error(
              `  Error: ${error instanceof Error ? error.message : String(error)}`
            );
          }
        }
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
