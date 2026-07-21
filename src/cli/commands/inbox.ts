import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../../daemon/client';

async function listInbox(client: DaemonClient) {
  try {
    const items = await client.listInbox();
    if (items.length === 0) {
      console.log('Your inbox is empty.');
    } else {
      console.log(chalk.bold('\n--- Inbox ---'));
      console.table(
        items.map(i => ({
          ID: i.id,
          From: i.senderName,
          Message:
            i.text.length > 50 ? i.text.substring(0, 47) + '...' : i.text,
          Date: i.createdAt,
        }))
      );
      console.log(`Use "ai-office inbox show <id>" to see full message.`);
      console.log(`Use "ai-office respond <id> <text>" to reply.`);
      console.log(`Use "ai-office dismiss <id>" to dismiss.\n`);
    }
  } catch (error) {
    console.error(
      chalk.red(
        `Error: ${error instanceof Error ? error.message : String(error)}`
      )
    );
    process.exit(1);
  }
}

export function registerInboxCommands(program: Command, client: DaemonClient) {
  const inbox = program
    .command('inbox')
    .description('Manage your inbox')
    .action(async () => {
      await listInbox(client);
    });

  inbox
    .command('list')
    .description('List all items in your inbox')
    .action(async () => {
      await listInbox(client);
    });

  inbox
    .command('show')
    .description('Show full details of an inbox item')
    .argument('<messageId>', 'Message ID')
    .action(async messageId => {
      try {
        const items = await client.listInbox();
        const item = items.find(i => i.id === messageId);
        if (!item) {
          console.error(chalk.red(`Message ${messageId} not found.`));
          process.exit(1);
        }
        console.log(
          chalk.bold(`\nFrom: ${item.senderName} (${item.senderId})`)
        );
        console.log(`Received: ${item.createdAt}`);
        if (item.projectId) console.log(`Project: ${item.projectId}`);
        console.log(chalk.blue('\nMessage:'));
        console.log(item.text);
        console.log('');
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  inbox
    .command('dismiss')
    .description('Dismiss an inbox item')
    .argument('<messageId>', 'Message ID')
    .action(async messageId => {
      try {
        await client.dismissInboxItem(messageId);
        console.log(chalk.green('Message dismissed.'));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  program
    .command('respond')
    .description('Respond to a message')
    .argument('<messageId>', 'Message ID')
    .argument('<response>', 'Your response')
    .action(async (messageId, response) => {
      try {
        await client.respondToInbox(messageId, response);
        console.log(chalk.green('Response sent.'));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  program
    .command('dismiss')
    .description('Dismiss an inbox message')
    .argument('<messageId>', 'Message ID')
    .action(async messageId => {
      try {
        await client.dismissInboxItem(messageId);
        console.log(chalk.green('Message dismissed.'));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });
}
