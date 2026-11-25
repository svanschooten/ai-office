import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../api/client';
import { Logger } from '../../core/logger';

export function registerBackendCommands(
  program: Command,
  client: DaemonClient
) {
  const backend = program.command('backend').description('Manage backends');

  backend
    .command('list')
    .description('List configured backends')
    .action(async () => {
      try {
        const backends = await client.listBackends();
        console.table(backends);
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  backend
    .command('test <id>')
    .description('Check that a backend answers')
    .action(async (id: string) => {
      try {
        const result = await client.testBackend(id);
        if (result.ok) {
          Logger.infoC(
            chalk.green(
              `${id}: ok (${result.modelCount ?? 0} models, ${result.latencyMs} ms)`
            )
          );
        } else {
          Logger.error(`${id}: ${result.error ?? 'failed'}`);
          process.exit(1);
        }
      } catch (error) {
        Logger.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  backend
    .command('resume <id>')
    .description('Resume the agents paused because a backend could not be used')
    .action(async (id: string) => {
      try {
        const { resumed } = await client.resumeBackend(id);
        console.log(
          resumed
            ? chalk.green(`${id}: its agents are running again.`)
            : chalk.yellow(`${id}: nothing was paused.`)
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

  backend
    .command('usage')
    .description('Show token usage and estimated cost')
    .option('-p, --project <id>', 'Only this project')
    .option('--since <date>', 'Only calls since this date or time')
    .action(async (options: { project?: string; since?: string }) => {
      try {
        const { totals, groups } = await client.getUsage(options);
        if (groups.length === 0) {
          console.log(chalk.yellow('No model calls recorded.'));
          return;
        }
        console.table(groups);
        console.log(
          `Total: ${totals.calls} calls, ${totals.inputTokens} input and ${totals.outputTokens} output tokens, $${totals.cost.toFixed(4)}`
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

  backend
    .command('add')
    .description('Add a new backend')
    .argument('<id>', 'Backend ID')
    .option('--type <type>', 'Backend type')
    .option('--url <url>', 'API URL')
    .option(
      '--api-key-env <name>',
      'Environment variable holding the API key (recommended)'
    )
    .option(
      '--api-key <apiKey>',
      'API Key (stored in plain text; prefer --api-key-env)'
    )
    .action(async (id, options) => {
      try {
        await client.addBackend(id, {
          type: options.type,
          url: options.url,
          api_key: options.apiKey,
          api_key_env: options.apiKeyEnv,
        });
        console.log(chalk.green(`Backend ${id} added.`));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  backend
    .command('update')
    .description('Update a backend')
    .argument('<id>', 'Backend ID')
    .option('--url <url>', 'API URL')
    .option(
      '--api-key-env <name>',
      'Environment variable holding the API key (recommended)'
    )
    .option(
      '--api-key <apiKey>',
      'API Key (stored in plain text; prefer --api-key-env)'
    )
    .option(
      '--clear-api-key',
      'Remove the plain-text API key from backends.yaml'
    )
    .action(async (id, options) => {
      try {
        if (options.apiKey !== undefined && options.clearApiKey === true) {
          throw new Error('Use either --api-key or --clear-api-key, not both');
        }
        const update: Record<string, unknown> = {};
        if (options.url !== undefined) update.url = options.url;
        if (options.apiKeyEnv !== undefined) {
          update.api_key_env = options.apiKeyEnv;
        }
        if (options.apiKey !== undefined) update.api_key = options.apiKey;
        if (options.clearApiKey === true) update.api_key = null;
        if (Object.keys(update).length === 0) {
          throw new Error('Nothing to update');
        }
        await client.updateBackend(id, update);
        console.log(chalk.green(`Backend ${id} updated.`));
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
