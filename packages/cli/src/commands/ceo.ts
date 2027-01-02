import { Command } from 'commander';
import chalk from 'chalk';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

export function registerCeoCommands(program: Command, run: Runner) {
  const ceo = program
    .command('ceo')
    .description('Show or change the backend and model the CEO calls');

  ceo
    .command('show')
    .description('Show the backend and model the CEO calls')
    .action(
      run.action(async (context: CommandContext) => {
        const data = await context.client.getCeo();
        return {
          data,
          text:
            data.backend === ''
              ? `${data.name}: no model yet. Connect one: ai-office backend connect <provider>`
              : `${data.name}: ${data.model} on ${data.backend}`,
        };
      })
    );

  ceo
    .command('update')
    .description(
      'Move the CEO to another backend or model, from its next turn on; saved in ceo.yaml'
    )
    .option('--backend <id>', 'The backend it calls')
    .option('--model <model>', 'The model on that backend')
    .action(
      run.action(
        async (
          context: CommandContext,
          options: { backend?: string; model?: string }
        ) => {
          if (options.backend === undefined && options.model === undefined) {
            throw new UsageError('Give --backend, --model or both.');
          }
          const data = await context.client.patchCeo({
            ...(options.backend === undefined
              ? {}
              : { backend: options.backend }),
            ...(options.model === undefined ? {} : { model: options.model }),
          });
          return {
            data,
            text: chalk.green(
              `The CEO calls ${data.model} on ${data.backend} from its next turn.`
            ),
          };
        }
      )
    );
}
