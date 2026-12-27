/** `office logs`: what the daemon wrote. */
import { Command, InvalidArgumentError } from 'commander';
import { Logs, UnreachableError } from '../api/client';
import { readLogLocation } from '@svanschooten/ai-office-core/endpoint';
import { readLog } from '@svanschooten/ai-office-core/log-files';
import { getLogsDir } from '@svanschooten/ai-office-core/paths';
import { Runner } from '../action';
import { CommandContext } from '../context';

const POLL_MS = 1000;

function count(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1000) {
    throw new InvalidArgumentError('must be between 1 and 1000');
  }
  return n;
}

/** A log line as JSON: structured ones as they are. */
function logRecord(line: string): unknown {
  try {
    const parsed = JSON.parse(line) as unknown;
    if (typeof parsed === 'object' && parsed !== null) return parsed;
  } catch {
    // A plain line
  }
  return { msg: line };
}

/**
 * The daemon's answer; the file itself when this machine's daemon is down,
 * which is when its log matters most.
 */
async function read(
  context: CommandContext,
  lines: number,
  after: string | undefined
): Promise<Logs> {
  try {
    return await context.client.getOfficeLogs({ lines, after });
  } catch (error) {
    if (!(error instanceof UnreachableError) || !context.client.isLocal) {
      throw error;
    }
    const directory = readLogLocation(context.home) ?? getLogsDir(context.home);
    return readLog(directory, { lines, after });
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

export function registerLogsCommand(office: Command, run: Runner) {
  office
    .command('logs')
    .description("Show the daemon's log")
    .option('-n, --lines <n>', 'How many of the last lines', count, 100)
    .option('-f, --follow', 'Keep showing what is written, until Ctrl+C')
    .action(
      run.action(
        async (
          context: CommandContext,
          options: { lines: number; follow?: boolean }
        ) => {
          const show = ({ lines }: Logs) => {
            for (const line of lines) context.stream(logRecord(line), line);
          };
          let found = await read(context, options.lines, undefined);
          show(found);
          if (options.follow !== true) return;
          const { interrupted } = context;
          while (!interrupted.aborted) {
            await sleep(POLL_MS, interrupted);
            if (interrupted.aborted) break;
            try {
              found = await read(context, 1000, found.cursor);
              show(found);
            } catch (error) {
              // A daemon that restarts, or a network that blinks
              if (!(error instanceof UnreachableError)) throw error;
              context.notice(error.message);
            }
          }
        }
      )
    );
}
