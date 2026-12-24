import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import {
  ApiClient,
  allPages,
  GetWorkersByIdHistoryResponse,
  HistoryEntry,
  Worker,
} from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { registerChatCommand } from './chat';

export const listWorkers = (client: ApiClient) =>
  allPages(query => client.getWorkers(query));

const COMMANDS = [
  [
    'pause',
    'Stop a worker, now, until it is resumed (name or id)',
    'paused',
    (c: ApiClient, name: string) => c.postWorkersByIdPause(name),
  ],
  [
    'resume',
    'Let a paused worker work again (name or id)',
    'resumed',
    (c: ApiClient, name: string) => c.postWorkersByIdResume(name),
  ],
  [
    'terminate',
    'Stop a worker for good (name or id)',
    'terminated',
    (c: ApiClient, name: string) => c.postWorkersByIdTerminate(name),
  ],
] as const;

/** One line per worker, e.g. `Ada (coder)  waiting: capacity  worker-…`. */
function describeWorker(w: Worker): string {
  const state =
    w.status === 'waiting' && w.waitReason !== null
      ? `waiting: ${w.waitReason}`
      : (w.status ?? 'unknown');
  return `${w.name} (${w.position})  ${chalk.cyan(state)}  ${chalk.gray(w.id)}`;
}

type HistoryWorker = GetWorkersByIdHistoryResponse['worker'];

const ROLES: Record<string, string> = {
  user: 'Given',
  assistant: 'Answered',
};

/** A worker's history as markdown: one section per thread, oldest first. */
export function formatHistory(
  worker: HistoryWorker,
  entries: readonly HistoryEntry[]
): string {
  const threads = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    const thread = threads.get(entry.threadId);
    if (thread === undefined) threads.set(entry.threadId, [entry]);
    else thread.push(entry);
  }
  const lines = [
    `# ${worker.name} (${worker.position})`,
    '',
    `Worker \`${worker.id}\`, ${worker.status}: ${entries.length} entries in ${threads.size} threads.`,
  ];
  if (entries.length === 0) lines.push('', '_No history._');
  for (const [threadId, thread] of threads) {
    lines.push('', `## Thread \`${threadId}\``);
    for (const entry of thread) {
      const role = ROLES[entry.role] ?? entry.role;
      lines.push('', `### ${role} · ${entry.createdAt}`);
      const content = entry.content.trim();
      if (content !== '') lines.push('', content);
      if (entry.actions !== undefined) {
        lines.push('', ...entry.actions.map(action => `- Called ${action}`));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

export function registerWorkerCommands(program: Command, run: Runner) {
  const worker = program.command('worker').description('Manage workers');

  worker
    .command('list')
    .description('List all active workers')
    .action(
      run.action(async (context: CommandContext) => {
        const workers = await listWorkers(context.client);
        return {
          data: workers,
          text:
            workers.length === 0
              ? chalk.yellow('No active workers.')
              : workers.map(describeWorker),
        };
      })
    );

  worker
    .command('show <name>')
    .description('Show a worker and what waits in its queue (name or id)')
    .action(
      run.action(async (context: CommandContext, name: string) => {
        const found = await context.client.getWorkersById(name);
        const queue = await allPages(query =>
          context.client.getWorkersByIdQueue(found.id, query)
        );
        const facts: [string, string | undefined][] = [
          ['ID', found.id],
          ['Position', found.position],
          ['Project', found.projectId],
          ['Team', found.team],
          ['Workstream', found.workstream],
          ['Model', `${found.backend}/${found.model}`],
        ];
        return {
          data: { ...found, queue },
          text: [
            describeWorker(found),
            ...facts.flatMap(([label, value]) =>
              value === undefined ? [] : [`${label}: ${value}`]
            ),
            `Queue: ${queue.length}`,
            ...queue.map(m => `  ${m.createdAt}  ${m.type}  from ${m.sender}`),
          ],
        };
      })
    );

  registerChatCommand(worker, run);

  worker
    .command('export <name>')
    .description(
      "Write a worker's conversation history as markdown (name or id; terminated workers too)"
    )
    .option('-o, --output <file>', 'Write to a file instead of stdout')
    .action(
      run.action(
        async (
          context: CommandContext,
          name: string,
          options: { output?: string }
        ) => {
          let found: HistoryWorker | undefined;
          const entries = await allPages(async query => {
            const page = await context.client.getWorkersByIdHistory(
              name,
              query
            );
            found = page.worker;
            return page;
          });
          const markdown = formatHistory(found!, entries);
          if (options.output !== undefined) {
            const file = path.resolve(context.environment.cwd, options.output);
            fs.writeFileSync(file, markdown);
            return {
              data: { file, count: entries.length },
              text: `Wrote ${entries.length} entries to ${file}`,
            };
          }
          if (!context.json) {
            context.write(markdown);
            return undefined;
          }
          return { data: entries };
        }
      )
    );

  worker
    .command('update <name>')
    .description(
      'Move a worker to another backend or model, from its next turn on'
    )
    .option('--backend <id>', 'The backend it calls')
    .option('--model <model>', 'The model on that backend')
    .action(
      run.action(
        async (
          context: CommandContext,
          name: string,
          options: { backend?: string; model?: string }
        ) => {
          if (options.backend === undefined && options.model === undefined) {
            throw new UsageError('Give --backend, --model or both.');
          }
          const data = await context.client.patchWorkersById(name, {
            ...(options.backend === undefined
              ? {}
              : { backend: options.backend }),
            ...(options.model === undefined ? {} : { model: options.model }),
          });
          return {
            data,
            text: chalk.green(
              `Worker ${data.name} calls ${data.model} on ${data.backend} from its next turn.`
            ),
          };
        }
      )
    );

  worker
    .command('reload <name>')
    .description(
      'Move a worker to the latest version of its template at its next turn; its model stays'
    )
    .action(
      run.action(async (context: CommandContext, name: string) => {
        const data = await context.client.postWorkersByIdReload(name);
        const { id, from, to, moved } = data;
        const model = `Its model stays as it is: ai-office worker update ${name} changes it.`;
        return {
          data,
          text: !moved
            ? chalk.yellow(`Worker ${name} (${id}) is up to date (${to}).`)
            : from === to
              ? chalk.green(
                  `Worker ${name} (${id}) moves to the latest versions of its playbooks at its next turn. ${model}`
                )
              : chalk.green(
                  `Worker ${name} (${id}) moves to version ${to} at its next turn. ${model}`
                ),
        };
      })
    );

  for (const [command, description, done, act] of COMMANDS) {
    worker
      .command(`${command} <name>`)
      .description(description)
      .action(
        run.action(async (context: CommandContext, name: string) => {
          const perform = async () => {
            const data = await act(context.client, name);
            return {
              data,
              text: chalk.green(`Worker ${name} (${data.id}) ${done}.`),
            };
          };
          if (command !== 'terminate') return perform();
          const found = await context.client.getWorkersById(name);
          return context.ifConfirmed(
            `terminate ${found.name} (${found.position}) for good`,
            perform
          );
        })
      );
  }
}
