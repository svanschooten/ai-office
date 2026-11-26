import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient, TokenSummary } from '../../api/client';
import { SCOPES } from '../../core/auth';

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
    throw new Error(
      `Invalid duration "${duration}": use a number and m, h, d or w, e.g. 30d`
    );
  }
  return new Date(now + Number(amount) * UNITS[unit]!).toISOString();
}

/** One line per token. */
export function describeToken(token: TokenSummary, now = Date.now()): string {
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

function fail(error: unknown): never {
  console.error(
    chalk.red(
      `Error: ${error instanceof Error ? error.message : String(error)}`
    )
  );
  process.exit(1);
}

export function registerTokenCommands(program: Command, client: DaemonClient) {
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
    .option('-p, --projects <list>', 'Comma-separated: only these projects')
    .action(
      async (options: {
        name: string;
        scopes: string;
        expires?: string;
        projects?: string;
      }) => {
        try {
          const created = await client.createToken({
            name: options.name,
            scopes: listOf(options.scopes),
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
          process.stderr.write(
            `Token ${created.name} (${created.id}). Keep it safe: it is not shown again.\n`
          );
          process.stdout.write(`${created.token}\n`);
        } catch (error) {
          fail(error);
        }
      }
    );

  token
    .command('list')
    .description('List tokens')
    .option('--json', 'Print the tokens as the API returns them')
    .action(async (options: { json?: boolean }) => {
      try {
        const tokens = await client.listTokens();
        if (options.json === true) {
          console.log(JSON.stringify(tokens, null, 2));
          return;
        }
        for (const t of tokens) console.log(describeToken(t));
      } catch (error) {
        fail(error);
      }
    });

  token
    .command('revoke <id>')
    .description('Revoke a token; it stops working at once')
    .action(async (id: string) => {
      try {
        await client.revokeToken(id);
        console.log(chalk.green(`Token ${id} revoked.`));
      } catch (error) {
        fail(error);
      }
    });
}
