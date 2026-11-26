/** `office watch`: the events of the office as they happen. */
import { Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import type { ApiEvent } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { followEvents } from '../follow';
import { excerpt } from '../format';

const COLORS: Record<string, (text: string) => string> = {
  project: chalk.blue,
  task: chalk.magenta,
  team: chalk.cyan,
  staff: chalk.cyan,
  worker: chalk.cyan,
  message: chalk.green,
  turn: chalk.gray,
  llm: chalk.gray,
  tool: chalk.gray,
  backend: chalk.yellow,
  budget: chalk.yellow,
};

/** What went wrong stands out, whatever it is about. */
const TROUBLE =
  /\.(failed|exceeded|unavailable|manager_lost|rejected|plan_rejected)$/;

function color(type: string): (text: string) => string {
  if (TROUBLE.test(type)) return chalk.red;
  return COLORS[type.split('.')[0]!] ?? chalk.white;
}

/** `12:00:00  task.updated  worker:…  {…}` */
export function watchLine(event: ApiEvent): string {
  const data = JSON.stringify(event.data ?? {});
  return [
    chalk.gray(new Date(event.ts).toLocaleTimeString('en-GB')),
    color(event.type)(event.type.padEnd(24)),
    event.actor,
    ...(data === '{}' ? [] : [chalk.gray(excerpt(data, 100))]),
  ].join('  ');
}

function sequence(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new InvalidArgumentError('must be a sequence number');
  }
  return n;
}

export function registerWatchCommand(office: Command, run: Runner) {
  office
    .command('watch')
    .description('Follow what happens, until Ctrl+C (--project for one)')
    .option(
      '--types <list>',
      'Comma-separated event types; `task.*` for all of one kind'
    )
    .option('--since <seq>', 'Start after this event', sequence)
    .action(
      run.action(
        async (
          context: CommandContext,
          options: { types?: string; since?: number }
        ) => {
          let told = false;
          await followEvents(
            context.client,
            {
              project: context.options.project,
              types: options.types,
              since: options.since,
            },
            event => context.stream(event, watchLine(event)),
            {
              signal: context.interrupted,
              onOpen: () => {
                if (!told) context.notice('Watching; Ctrl+C to stop.');
                told = true;
              },
              onNotice: text => context.notice(text),
            }
          );
        }
      )
    );
}
