import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import { getModelService } from '../../orchestration/backends/service';
import { getConfigDir } from '../../shared/paths';
import { Logger } from '../../shared/logger';
import { ModelInfo } from '../../shared/types';

function printFormatted(models: ModelInfo[]) {
  models.forEach(model => {
    Logger.infoC(
      `  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`
    );
  });
}

export function registerModelCommands(program: Command) {
  const models = program.command('models').description('Manage models');

  models
    .command('list')
    .description('List available models')
    .option('-b, --backend <backendId>', 'Filter by backend ID')
    .action(async options => {
      try {
        const projectRoot = path.join(__dirname, '..', '..', '..');
        const backendsConfigPath = path.join(
          getConfigDir(projectRoot),
          'backends.yaml'
        );

        const modelService = getModelService();
        modelService.initialize(backendsConfigPath);

        Logger.infoC(chalk.blue.bold('Available Models'));
        Logger.infoC(chalk.gray('=================='));

        if (options.backend) {
          const result = await modelService.discoverModels(options.backend);
          if (result.success) {
            Logger.infoC(chalk.cyan(`Backend: ${options.backend}`));
            printFormatted(result.data);
          } else {
            Logger.error(
              `Failed to discover models for backend ${options.backend}`,
              { error: result.error.message }
            );
          }
        } else {
          const results = await modelService.discoverAllModels();
          for (const [backendId, result] of results.entries()) {
            Logger.infoC(chalk.cyan(`Backend: ${backendId}`));
            if (result.success) {
              if (result.data.length === 0) {
                Logger.infoC(chalk.gray('  No models found'));
              }
              printFormatted(result.data);
            } else {
              Logger.error(`  Error: ${result.error.message}`);
            }
          }
        }
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
      }
    });
}
