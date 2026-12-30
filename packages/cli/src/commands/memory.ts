import { Argument, Command } from 'commander';
import chalk from 'chalk';
import type { MemoryFact } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { printable } from '../format';

const line = (fact: MemoryFact) => `${chalk.cyan(fact.id)}  ${fact.text}`;

const ID = 'The fact, such as M1: see ai-office memory list';

const PROPOSAL = 'The proposal, such as P1: see ai-office memory proposals';

export function registerMemoryCommands(program: Command, run: Runner) {
  const memory = program
    .command('memory')
    .description('What the office remembers of you, for all your projects');

  memory
    .command('list')
    .description('List what the office remembers of you')
    .action(
      run.action(async (context: CommandContext) => {
        const data = await context.client.getMemory();
        return {
          data,
          text:
            data.items.length === 0
              ? [
                  'The office remembers nothing of you. Tell it something with: ai-office memory add "<fact>"',
                ]
              : [
                  chalk.bold(`${data.items.length} of at most ${data.max}`),
                  ...data.items.map(line),
                ],
        };
      })
    );

  memory
    .command('add')
    .description('Have the office remember something, for all your projects')
    .argument('<fact>', 'One thing, in a sentence, or - to read it from stdin')
    .action(
      run.action(async (context: CommandContext, given: string) => {
        const data = await context.client.postMemory({
          text: await context.text(given),
        });
        return {
          data,
          text: [
            chalk.green('Remembered:'),
            line(data),
            'It goes along to the models that work on your projects. Leave a project out of it with: ai-office project memory off <id>',
          ],
        };
      })
    );

  memory
    .command('edit')
    .description('Change what the office remembers')
    .argument('<id>', ID)
    .argument('<fact>', 'The new text, or - to read it from stdin')
    .action(
      run.action(async (context: CommandContext, id: string, given: string) => {
        const data = await context.client.patchMemoryById(id, {
          text: await context.text(given),
        });
        return { data, text: [chalk.green('Changed:'), line(data)] };
      })
    );

  memory
    .command('remove')
    .description('Have the office forget something, and erase its text')
    .argument('<id>', ID)
    .action(
      run.action(async (context: CommandContext, id: string) => {
        await context.client.deleteMemoryById(id);
        return {
          data: { id, removed: true },
          text: chalk.green(`Forgotten: ${id}`),
        };
      })
    );

  memory
    .command('suggest')
    .description('Say whether the office may suggest facts from what you type')
    .addArgument(new Argument('<choice>').choices(['on', 'off']))
    .action(
      run.action(async (context: CommandContext, choice: string) => {
        const propose = choice === 'on';
        await context.client.patchSettings({ memory: { propose } });
        return {
          data: { propose },
          text: propose
            ? [
                chalk.green('The office may suggest facts to remember of you.'),
                'When a project is done, a model reads what you typed for it: answers, reasons and changes. No worker gets a suggestion before you approve it: ai-office memory proposals',
              ]
            : [chalk.green('The office suggests no facts.')],
        };
      })
    );

  memory
    .command('proposals')
    .description('Facts drafted from what you typed, which wait for you')
    .action(
      run.action(async (context: CommandContext) => {
        const data = await context.client.getMemoryProposals();
        return {
          data,
          text:
            data.items.length > 0
              ? data.items.flatMap(p => [
                  `${chalk.cyan(p.id)}  ${printable(p.text)}`,
                  `    You typed: "${printable(p.said)}" (project ${p.projectId})`,
                ])
              : [
                  'Nothing waits for you.',
                  ...(data.enabled
                    ? []
                    : [
                        'The office suggests no facts. To let it: ai-office memory suggest on',
                      ]),
                ],
        };
      })
    );

  memory
    .command('approve')
    .description('Have the office remember a drafted fact')
    .argument('<id>', PROPOSAL)
    .option('--text <text>', 'Your text, instead of the drafted one')
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          { text }: { text?: string }
        ) => {
          const data = await context.client.postMemoryProposalsByIdApprove(id, {
            text,
          });
          return { data, text: [chalk.green('Remembered:'), line(data)] };
        }
      )
    );

  memory
    .command('reject')
    .description('Turn a drafted fact down, and erase its text')
    .argument('<id>', PROPOSAL)
    .action(
      run.action(async (context: CommandContext, id: string) => {
        await context.client.postMemoryProposalsByIdReject(id);
        return {
          data: { id, rejected: true },
          text: chalk.green(`Turned down: ${id}`),
        };
      })
    );
}
