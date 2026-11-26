import { Command } from 'commander';
import chalk from 'chalk';
import { X509Certificate } from 'crypto';
import * as fs from 'fs';
import { selfSignedFiles } from '../../api/tls';
import { ContextStore, LOCAL_CONTEXT } from '../../core/contexts';
import { getAIOfficeHome } from '../../core/paths';
import { loadOfficeConfig } from '../../config';

function run(action: () => void): void {
  try {
    action();
  } catch (error) {
    console.error(
      chalk.red(
        `Error: ${error instanceof Error ? error.message : String(error)}`
      )
    );
    process.exit(1);
  }
}

const LOOPBACK_URL = /^http:\/\/(localhost|127\.[\d.]+|\[::1\])[:/]/;

export function registerContextCommands(
  program: Command,
  home: string = getAIOfficeHome()
) {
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
    .option(
      '--fingerprint <sha256>',
      'Pin its certificate, e.g. a self-signed one'
    )
    .option('--use', 'Talk to it from now on')
    .action(
      (
        name: string,
        options: {
          url: string;
          token?: string;
          fingerprint?: string;
          use?: boolean;
        }
      ) => {
        run(() => {
          const store = new ContextStore(home);
          const fromEnv = process.env['AI_OFFICE_TOKEN'];
          const token = options.token ?? (fromEnv === '' ? undefined : fromEnv);
          const use = store.add(
            name,
            { url: options.url, token, fingerprint: options.fingerprint },
            options.use === true
          );
          console.log(chalk.green(`Context ${name} saved.`));
          if (use) console.log(`The CLI now talks to ${options.url}.`);
          if (
            options.url.startsWith('http://') &&
            !LOOPBACK_URL.test(`${options.url}/`)
          ) {
            console.log(
              chalk.yellow(
                'Warning: plain HTTP sends your token unencrypted. Use https.'
              )
            );
          }
          if (token === undefined) {
            console.log(
              chalk.yellow('No token: the daemon will refuse most commands.')
            );
          }
        });
      }
    );

  context
    .command('list')
    .description('List the contexts; * marks the one in use')
    .action(() => {
      run(() => {
        const { current, contexts } = new ContextStore(home).read();
        const mark = (used: boolean) => (used ? '*' : ' ');
        console.log(
          `${mark(current === undefined)} ${LOCAL_CONTEXT}  this machine's daemon`
        );
        for (const [name, { url, fingerprint }] of Object.entries(contexts)) {
          const pinned = fingerprint === undefined ? '' : '  (pinned)';
          console.log(`${mark(current === name)} ${name}  ${url}${pinned}`);
        }
      });
    });

  context
    .command('use <name>')
    .description(`Talk to this daemon; "${LOCAL_CONTEXT}" for this machine's`)
    .action((name: string) => {
      run(() => {
        new ContextStore(home).use(name);
        console.log(chalk.green(`Using context ${name}.`));
      });
    });

  context
    .command('remove <name>')
    .description('Forget a context')
    .action((name: string) => {
      run(() => {
        new ContextStore(home).remove(name);
        console.log(chalk.green(`Context ${name} removed.`));
      });
    });

  program
    .command('tls')
    .description("This machine's daemon certificate")
    .command('fingerprint')
    .description('Print the fingerprint clients pin')
    .action(() => {
      run(() => {
        const { tls } = loadOfficeConfig({ home, initialize: false }).server;
        if (tls === undefined) {
          throw new Error('TLS is not configured (server.tls in config.yaml)');
        }
        const file =
          tls === 'self-signed' ? selfSignedFiles(home).cert : tls.cert;
        if (!fs.existsSync(file)) {
          throw new Error(`No certificate yet at ${file}: start the daemon`);
        }
        console.log(new X509Certificate(fs.readFileSync(file)).fingerprint256);
      });
    });
}
