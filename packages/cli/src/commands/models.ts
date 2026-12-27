import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, Model } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT } from '../errors';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

const describe = (model: Model) =>
  `  - ${chalk.yellow(model.id)} (${model.provider})${model.description === undefined ? '' : `: ${model.description}`}`;

/** Ask the daemon, so this works against a remote office too. */
export function registerModelCommands(program: Command, run: Runner) {
  program
    .command('model')
    .description('Look at the models the backends offer')
    .command('list')
    .description('List available models')
    .option('-b, --backend <id>', 'Only this backend')
    .action(
      run.action(
        async (context: CommandContext, options: { backend?: string }) => {
          const { client } = context;
          const ids =
            options.backend === undefined
              ? (await allPages(q => client.getBackends(q))).map(b => b.id)
              : [options.backend];
          const found: { backend: string; models: Model[]; error?: string }[] =
            [];
          const lines: string[] = [];
          let failed = false;
          for (const backend of ids) {
            lines.push(chalk.blue(`Models for backend: ${backend}`));
            try {
              const models = await allPages(q =>
                client.getBackendsByIdModels(backend, q)
              );
              found.push({ backend, models });
              lines.push(
                ...(models.length === 0
                  ? ['  No models available.']
                  : models.map(describe))
              );
            } catch (error) {
              // Naming one backend, its failure is the command's
              if (options.backend !== undefined) throw error;
              const message = errorMessage(error);
              failed = true;
              found.push({ backend, models: [], error: message });
              lines.push(chalk.red(`  ${message}`));
            }
          }
          return {
            data: found,
            text: ids.length === 0 ? 'No backends configured.' : lines,
            exitCode: failed ? EXIT.usage : EXIT.ok,
          };
        }
      )
    );
}
