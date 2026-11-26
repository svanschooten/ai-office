import { Command } from 'commander';
import chalk from 'chalk';
import { allPages } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { excerpt, table } from '../format';

export function registerInboxCommands(program: Command, run: Runner) {
  const list = run.action(async (context: CommandContext) => {
    const items = await allPages(query => context.client.getInbox(query));
    if (items.length === 0) {
      return { data: items, text: 'Your inbox is empty.' };
    }
    context.info('Read one with: ai-office inbox show <id>');
    context.info('Answer with: ai-office inbox reply <id> <text>');
    return {
      data: items,
      text: table(
        items.map(i => ({
          ID: i.id,
          From: i.senderName,
          Message: excerpt(i.text),
          Date: i.createdAt,
        }))
      ),
    };
  });

  const dismiss = run.action(async (context: CommandContext, id: string) => {
    const data = await context.client.postInboxByIdDismiss(id);
    return { data, text: chalk.green('Message dismissed.') };
  });

  const inbox = program
    .command('inbox')
    .description('Manage your inbox')
    .action(list);

  inbox
    .command('list')
    .description('List all items in your inbox')
    .action(list);

  inbox
    .command('show')
    .description('Show full details of an inbox item')
    .argument('<id>', 'Inbox item ID')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const item = await context.client.getInboxById(id);
        return {
          data: item,
          text: [
            chalk.bold(`From: ${item.senderName} (${item.senderId})`),
            `Received: ${item.createdAt}`,
            ...(item.projectId === undefined
              ? []
              : [`Project: ${item.projectId}`]),
            '',
            chalk.blue('Message:'),
            item.text,
          ],
        };
      })
    );

  inbox
    .command('reply')
    .description('Answer an item')
    .argument('<id>', 'Inbox item ID')
    .argument('[text]', 'Your answer; - or nothing to read it from stdin')
    .action(
      run.action(async (context: CommandContext, id: string, text?: string) => {
        const data = await context.client.postInboxByIdRespond(id, {
          response: await context.text(text),
        });
        return { data, text: chalk.green('Reply sent.') };
      })
    );

  inbox
    .command('dismiss')
    .description('Dismiss an inbox item')
    .argument('<id>', 'Inbox item ID')
    .action(dismiss);
}
