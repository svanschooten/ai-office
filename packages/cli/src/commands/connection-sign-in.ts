/** Connections that sign in with Google, from the terminal. */
import { Command } from 'commander';
import chalk from 'chalk';
import type {
  McpConnection as Connection,
  SignIn,
} from '@svanschooten/ai-office-contract';
import { CONNECTION_SERVICES } from '@svanschooten/ai-office-core/connections';
import type { Outcome, Runner } from '../action';
import type { CommandContext } from '../context';
import { UsageError } from '../errors';
import { printable } from '../format';

export interface SignInOptions {
  clientId?: string;
  clientSecret?: string;
  sending?: boolean;
  /** False with `--no-wait`. */
  wait?: boolean;
}

/** The tools that say they read, to turn on together. */
export const readers = ({ tools }: Connection) =>
  tools.filter(
    t => t.claim === 'reads' && t.state !== 'gone' && t.state !== 'on'
  );

export function addedText(data: Connection): string[] {
  return [
    chalk.green(
      `Added ${data.id}: ${data.tools.length} tools, all off. ${readers(data).length} of them say they only read.`
    ),
    `Look at them with: ai-office connection show ${data.id}`,
    `Turn on what you want with: ai-office connection allow ${data.id} <tool>...`,
    'Then give it to a project with: ai-office connection give <project> ' +
      data.id,
  ];
}

/** How often it asks whether the sign-in is done. */
const POLL_MS = 1000;

export const signInOptions = (command: Command) =>
  command
    .option('--client-id <id>', 'Google: the ID of your own client')
    .option(
      '--client-secret <secret>',
      'Google: its secret; - reads it from stdin, which keeps it out of your shell history'
    )
    .option(
      '--sending',
      'For github, gmail and google-calendar: also with what sends and changes'
    )
    .option('--no-wait', "Google: show the address and don't wait");

const steps = (name: string, url: string) => [
  `To connect ${name} you need a Google client of your own. It is free, and only for your own account. Once, for both Gmail and Google Calendar:`,
  `  1. Open ${url}`,
  '  2. Choose or create a project, and give the client a name, such as AI Office.',
  '     Leave "Desktop app" and "Use this client for an AI-powered agent" as they are.',
  '  3. Agree and press Continue. Google shows a client ID and a secret.',
  '',
];

/** The client the user gives; nothing when the office has one. */
async function clientOf(
  context: CommandContext,
  name: string,
  url: string,
  known: boolean,
  options: SignInOptions
) {
  let { clientId: id, clientSecret: secret } = options;
  if (id === undefined && secret === undefined) {
    if (known) return {};
    for (const line of steps(name, url)) context.notice(line);
    const { askLine, askSecret } = context.environment.io;
    if (askLine === undefined || askSecret === undefined || context.json) {
      throw new UsageError(
        'Give your Google client with --client-id <id> --client-secret -'
      );
    }
    id = await askLine('Client ID: ');
    secret = await askSecret('Client secret (not shown): ');
  }
  if (id === undefined || secret === undefined) {
    throw new UsageError('Give both --client-id and --client-secret');
  }
  return {
    client_id: id.trim(),
    client_secret: (await context.text(secret)).trim(),
  };
}

const pause = (signal: AbortSignal) =>
  new Promise<void>(done => {
    const timer = setTimeout(done, POLL_MS);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        done();
      },
      { once: true }
    );
  });

/** Until the browser is done, or an address that is pasted finishes it. */
async function waitFor(context: CommandContext, id: string): Promise<SignIn> {
  const { client, interrupted, environment } = context;
  const lines = context.json ? undefined : environment.io.lines?.();
  if (lines !== undefined) {
    void (async () => {
      for await (const line of lines) {
        if (line.trim() === '') continue;
        try {
          await client.postConnectionsSignInByIdFinish(id, {
            address: line.trim(),
          });
        } catch (error) {
          context.notice(printable((error as Error).message));
        }
      }
    })().catch(() => undefined);
  }
  try {
    for (;;) {
      const sign = await client.getConnectionsSignInById(id);
      if (sign.state !== 'waiting') return sign;
      await pause(interrupted);
      if (interrupted.aborted || lines?.interrupted?.() === true) {
        throw new Error('Stopped waiting. Nothing was connected.');
      }
    }
  } finally {
    lines?.close();
  }
}

async function finished(
  context: CommandContext,
  sign: SignIn,
  again: boolean
): Promise<Outcome> {
  if (sign.state !== 'done') {
    throw new Error(sign.problem ?? 'The sign-in is not finished yet');
  }
  const data = await context.client.getConnectionsById(sign.id);
  return {
    data,
    text: [
      ...(sign.missing === undefined
        ? []
        : [
            chalk.yellow(
              `You did not allow it to: ${sign.missing.join(', ')}. To change that: ai-office connection sign-in ${sign.id}, and leave the boxes ticked.`
            ),
          ]),
      ...(again
        ? [chalk.green(`${sign.id} is signed in with Google again.`)]
        : addedText(data)),
    ],
  };
}

async function signIn(
  context: CommandContext,
  id: string,
  service: 'gmail' | 'google-calendar' | undefined,
  options: SignInOptions
): Promise<Outcome> {
  const { services } = await context.client.getConnectionServices();
  const kept = services.find(s => s.id === (service ?? id));
  const google = CONNECTION_SERVICES[service ?? 'gmail'];
  const client = await clientOf(
    context,
    service === undefined ? 'Google' : google.name,
    google.keysUrl,
    // To sign in again the connection's own will do
    service === undefined || kept?.client_set === true,
    options
  );
  const { address } = await context.client.postConnectionsSignIn({
    id,
    service,
    sending: options.sending,
    ...client,
  });
  const elsewhere = `If that page doesn't load, because the browser is on another computer, copy its address from the top of the browser and`;
  if (options.wait === false) {
    return {
      data: { id, address },
      text: [
        'Open this address, and sign in within 10 minutes:',
        address,
        `${elsewhere} run: ai-office connection sign-in ${id} --address "<address>"`,
      ],
    };
  }
  context.notice('Open this address, and sign in with Google:');
  context.notice(address);
  context.notice(
    "Google may warn that it hasn't verified the app. It is your own client: press Advanced, then Go to it."
  );
  context.notice(`${elsewhere} paste it here.`);
  return finished(context, await waitFor(context, id), service === undefined);
}

export function addSignedIn(
  context: CommandContext,
  id: string,
  options: SignInOptions
): Promise<Outcome> {
  return signIn(context, id, id as 'gmail' | 'google-calendar', options);
}

export function registerSignInCommands(connection: Command, run: Runner) {
  signInOptions(
    connection
      .command('sign-in')
      .description('Sign in with Google again; its tools and projects stay')
      .argument('<name>', 'The connection')
      .option(
        '--address <address>',
        "Finish with the address of the page that didn't load"
      )
  ).action(
    run.action(
      async (
        context: CommandContext,
        id: string,
        options: SignInOptions & { address?: string }
      ) => {
        if (options.address === undefined) {
          return signIn(context, id, undefined, options);
        }
        const sign = await context.client.postConnectionsSignInByIdFinish(id, {
          address: options.address,
        });
        const data = await context.client.getConnectionsById(id);
        return finished(
          context,
          sign,
          data.tools.some(t => t.state !== 'new')
        );
      }
    )
  );

  connection
    .command('forget-google')
    .description('Forget your Google client; connections that are there go on')
    .action(
      run.action((context: CommandContext) =>
        context.ifConfirmed('forget your Google client', async () => ({
          data: await context.client.deleteGoogleClient(),
          text: chalk.green('Forgot your Google client.'),
        }))
      )
    );
}
