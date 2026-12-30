import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, Token } from '../api/client';
import { Scope, SCOPES } from '@svanschooten/ai-office-core/auth';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

const UNITS: Record<string, number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 7 * 86_400_000,
};

/** When a token that lasts `duration` (e.g. `30d`) expires. */
export function expiryOf(duration: string, now: number = Date.now()): string {
  const [, amount, unit] = /^([1-9]\d{0,5})([mhdw])$/.exec(duration) ?? [];
  if (amount === undefined || unit === undefined) {
    throw new UsageError(
      `Invalid duration "${duration}": use a number and m, h, d or w, e.g. 30d`
    );
  }
  return new Date(now + Number(amount) * UNITS[unit]!).toISOString();
}

/** One line per token. */
function describeToken(token: Token, now = Date.now()): string {
  const state =
    token.revokedAt !== undefined
      ? chalk.red('revoked')
      : token.expiresAt !== undefined && Date.parse(token.expiresAt) <= now
        ? chalk.red('expired')
        : token.expiresAt !== undefined
          ? chalk.green(`expires ${token.expiresAt.slice(0, 10)}`)
          : chalk.green('active');
  const used = token.lastUsedAt?.slice(0, 10) ?? 'never';
  const limit =
    token.projects === undefined
      ? ''
      : `  projects ${token.projects.join(',')}`;
  return `${token.id}  ${token.name}  [${token.scopes.join(',')}]  ${state}  last used ${used}${limit}`;
}

const listOf = (value: string) => value.split(',').map(v => v.trim());

export function registerTokenCommands(program: Command, run: Runner) {
  const token = program
    .command('token')
    .description('Manage API access tokens');

  token
    .command('create')
    .description('Create a token; it is shown once')
    .requiredOption('-n, --name <name>', 'What the token is for')
    .requiredOption(
      '-s, --scopes <list>',
      `Comma-separated: ${SCOPES.join(', ')}. None includes another; admin can make tokens of any scope`
    )
    .option('-e, --expires <duration>', 'How long it works, e.g. 30d')
    .option('--projects <list>', 'Comma-separated: only these projects')
    .action(
      run.action(
        async (
          context: CommandContext,
          options: {
            name: string;
            scopes: string;
            expires?: string;
            projects?: string;
          }
        ) => {
          const created = await context.client.postTokens({
            name: options.name,
            scopes: listOf(options.scopes) as Scope[],
            projects:
              options.projects === undefined
                ? undefined
                : listOf(options.projects),
            expiresAt:
              options.expires === undefined
                ? undefined
                : expiryOf(options.expires),
          });
          // Only the token on stdout, so it can be piped into a file
          if (!context.json) {
            context.notice(
              `Token ${created.name} (${created.id}). Keep it safe: it is not shown again.`
            );
          }
          return { data: created, text: created.token };
        }
      )
    );

  token
    .command('list')
    .description('List tokens')
    .action(
      run.action(async (context: CommandContext) => {
        const tokens = await allPages(q => context.client.getTokens(q));
        return { data: tokens, text: tokens.map(t => describeToken(t)) };
      })
    );

  token
    .command('revoke <id>')
    .description('Revoke a token; it stops working at once')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const tokens = await allPages(q => context.client.getTokens(q));
        const found = tokens.find(t => t.id === id);
        if (found === undefined) throw new NotFoundError('Token', id);
        context.print(describeToken(found));
        if (found.bootstrap) {
          context.print(
            chalk.yellow(
              "The CLI on the office's own machine uses it: to get in again there, delete ~/.ai-office/credentials and restart the office."
            )
          );
        }
        return context.ifConfirmed(`revoke token ${found.name}`, async () => ({
          data: await context.client.deleteTokensById(id),
          text: chalk.green(`Token ${id} revoked.`),
        }));
      })
    );
}
