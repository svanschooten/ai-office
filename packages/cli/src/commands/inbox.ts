import { withAttach, withAttached, type AttachOptions } from './attach';
import { Command } from 'commander';
import chalk from 'chalk';
import { allPages } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { excerpt, table } from '../format';
import { showOnChange } from '../watch';
import { NotificationWatch } from './notifications';

const WATCH = [
  '-w, --watch',
  'Show what waits, then each new item as it arrives, until Ctrl+C',
] as const;

const NOTIFY = [
  '--notify',
  'Also tell you while you look elsewhere, as set with `ai-office notifications`; goes on watching until Ctrl+C',
] as const;

interface ListOptions {
  watch?: boolean;
  notify?: boolean;
}

/** What may put something in the inbox. */
const INBOX_EVENTS =
  'message.sent,inbox.added,team.proposed,staff.requested,project.status_changed,project.paused';

/** What may also change what there is to tell: something dealt with, or a setting. */
const NOTIFY_EVENTS =
  'message.*,inbox.added,team.*,staff.*,project.*,config.updated';

/** Your inbox; with `--project`, what is about that one. */
async function loadInbox(context: CommandContext) {
  const items = await allPages(query => context.client.getInbox(query));
  const { project } = context.options;
  return project === undefined
    ? items
    : items.filter(i => i.projectId === project);
}

async function watchInbox(
  context: CommandContext,
  notifications?: NotificationWatch
) {
  const seen = new Set<string>();
  await showOnChange(
    context,
    {
      // Settings are of no project
      project:
        notifications === undefined ? context.options.project : undefined,
      types: notifications === undefined ? INBOX_EVENTS : NOTIFY_EVENTS,
    },
    async () => {
      for (const item of await loadInbox(context)) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        context.stream(
          item,
          `${chalk.gray(item.createdAt)}  ${chalk.cyan(item.senderName)}  ${item.id}\n  ${item.text.replace(/\n/g, '\n  ')}`
        );
      }
      await notifications?.look();
    }
  );
}

export function registerInboxCommands(program: Command, run: Runner) {
  const list = run.action(
    async (context: CommandContext, options: ListOptions) => {
      if (options.notify === true) {
        const notifications = new NotificationWatch(context);
        context.notice(
          'You are told of what is new, until Ctrl+C. What and how: ai-office notifications'
        );
        try {
          await watchInbox(context, notifications);
        } finally {
          notifications.close();
        }
        return undefined;
      }
      if (options.watch === true) {
        await watchInbox(context);
        return undefined;
      }
      const items = await loadInbox(context);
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
    }
  );

  const dismiss = run.action(async (context: CommandContext, id: string) => {
    const data = await context.client.postInboxByIdDismiss(id);
    return { data, text: chalk.green('Message dismissed.') };
  });

  const inbox = program
    .command('inbox')
    .description('Manage your inbox')
    .option(...WATCH)
    .option(...NOTIFY)
    .action(list);

  inbox
    .command('list')
    .description('List all items in your inbox')
    .option(...WATCH)
    .option(...NOTIFY)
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

  const replying = inbox
    .command('reply')
    .description('Answer an item')
    .argument('<id>', 'Inbox item ID')
    .argument('[text]', 'Your answer; - to read it from stdin');
  withAttach(replying).action(
    run.action(
      async (
        context: CommandContext,
        id: string,
        text: string | undefined,
        options: AttachOptions
      ) => {
        const response = await context.text(text);
        const project =
          options.attach === undefined
            ? undefined
            : (await context.client.getInboxById(id)).projectId;
        const data = await withAttached(
          context,
          options,
          { for: 'answer', project },
          files => context.client.postInboxByIdRespond(id, { response, files })
        );
        return { data, text: chalk.green('Reply sent.') };
      }
    )
  );

  inbox
    .command('dismiss')
    .description('Dismiss an inbox item')
    .argument('<id>', 'Inbox item ID')
    .action(dismiss);
}
