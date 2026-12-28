/** `doctor`: what is wrong with the installation, if anything. */
import { execFile } from 'child_process';
import { promisify } from 'util';
import chalk from 'chalk';
import { Check, Diagnosis, UnreachableError } from '../api/client';
import { Outcome } from '../action';
import { CommandContext } from '../context';
import { daemonEntry } from '../daemon-entry';
import { EXIT } from '../errors';
import { webState } from '../web-server';

const MARKS = {
  ok: () => chalk.green('OK  '),
  warn: () => chalk.yellow('WARN'),
  fail: () => chalk.red('FAIL'),
};

const checkLine = (check: Check) =>
  `${MARKS[check.status]()} ${check.name}: ${check.message}`;

/** Have this machine's daemon program examine itself, without running. */
async function checkLocally(context: CommandContext): Promise<Diagnosis> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [daemonEntry(), '--check'],
    { env: context.environment.env, timeout: 5 * 60_000 }
  );
  return JSON.parse(stdout.trim().split('\n').at(-1)!) as Diagnosis;
}

export async function doctor(context: CommandContext): Promise<Outcome> {
  const { client } = context;
  let running = true;
  let found: Diagnosis;
  try {
    // Each backend may take as long as its own timeout
    found = await client.getOfficeDoctor({ timeoutMs: 5 * 60_000 });
  } catch (error) {
    if (!(error instanceof UnreachableError) || !client.isLocal) throw error;
    running = false;
    found = await checkLocally(context);
    found.checks.unshift({
      name: 'daemon',
      status: 'warn',
      message: 'Not running; checked without it. Start it: ai-office start',
    });
  }
  const web = client.isLocal ? await webState(context.home) : undefined;
  if (web !== undefined) {
    found.checks.push(
      web.running
        ? { name: 'web UI', status: 'ok', message: `Answers on ${web.url}` }
        : {
            name: 'web UI',
            status: 'warn',
            message: `Does not answer on ${web.url}. Start it: ai-office start --web`,
          }
    );
  }
  const failed = found.checks.some(c => c.status === 'fail');
  return {
    data: { running, ...found },
    text: found.checks.map(checkLine),
    exitCode: failed ? EXIT.usage : EXIT.ok,
  };
}
