import { Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import { allPages, ApiClient, Backend, PostBackendsBody } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';
import { table } from '../format';
import { registerConnectCommand } from './connect';
import { registerCreditCommand } from './credit';

interface KeyOptions {
  url?: string;
  apiKey?: string;
  apiKeyEnv?: string;
}

const API_KEY_ENV = [
  '--api-key-env <name>',
  'Environment variable holding the API key (recommended); a name of your own must be listed in config/api-key-variables.txt where the daemon runs',
] as const;
const API_KEY = [
  '--api-key <apiKey>',
  'API key, kept in secrets.yaml for your user alone; - reads it from stdin',
] as const;

const LIMITS = [
  ['--max-concurrent', 'max_concurrent', 'Calls at once'],
  ['--rpm', 'rpm', 'Requests per minute'],
  ['--tpm', 'tpm', 'Tokens per minute'],
  ['--max-tokens-per-call', 'max_tokens_per_call', 'Tokens of one answer'],
] as const;

/** The name commander gives an option's value. */
const camelCase = (flag: string) =>
  flag.slice(2).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

function positiveInteger(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new InvalidArgumentError('must be a positive whole number');
  }
  return n;
}

const describe = (b: Backend) => ({
  ID: b.id,
  Type: b.type,
  URL: b.url ?? '',
  Key: b.api_key_source === 'env' ? `$${b.api_key_env}` : b.api_key_source,
});

/** Which models can see images, in words. */
function describeVision(models: readonly string[] | undefined): string {
  if (models === undefined) {
    return "by default, all its models can see images on Anthropic's and OpenAI's own servers, and none elsewhere.";
  }
  if (models.includes('*')) return 'all its models can see images.';
  return models.length === 0
    ? 'none of its models can see images.'
    : `these models can see images: ${models.join(', ')}`;
}

function describePrivate(local: boolean, marked: readonly string[]): string {
  if (local) {
    return 'on your computer or network, so the text of every project may go there.';
  }
  if (marked.length === 0) return 'none of its models are marked private.';
  const which = marked.includes('*')
    ? 'all its models are marked private'
    : `these models are marked private: ${marked.join(', ')}`;
  return `${which}. The office takes the provider's word for that.`;
}

/** The models that a provider says keep no text. */
async function listedPrivate(client: ApiClient, id: string): Promise<string[]> {
  const models = await allPages(query =>
    client.getBackendsByIdModels(id, query)
  );
  if (models.every(m => m.private === undefined)) {
    throw new UsageError(
      `${id} doesn't say which of its models are private. Name them yourself, after a look at what the provider promises.`
    );
  }
  return models.filter(m => m.private === true).map(m => m.id);
}

export function registerBackendCommands(program: Command, run: Runner) {
  const backend = program.command('backend').description('Manage backends');
  registerConnectCommand(backend, run);
  registerCreditCommand(backend, run);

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
    .command('remove <id>')
    .description(
      'Remove a backend; refused while a worker, the CEO, a team proposal, a template or a setting uses it'
    )
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const data = await context.client.deleteBackendsById(id);
        return { data, text: chalk.green(`Removed backend ${id}.`) };
      })
    );

  const limits = backend
    .command('limits <id>')
    .description("Show or change a backend's limits")
    .option('--clear', 'Remove all of them');
  for (const [flag, , description] of LIMITS) {
    limits.option(`${flag} <n>`, description, positiveInteger);
  }
  limits.action(
    run.action(
      async (
        context: CommandContext,
        id: string,
        options: Record<string, unknown>
      ) => {
        const { client } = context;
        const found = await client.getBackendsById(id);
        const asked = Object.fromEntries(
          LIMITS.flatMap(([flag, key]) => {
            const value = options[camelCase(flag)];
            return value === undefined ? [] : [[key, value]];
          })
        );
        const clear = options['clear'] === true;
        const changes = Object.keys(asked).length > 0;
        if (clear && changes) {
          throw new UsageError('Give either limits or --clear');
        }
        const changed =
          clear || changes
            ? await client.patchBackendsById(id, {
                limits: clear ? null : { ...found.limits, ...asked },
              })
            : found;
        const set = Object.entries(changed.limits ?? {});
        return {
          data: changed.limits ?? {},
          text:
            set.length === 0
              ? `${id}: no limits.`
              : set.map(([key, value]) => `${key}: ${value}`),
        };
      }
    )
  );

  backend
    .command('vision <id> [models...]')
    .description('Show or change which models of a backend can see images')
    .option('--all', 'All of its models')
    .option('--none', 'None of them')
    .option(
      '--default',
      "Leave it to the office: all on Anthropic's and OpenAI's own servers, else none"
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          models: string[],
          options: { all?: boolean; none?: boolean; default?: boolean }
        ) => {
          const asked = [
            ...(models.length > 0 ? [models] : []),
            ...(options.all === true ? [['*']] : []),
            ...(options.none === true ? [[]] : []),
            ...(options.default === true ? [null] : []),
          ];
          if (asked.length > 1) {
            throw new UsageError(
              'Give either models, --all, --none or --default'
            );
          }
          const { client } = context;
          const [wanted] = asked;
          const { vision_models: named } =
            wanted === undefined
              ? await client.getBackendsById(id)
              : await client.patchBackendsById(id, { vision_models: wanted });
          return {
            data: { vision_models: named ?? null },
            text: `${id}: ${describeVision(named)}`,
          };
        }
      )
    );

  backend
    .command('private <id> [models...]')
    .description(
      'Show or change which models of a backend are marked private, for projects whose text may go to no other'
    )
    .option('--all', 'All of its models')
    .option('--none', 'None of them')
    .option(
      '--from-provider',
      'Those that the provider itself lists as private, as Venice does'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          models: string[],
          options: { all?: boolean; none?: boolean; fromProvider?: boolean }
        ) => {
          const { client } = context;
          const asked = [
            models.length > 0,
            options.all === true,
            options.none === true,
            options.fromProvider === true,
          ].filter(Boolean).length;
          if (asked > 1) {
            throw new UsageError(
              'Give either models, --all, --none or --from-provider'
            );
          }
          const wanted =
            options.all === true
              ? ['*']
              : options.fromProvider === true
                ? await listedPrivate(client, id)
                : models;
          const { local, private_models: marked = [] } =
            asked === 0
              ? await client.getBackendsById(id)
              : await client.patchBackendsById(id, {
                  private_models: wanted.length === 0 ? null : wanted,
                });
          return {
            data: { local, private_models: marked },
            text: `${id}: ${describePrivate(local, marked)}`,
          };
        }
      )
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
                    `Total: ${totals.calls} calls (${totals.requests} requests), ${totals.inputTokens} input and ${totals.outputTokens} output tokens, $${totals.cost.toFixed(4)}`,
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
            api_key:
              options.apiKey === undefined
                ? undefined
                : (await context.text(options.apiKey)).trim(),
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
    .option(
      '--url <url>',
      'API URL; for another server, give a stored key again or clear it'
    )
    .option(...API_KEY_ENV)
    .option(...API_KEY)
    .option('--clear-api-key', 'Remove the stored API key')
    .option(
      '--clear-api-key-env',
      'Take the key from no variable any more, but from secrets.yaml'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          options: KeyOptions & {
            clearApiKey?: boolean;
            clearApiKeyEnv?: boolean;
          }
        ) => {
          if (
            options.apiKeyEnv !== undefined &&
            options.clearApiKeyEnv === true
          ) {
            throw new UsageError(
              'Use either --api-key-env or --clear-api-key-env, not both'
            );
          }
          if (options.apiKey !== undefined && options.clearApiKey === true) {
            throw new UsageError(
              'Use either --api-key or --clear-api-key, not both'
            );
          }
          const update = {
            url: options.url,
            api_key_env:
              options.clearApiKeyEnv === true ? null : options.apiKeyEnv,
            api_key:
              options.clearApiKey === true
                ? null
                : options.apiKey === undefined
                  ? undefined
                  : (await context.text(options.apiKey)).trim(),
          };
          if (Object.values(update).every(value => value === undefined)) {
            throw new UsageError('Nothing to update');
          }
          const data = await context.client.patchBackendsById(id, update);
          // A variable goes before the key that was just stored or removed
          const other =
            update.api_key !== undefined && data.api_key_source === 'env';
          return {
            data,
            text: [
              chalk.green(`Backend ${id} updated.`),
              ...(other
                ? [
                    chalk.yellow(
                      `It still uses the key in $${data.api_key_env ?? ''}, where the daemon runs. To stop that, use --clear-api-key-env, or take the variable out there and restart the office.`
                    ),
                  ]
                : []),
            ],
          };
        }
      )
    );
}
