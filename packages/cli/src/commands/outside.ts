/** `--connection` and `--web`, for what starts with something from outside. */
import type { Command } from 'commander';
import type { ConnectionGrant } from '@svanschooten/ai-office-core/connections';
import { UsageError } from '../errors';

export interface OutsideOptions {
  /** False for none. */
  connection?: string[] | false | undefined;
  web?: boolean | undefined;
}

/** `github`, or `github=researcher,writer` for some positions. */
export function grantOf(typed: string): ConnectionGrant {
  const [connection = '', ...rest] = typed.trim().split('=');
  if (rest.length === 0 && connection !== '') return { connection };
  const positions = rest
    .join('=')
    .split(',')
    .map(p => p.trim())
    .filter(p => p !== '');
  if (connection === '' || positions.length === 0) {
    throw new UsageError(
      `"${typed}" is no connection. Give its name, or with who gets it: github=researcher,writer`
    );
  }
  return { connection, positions };
}

export const outsideOf = ({ connection, web }: OutsideOptions) => ({
  connections: connection === false ? [] : connection?.map(grantOf),
  web,
});

export const describeGrants = (grants: readonly ConnectionGrant[]) =>
  grants
    .map(
      c =>
        `${c.connection} (${c.positions === undefined ? 'all workers' : c.positions.join(', ')})`
    )
    .join('; ');

/** Lines on what it has from outside, where that isn't the usual. */
export const describeOutside = ({
  connections = [],
  web,
}: {
  connections?: readonly ConnectionGrant[] | undefined;
  web?: boolean | undefined;
}): string[] => [
  ...(connections.length === 0
    ? []
    : [`Connections: ${describeGrants(connections)}`]),
  ...(web === false ? ['Its workers have no web'] : []),
];

export const withOutside = (command: Command) =>
  command
    .option(
      '--connection <name>',
      'Let its workers read from a connection, and send what they read to their models; more than once for more. For some positions only: github=researcher,writer',
      (name: string, others: string[] | false | undefined) => [
        ...(others === undefined || others === false ? [] : others),
        name,
      ]
    )
    .option('--no-connection', 'Without connections')
    .option('--web', 'Let its workers use the web (default)')
    .option('--no-web', 'Keep its workers off the web, also in a sandbox');
