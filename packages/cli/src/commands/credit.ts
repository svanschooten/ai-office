/** `backend credit`: what is left at the providers. */
import { Command } from 'commander';
import chalk from 'chalk';
import { setTimeout as wait } from 'timers/promises';
import { allPages, BackendCredit } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';

type Amount = NonNullable<BackendCredit['amounts']>[number];

function describeAmount({ amount, unit, note }: Amount): string {
  const sum =
    unit === 'USD'
      ? `${amount < 0 ? '-' : ''}$${Math.abs(amount).toFixed(2)}`
      : `${Number(amount.toFixed(2))} ${unit}`;
  return note === undefined ? sum : `${sum} ${note}`;
}

export function describeCredit(id: string, credit: BackendCredit): string[] {
  const { state, amounts = [], read_at: readAt, problem } = credit;
  if (state === 'told') {
    const read = new Date(readAt ?? '').toLocaleString();
    return [
      `${id}: ${chalk.bold(amounts.map(describeAmount).join(', '))}, read ${read}`,
      ...(problem === undefined
        ? []
        : [chalk.yellow(`  Reading it again failed. ${problem}`)]),
    ];
  }
  if (state === 'unread') {
    return [`${id}: ${chalk.yellow(`not read. ${problem ?? ''}`.trim())}`];
  }
  return [
    `${id}: ${credit.why ?? 'not told'}`,
    ...(credit.other_key === undefined ? [] : [`  ${credit.other_key}`]),
    ...(credit.links ?? []).map(link => `  ${link.text}: ${link.url}`),
  ];
}

export function registerCreditCommand(backend: Command, run: Runner) {
  backend
    .command('credit [id]')
    .description(
      'Show what credit is left at the provider of each backend, or of one'
    )
    .option('--now', 'Read it now, also when it was read in the last 5 minutes')
    .option('-w, --watch', 'Show it again every 5 minutes, until Ctrl+C')
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string | undefined,
          options: { now?: boolean; watch?: boolean }
        ) => {
          const { client } = context;
          const ids =
            id === undefined
              ? (await allPages(query => client.getBackends(query))).map(
                  b => b.id
                )
              : [id];
          const look = async (now: boolean) => {
            const found = await Promise.all(
              ids.map(async backendId => ({
                backend: backendId,
                ...(await (now
                  ? client.postBackendsByIdCredit(backendId)
                  : client.getBackendsByIdCredit(backendId))),
              }))
            );
            return {
              data: found,
              text:
                found.length === 0
                  ? 'No backends configured.'
                  : found.flatMap(c => describeCredit(c.backend, c)),
            };
          };

          let shown = await look(options.now === true);
          if (options.watch !== true) return shown;
          const { interrupted: signal } = context;
          for (;;) {
            context.stream(shown.data, shown.text);
            const next = shown.data.flatMap(c => c.next_seconds ?? []);
            // Nothing that will change
            if (next.length === 0) return;
            await wait(Math.min(...next) * 1000, undefined, { signal }).catch(
              () => undefined
            );
            if (signal.aborted) return;
            shown = await look(false);
          }
        }
      )
    );
}
