import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';
import { getAIOfficeHome } from '../../core/paths';
import { GENESIS_HASH, type OfficeEvent } from '../../core/events';
import { OfficeDatabase } from '../../store/office-database';
import type { EventQuery, VerifyResult } from '../../store/repositories/events';

export type ExportFormat = 'jsonl' | 'yaml';

const out = (line: string) => process.stdout.write(`${line}\n`);
const err = (line: string) => process.stderr.write(`${line}\n`);

/** Events as JSON Lines (one event per line) or a YAML list. */
export function formatEvents(
  events: readonly OfficeEvent[],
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

/**
 * Open the local office.db to read the event log. It is never migrated: the
 * daemon owns the schema, and these commands only read.
 */
function openStore(): OfficeDatabase {
  return OfficeDatabase.openExisting(path.join(getAIOfficeHome(), 'office.db'));
}

export function registerEventCommands(program: Command) {
  const events = program
    .command('events')
    .description('Inspect the audit event log');

  events
    .command('verify')
    .description('Check the hash chain of the event log')
    .action(async () => {
      const store = openStore();
      try {
        const result = (await store.events.exists())
          ? await store.events.verify()
          : ({ ok: true, count: 0, head: GENESIS_HASH } as const);
        if (result.ok) {
          out(chalk.green(describeVerify(result)));
        } else {
          err(chalk.red(describeVerify(result)));
          process.exitCode = 1;
        }
      } finally {
        await store.close();
      }
    });

  events
    .command('export')
    .description('Export the event log')
    .option('-f, --format <format>', 'jsonl or yaml', 'jsonl')
    .option('--after <seq>', 'Only events after this sequence number')
    .option('--type <types...>', 'Only these event types')
    .option('--project <id>', 'Only events for this project')
    .option('-o, --output <file>', 'Write to a file instead of stdout')
    .action(
      async (options: {
        format: string;
        after?: string;
        type?: string[];
        project?: string;
        output?: string;
      }) => {
        if (options.format !== 'jsonl' && options.format !== 'yaml') {
          throw new Error(
            `Unknown format: ${options.format} (use jsonl or yaml)`
          );
        }
        const query: EventQuery = {
          after:
            options.after === undefined ? undefined : Number(options.after),
          types: options.type,
          projectId: options.project,
        };
        const store = openStore();
        try {
          const text = formatEvents(
            (await store.events.exists()) ? await store.events.list(query) : [],
            options.format
          );
          if (options.output === undefined) {
            process.stdout.write(text);
          } else {
            fs.writeFileSync(options.output, text);
          }
        } finally {
          await store.close();
        }
      }
    );
}
