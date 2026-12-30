import { Command } from 'commander';
import chalk from 'chalk';
import type { MemoryFact } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';

const line = (fact: MemoryFact) => `${chalk.cyan(fact.id)}  ${fact.text}`;

const ID = 'The fact, such as M1: see ai-office memory list';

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
    .description('Have the office forget something; its text is not kept')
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
}
