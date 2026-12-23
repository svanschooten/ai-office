import { Command, Option } from 'commander';
import chalk from 'chalk';
import { Runner } from '../action';
import type { WebSearch } from '../api/client';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

const SERVICES = ['tavily', 'brave'] as const;

interface ConnectOptions {
  apiKey?: string;
  apiKeyEnv?: string;
}

function describe(state: WebSearch): string[] {
  const service = state.services.find(s => s.id === state.service);
  if (service === undefined) {
    return [
      'Web search is not set up, so web_search finds nothing. Choose a service and create a key:',
      ...state.services.map(s => `  ${s.id.padEnd(8)}${s.keys_url}`),
      'Then: ai-office web-search connect <service> --api-key -',
    ];
  }
  const key =
    state.key_source === 'none'
      ? chalk.yellow('no key')
      : state.key_source === 'env'
        ? `key from $${state.key_env ?? ''}`
        : 'key from secrets.yaml';
  return [`Workers search with ${service.name} (${key}).`];
}

export function registerWebSearchCommands(program: Command, run: Runner) {
  const search = program
    .command('web-search')
    .description('Manage the search service behind web_search');

  search
    .command('show')
    .description('Show the search service in use')
    .action(
      run.action(async (context: CommandContext) => {
        const state = await context.client.getWebSearch();
        return { data: state, text: describe(state) };
      })
    );

  search
    .command('connect')
    .description(
      'Search with Tavily or Brave Search from now on, with your key; tests it with one search, which counts towards your plan'
    )
    .argument('<service>', SERVICES.join(' or '))
    .addOption(
      new Option(
        '--api-key <key>',
        'The key, kept in secrets.yaml for your user alone; - reads it from stdin, which keeps it out of your shell history'
      ).conflicts('apiKeyEnv')
    )
    .option(
      '--api-key-env <name>',
      'Or the environment variable the daemon reads the key from. With neither, the key it has stays, else TAVILY_API_KEY or BRAVE_API_KEY is used; a name of your own must be listed in config/api-key-variables.txt where the daemon runs'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          name: string,
          options: ConnectOptions
        ) => {
          const service = SERVICES.find(s => s === name);
          if (service === undefined) {
            throw new UsageError(
              `Unknown search service ${name}: ${SERVICES.join(' or ')}`
            );
          }
          const connected = await context.client.postWebSearchConnect({
            service,
            api_key:
              options.apiKey === undefined
                ? undefined
                : (await context.text(options.apiKey)).trim(),
            api_key_env: options.apiKeyEnv,
          });
          const { test, web_search: state } = connected;
          if (!test.ok) {
            throw new Error(
              `${service} is saved, but a test search failed. ${test.error ?? 'Unknown error'}`
            );
          }
          return {
            data: connected,
            text: [
              ...describe(state),
              chalk.green(`A test search gave ${test.results ?? 0} results.`),
            ],
          };
        }
      )
    );

  search
    .command('disconnect')
    .description('Turn web_search off and remove the stored keys')
    .action(
      run.action(async (context: CommandContext) => ({
        data: await context.client.deleteWebSearch(),
        text: 'Web search is off, and its stored keys are removed.',
      }))
    );
}
