import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../daemon/client';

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
    .command('add')
    .description('Add a new backend')
    .argument('<id>', 'Backend ID')
    .option('--type <type>', 'Backend type')
    .option('--url <url>', 'API URL')
    .option('--api-key-env <name>', 'Environment variable holding the API key (recommended)')
    .option('--api-key <apiKey>', 'API Key (stored in plain text; prefer --api-key-env)')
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
}
