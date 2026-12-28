/** `open`: the web UI in a browser, signed in with a link that works once. */
import { Command } from 'commander';
import chalk from 'chalk';
import { ContextStore } from '@svanschooten/ai-office-core/contexts';
import { Outcome, Runner } from '../action';
import { openBrowser } from '../browser';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { startWeb } from '../web-server';

const START_WAIT_MS = 20_000;

/** Where the web UI of the office this CLI talks to is. */
async function webUrl(context: CommandContext): Promise<string> {
  const { home, environment, options } = context;
  if (!context.client.isLocal) {
    const { env } = environment;
    const fromEnv =
      (env['AI_OFFICE_URL'] ?? env['AI_OFFICE_HOST'] ?? '') !== '';
    const store = new ContextStore(home);
    const used =
      options.context !== undefined
        ? store.get(options.context)
        : fromEnv
          ? undefined
          : store.current();
    if (used?.web_url === undefined) {
      throw new UsageError(
        'Where the web UI of this office is, is not known. Add its context again with --web <url>, or run `ai-office open` on its own machine.'
      );
    }
    return used.web_url;
  }
  const { url, already } = await startWeb(home, environment.env, START_WAIT_MS);
  if (!already) context.notice(`Started the web UI on ${url}`);
  return url;
}

/**
 * An address this machine's web UI has for others, such as Tailscale Serve
 * gives it. Not over plain HTTP: browsers keep the session from it.
 */
function otherAddress(given: string): string {
  const url = URL.canParse(given) ? new URL(given) : undefined;
  if (url?.protocol !== 'https:' || url.href !== `${url.origin}/`) {
    throw new UsageError(
      `--web takes only https://, a host and a port, not "${given}"`
    );
  }
  return url.origin;
}

/** How to reach a page that only the office's own machine can. */
function tunnel(url: string): string[] {
  const { hostname, port } = new URL(url);
  if (!/^(localhost|127\.[\d.]+|\[::1\])$/.test(hostname)) return [];
  return [
    'On another machine, make a tunnel there first and keep it open:',
    `  ssh -L ${port}:${hostname}:${port} <this machine>`,
  ];
}

async function open(
  context: CommandContext,
  options: { print?: boolean; remember?: boolean; web?: string }
): Promise<Outcome> {
  const { client, environment } = context;
  const other =
    options.web === undefined ? undefined : otherAddress(options.web);
  // Before a web UI is started that would have nothing to show
  await client.getHealth();
  // This machine's is started also for another address of it; elsewhere, the
  // address given is all there is to know
  const url =
    other !== undefined && !client.isLocal
      ? other
      : await webUrl(context).then(own => other ?? own);
  const { code, expiresIn } = await client.postAuthSignInLink({
    remember: options.remember === true,
  });
  // After the #, which browsers send to no server and so ends up in no log
  const link = `${url.replace(/\/$/, '')}/sign-in#code=${code}`;

  const opened =
    options.print !== true &&
    !context.json &&
    (await openBrowser(link, environment.env));
  if (opened) {
    return {
      data: { url, opened },
      text: [
        chalk.green(`Opened ${url} in your browser.`),
        'If nothing opened: ai-office open --print',
      ],
    };
  }
  context.notice(
    [
      `This link signs you in once, within ${expiresIn} seconds. Give it to nobody.`,
      ...tunnel(url),
    ].join('\n')
  );
  // Only the link on stdout, so it can be piped
  return { data: { url, link, expiresIn, opened }, text: link };
}

export function registerOpenCommand(program: Command, run: Runner) {
  program
    .command('open')
    .description('Open the web UI in your browser, signed in')
    .option('--print', 'Print the sign-in link instead of opening a browser')
    .option(
      '--remember',
      'Keep the browser signed in until it is unused for 30 days, a year at most'
    )
    .option(
      '--web <url>',
      'Another address of the web UI, e.g. of Tailscale Serve'
    )
    .action(run.action(open));
}
