import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, Backend, PostBackendsBody } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';
import { table } from '../format';

interface KeyOptions {
  url?: string;
  apiKey?: string;
  apiKeyEnv?: string;
}

const API_KEY_ENV = [
  '--api-key-env <name>',
  'Environment variable holding the API key (recommended)',
] as const;
const API_KEY = [
  '--api-key <apiKey>',
  'API Key (stored in plain text; prefer --api-key-env)',
] as const;

const describe = (b: Backend) => ({
  ID: b.id,
  Type: b.type,
  URL: b.url ?? '',
  Key: b.api_key_source === 'env' ? `$${b.api_key_env}` : b.api_key_source,
});

export function registerBackendCommands(program: Command, run: Runner) {
  const backend = program.command('backend').description('Manage backends');

  backend
    .command('list')
    .description('List configured backends')
    .action(
      run.action(async (context: CommandContext) => {
        const backends = await allPages(query =>
          context.client.getBackends(query)
        );
        return {
          data: backends,
          text:
            backends.length === 0
              ? 'No backends configured.'
              : table(backends.map(describe)),
        };
      })
    );

  backend
    .command('test <id>')
    .description('Check that a backend answers')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        // The daemon waits as long as the backend's own timeout
        const result = await context.client.postBackendsByIdTest(id, {
          timeoutMs: 10 * 60_000,
        });
        return result.ok
          ? {
              data: result,
              text: chalk.green(
                `${id}: ok (${result.modelCount ?? 0} models, ${result.latencyMs} ms)`
              ),
            }
          : {
              data: result,
              text: chalk.red(`${id}: ${result.error ?? 'failed'}`),
              exitCode: EXIT.usage,
            };
      })
    );

  backend
    .command('resume <id>')
    .description('Resume the agents paused because a backend could not be used')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const data = await context.client.postBackendsByIdResume(id);
        return {
          data,
          text: data.resumed
            ? chalk.green(`${id}: its agents are running again.`)
            : chalk.yellow(`${id}: nothing was paused.`),
        };
      })
    );

  backend
    .command('usage')
    .description('Show token usage and estimated cost (--project for one)')
    .option('--since <date>', 'Only calls since this date or time')
    .action(
      run.action(
        async (context: CommandContext, options: { since?: string }) => {
          const data = await context.client.getUsage({
            project: context.options.project,
            since: options.since,
          });
          const { totals, groups } = data;
          return {
            data,
            text:
              groups.length === 0
                ? chalk.yellow('No model calls recorded.')
                : [
                    ...table(groups),
                    `Total: ${totals.calls} calls, ${totals.inputTokens} input and ${totals.outputTokens} output tokens, $${totals.cost.toFixed(4)}`,
                  ],
          };
        }
      )
    );

  backend
    .command('add')
    .description('Add a new backend')
    .argument('<id>', 'Backend ID')
    .requiredOption('--type <type>', 'Backend type')
    .option('--url <url>', 'API URL')
    .option(...API_KEY_ENV)
    .option(...API_KEY)
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          options: KeyOptions & { type: PostBackendsBody['type'] }
        ) => {
          const data = await context.client.postBackends({
            id,
            type: options.type,
            url: options.url,
            api_key: options.apiKey,
            api_key_env: options.apiKeyEnv,
          });
          return { data, text: chalk.green(`Backend ${id} added.`) };
        }
      )
    );

  backend
    .command('update')
    .description('Update a backend')
    .argument('<id>', 'Backend ID')
    .option('--url <url>', 'API URL')
    .option(...API_KEY_ENV)
    .option(...API_KEY)
    .option(
      '--clear-api-key',
      'Remove the plain-text API key from backends.yaml'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          options: KeyOptions & { clearApiKey?: boolean }
        ) => {
          if (options.apiKey !== undefined && options.clearApiKey === true) {
            throw new UsageError(
              'Use either --api-key or --clear-api-key, not both'
            );
          }
          const update = {
            url: options.url,
            api_key_env: options.apiKeyEnv,
            api_key: options.clearApiKey === true ? null : options.apiKey,
          };
          if (Object.values(update).every(value => value === undefined)) {
            throw new UsageError('Nothing to update');
          }
          const data = await context.client.patchBackendsById(id, update);
          return { data, text: chalk.green(`Backend ${id} updated.`) };
        }
      )
    );
}
