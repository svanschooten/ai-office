/** `--connection`, `--web` and `--text`, for what starts with something from outside. */
import type { Command } from 'commander';
import type { ConnectionGrant } from '@svanschooten/ai-office-core/connections';
import {
  TEXT_RULES,
  TEXT_RULE_WORDS,
  type TextRule,
} from '@svanschooten/ai-office-core/text-rule';
import { UsageError } from '../errors';

export interface OutsideOptions {
  /** False for none. */
  connection?: string[] | false | undefined;
  web?: boolean | undefined;
  text?: string | undefined;
}

export function textRuleOf(typed: string): TextRule {
  const rule = TEXT_RULES.find(r => r === typed);
  if (rule === undefined)
    throw new UsageError('Say anywhere, private or local');
  return rule;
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

export const outsideOf = ({ connection, web, text }: OutsideOptions) => ({
  connections: connection === false ? [] : connection?.map(grantOf),
  web,
  ...(text === undefined ? {} : { textRule: textRuleOf(text) }),
});

export const describeGrants = (grants: readonly ConnectionGrant[]) =>
  grants
    .map(
      c =>
        `${c.connection} (${c.positions === undefined ? 'all workers' : c.positions.join(', ')})`
    )
    .join('; ');

export const describeTextRule = (rule: TextRule | undefined): string[] =>
  rule === undefined || rule === 'anywhere'
    ? []
    : [`Its text may go to ${TEXT_RULE_WORDS[rule]}`];

/** Lines on what it has from outside, where that isn't the usual. */
export const describeOutside = ({
  connections = [],
  web,
  textRule = 'anywhere',
}: {
  connections?: readonly ConnectionGrant[] | undefined;
  web?: boolean | undefined;
  textRule?: TextRule | undefined;
}): string[] => [
  ...(connections.length === 0
    ? []
    : [`Connections: ${describeGrants(connections)}`]),
  ...(web === false ? ['Its workers have no web'] : []),
  ...describeTextRule(textRule),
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
    .option('--no-web', 'Keep its workers off the web, also in a sandbox')
    .option(
      '--text <where>',
      "Which models may get its text: anywhere, private (local ones and those marked private) or local. Default: the office's setting"
    );
