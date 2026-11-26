import { Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';
import { allPages, ApiEvent, LogEntry, VerifyResult } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';
import { excerpt } from '../format';

export type ExportFormat = 'jsonl' | 'yaml';

/** Events as JSON Lines (one event per line) or a YAML list. */
export function formatEvents(
  events: readonly LogEntry[],
  format: ExportFormat
): string {
  if (format === 'yaml') {
    return events.length === 0 ? '[]\n' : YAML.stringify(events);
  }
  return events.map(event => `${JSON.stringify(event)}\n`).join('');
}

/** A one-line description of a verify result. */
export function describeVerify(result: VerifyResult): string {
  return result.ok
    ? `Event log intact: ${result.count} events, head ${result.head}`
    : `Event log broken at event ${result.seq}: ${result.reason} (${result.count} events verified before it)`;
}

function sequence(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new InvalidArgumentError('must be a sequence number');
  }
  return n;
}

function count(value: string): number {
  const n = sequence(value);
  if (n < 1 || n > 200) {
    throw new InvalidArgumentError('must be between 1 and 200');
  }
  return n;
}

/** One line per event. */
export function describeEvent(event: ApiEvent): string {
  const about = [event.project_id, event.worker_id]
    .filter(id => id !== undefined)
    .join(' ');
  return [
    String(event.seq).padStart(6),
    event.ts,
    event.type,
    event.actor,
    ...(about === '' ? [] : [about]),
    excerpt(JSON.stringify(event.data ?? {}), 80),
  ].join('  ');
}

/** Going through a long log takes a while. */
const VERIFY_TIMEOUT_MS = 10 * 60_000;

export function registerEventCommands(program: Command, run: Runner) {
  const events = program
    .command('events')
    .description('Inspect the audit event log');

  events
    .command('list')
    .description('Show the latest events (--project for one project)')
    .option('--type <types...>', 'Only these event types')
    .option('--after <seq>', 'The first events after this number', sequence)
    .option('--limit <n>', 'How many, at most 200', count, 20)
    .action(
      run.action(
        async (
          context: CommandContext,
          options: { type?: string[]; after?: number; limit: number }
        ) => {
          const { items } = await context.client.getEvents({
            project: context.options.project,
            types: options.type?.join(','),
            ...(options.after === undefined
              ? { last: options.limit }
              : { since: options.after, limit: options.limit }),
          });
          return {
            data: items,
            text: items.length === 0 ? 'No events.' : items.map(describeEvent),
          };
        }
      )
    );

  events
    .command('verify')
    .description('Check the hash chain of the event log')
    .action(
      run.action(async (context: CommandContext) => {
        const result = await context.client.getEventsVerify({
          timeoutMs: VERIFY_TIMEOUT_MS,
        });
        const line = describeVerify(result);
        return {
          data: result,
          text: result.ok ? chalk.green(line) : chalk.red(line),
          exitCode: result.ok ? EXIT.ok : EXIT.usage,
        };
      })
    );

  events
    .command('export')
    .description('Export the event log (--project for one project)')
    .option('-f, --format <format>', 'jsonl or yaml', 'jsonl')
    .option('--after <seq>', 'Only events after this number', sequence)
    .option('--type <types...>', 'Only these event types')
    .option('-o, --output <file>', 'Write to a file instead of stdout')
    .action(
      run.action(
        async (
          context: CommandContext,
          options: {
            format: string;
            after?: number;
            type?: string[];
            output?: string;
          }
        ) => {
          const { format } = options;
          if (format !== 'jsonl' && format !== 'yaml') {
            throw new UsageError(
              `Unknown format: ${format} (use jsonl or yaml)`
            );
          }
          const found = await allPages(page =>
            context.client.getEventsLog({
              ...page,
              since: options.after,
              types: options.type?.join(','),
              project: context.options.project,
            })
          );
          if (options.output !== undefined) {
            const file = path.resolve(context.environment.cwd, options.output);
            fs.writeFileSync(
              file,
              formatEvents(found, context.json ? 'jsonl' : format)
            );
            return {
              data: { file, count: found.length },
              text: `Wrote ${found.length} events to ${file}`,
            };
          }
          // As is, so that it can be piped: no line is added
          if (!context.json) {
            context.environment.io.out(formatEvents(found, format));
            return undefined;
          }
          return { data: found };
        }
      )
    );
}
