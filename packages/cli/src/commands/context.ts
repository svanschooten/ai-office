import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import {
  ContextStore,
  LOCAL_CONTEXT,
} from '@svanschooten/ai-office-core/contexts';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

const LOOPBACK_URL = /^http:\/\/(localhost|127\.[\d.]+|\[::1\])[:/]/;

interface AddOptions {
  url: string;
  token?: string;
  tokenEnv?: string;
  tokenFile?: string;
  fingerprint?: string;
  web?: string;
  use?: boolean;
}

export function registerContextCommands(program: Command, run: Runner) {
  const context = program
    .command('context')
    .description('The daemons the CLI can talk to');

  context
    .command('add <name>')
    .description('Add or replace a daemon on another machine')
    .requiredOption('--url <url>', 'e.g. https://office.example:5300')
    .option(
      '--token <token>',
      'Its access token (default: AI_OFFICE_TOKEN, which other users of this machine can not see)'
    )
    .option('--token-env <VAR>', 'Read the token from this variable when used')
    .option('--token-file <file>', 'Read the token from this file when used')
    .option(
      '--fingerprint <sha256>',
      'Pin its certificate, e.g. a self-signed one'
    )
    .option(
      '--web <url>',
      'Where its web UI is, for `open`, e.g. https://office.example'
    )
    .option('--use', 'Talk to it from now on')
    .action(
      run.action(
        async (ctx: CommandContext, name: string, options: AddOptions) => {
          const { cwd, env } = ctx.environment;
          const references = [
            options.token,
            options.tokenEnv,
            options.tokenFile,
          ].filter(t => t !== undefined);
          if (references.length > 1) {
            throw new UsageError(
              'Give one of --token, --token-env and --token-file'
            );
          }
          const fromEnv = env['AI_OFFICE_TOKEN'];
          const token =
            references.length > 0
              ? options.token
              : fromEnv === ''
                ? undefined
                : fromEnv;
          const use = new ContextStore(ctx.home).add(
            name,
            {
              url: options.url,
              token,
              token_env: options.tokenEnv,
              token_file:
                options.tokenFile === undefined
                  ? undefined
                  : path.resolve(cwd, options.tokenFile),
              fingerprint: options.fingerprint,
              web_url: options.web,
            },
            options.use === true
          );
          const warnings = [
            ...(options.url.startsWith('http://') &&
            !LOOPBACK_URL.test(`${options.url}/`)
              ? ['Warning: plain HTTP sends your token unencrypted. Use https.']
              : []),
            ...(options.web?.startsWith('http://') === true &&
            !LOOPBACK_URL.test(`${options.web}/`)
              ? [
                  'Warning: a web UI over plain HTTP sends the sign-in link and your session unencrypted. Use https.',
                ]
              : []),
            ...(token === undefined && references.length === 0
              ? ['No token: the daemon will refuse most commands.']
              : []),
          ];
          return {
            data: { name, url: options.url, current: use, warnings },
            text: [
              chalk.green(`Context ${name} saved.`),
              ...(use ? [`The CLI now talks to ${options.url}.`] : []),
              ...warnings.map(w => chalk.yellow(w)),
            ],
          };
        }
      )
    );

  context
    .command('list')
    .description('List the contexts; * marks the one in use')
    .action(
      run.action(async (ctx: CommandContext) => {
        const { current, contexts } = new ContextStore(ctx.home).read();
        // Never the tokens themselves
        const listed = Object.entries(contexts).map(
          ([name, { url, fingerprint, web_url }]) => ({
            name,
            url,
            web: web_url,
            pinned: fingerprint !== undefined,
            current: current === name,
          })
        );
        const local = { name: LOCAL_CONTEXT, current: current === undefined };
        const mark = (used: boolean) => (used ? '*' : ' ');
        return {
          data: [local, ...listed],
          text: [
            `${mark(local.current)} ${LOCAL_CONTEXT}  this machine's daemon`,
            ...listed.map(
              c =>
                `${mark(c.current)} ${c.name}  ${c.url}${c.pinned ? '  (pinned)' : ''}`
            ),
          ],
        };
      })
    );

  context
    .command('use <name>')
    .description(`Talk to this daemon; "${LOCAL_CONTEXT}" for this machine's`)
    .action(
      run.action(async (ctx: CommandContext, name: string) => {
        new ContextStore(ctx.home).use(name);
        return {
          data: { name, current: true },
          text: chalk.green(`Using context ${name}.`),
        };
      })
    );

  context
    .command('remove <name>')
    .description('Forget a context')
    .action(
      run.action(async (ctx: CommandContext, name: string) => {
        new ContextStore(ctx.home).remove(name);
        return {
          data: { name, removed: true },
          text: chalk.green(`Context ${name} removed.`),
        };
      })
    );

  program
    .command('tls')
    .description("This machine's daemon certificate")
    .command('fingerprint')
    .description('Print the fingerprint clients pin')
    .action(
      run.action(async (ctx: CommandContext) => {
        const fingerprint = readEndpoint(ctx.home)?.fingerprint;
        if (fingerprint === undefined) {
          throw new UsageError(
            'No certificate in use: set server.tls in config.yaml and start the daemon'
          );
        }
        return { data: { fingerprint }, text: fingerprint };
      })
    );
}
