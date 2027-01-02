import { Command } from 'commander';
import chalk from 'chalk';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

interface ConnectOptions {
  id?: string;
  /** `false` for --no-api-key. */
  apiKey?: string | false;
  apiKeyEnv?: string;
  url?: string;
  model?: string;
  ceo?: boolean;
}

/** `backend connect`: a provider in one step, from key or address to use. */
export function registerConnectCommand(backend: Command, run: Runner) {
  backend
    .command('connect')
    .description(
      'Connect Anthropic or OpenAI with an API key, or a local LM Studio, Ollama or OpenAI-compatible server by its address: set up the backend, test it and list its models'
    )
    .argument(
      '<provider>',
      'anthropic, openai, lmstudio, ollama or openai-compatible'
    )
    .option('--id <backend>', 'The backend to set up (default: the provider)')
    .option(
      '--url <url>',
      'Where it listens. LM Studio defaults to http://localhost:1234/v1 and Ollama to http://localhost:11434; openai-compatible needs one. From WSL or a container, use the address of the machine the server runs on'
    )
    .option(
      '--api-key <key>',
      'The key, kept in secrets.yaml for your user alone; - reads it from stdin, which keeps it out of your shell history'
    )
    .option(
      '--api-key-env <name>',
      "Or the environment variable the daemon reads the key from. With neither, a backend that has a key keeps it; a stored one must be given again when --url is another server. The provider's own variable is allowed for its own server; else the name must be listed in config/api-key-variables.txt where the daemon runs"
    )
    .option('--no-api-key', 'Remove the key a local server has')
    .option(
      '--model <model>',
      'The model for the CEO (default: the first listed)'
    )
    .option(
      '--ceo',
      'Move the CEO to it from its next turn on; positions that name no model follow it. Done without asking while the CEO has no model'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          provider: string,
          options: ConnectOptions
        ) => {
          const { client } = context;
          if (options.apiKey !== undefined && options.apiKeyEnv !== undefined) {
            throw new UsageError(
              'Give one of --api-key, --no-api-key and --api-key-env'
            );
          }
          const apiKey =
            options.apiKey === undefined
              ? undefined
              : options.apiKey === false
                ? null
                : (await context.text(options.apiKey)).trim();
          const connected = await client.postProvidersByIdConnect(provider, {
            backend_id: options.id,
            api_key: apiKey,
            api_key_env: options.apiKeyEnv,
            url: options.url,
          });
          const { backend, test, models } = connected;
          if (!test.ok) {
            throw new Error(
              `Backend ${backend.id} is saved, but it does not answer: ${(test.error ?? 'unknown error').replace(/\.+$/, '')}. Fix the key or the address (--url) and run this again.`
            );
          }
          const lines = [
            chalk.green(
              `Backend ${backend.id} ${connected.created ? 'added' : 'updated'}; it answers in ${test.latencyMs} ms with ${models.length} models.`
            ),
          ];
          // A CEO with no model yet takes this one: without it nobody works
          const wanted =
            options.ceo === true ||
            (models.length > 0 && (await client.getCeo()).backend === '');
          const model = options.model ?? models[0]?.id;
          if (wanted && model === undefined) {
            throw new UsageError('It lists no models; give one with --model');
          }
          if (wanted) {
            await client.patchCeo({ backend: backend.id, model });
            lines.push(
              `The CEO calls ${model} on ${backend.id} from its next turn, and so do new hires whose position names no model.`
            );
          } else {
            lines.push(
              `Models: ${models
                .slice(0, 8)
                .map(m => m.id)
                .join(', ')}${models.length > 8 ? ', …' : ''}`,
              `Use it: ai-office ceo update --backend ${backend.id} --model <model>`
            );
          }
          return { data: connected, text: lines };
        }
      )
    );
}
