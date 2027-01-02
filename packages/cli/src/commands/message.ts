import { withAttach, withAttached, type AttachOptions } from './attach';
import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, Message, PostMessagesBody } from '../api/client';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { replySubject } from '@svanschooten/ai-office-core/message';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { excerpt, table } from '../format';

/** Who the user can write to. */
const RECIPIENT = /^(ceo|(project|worker|position|pm):.+)$/;
const INTENTS = ['inform', 'request', 'delegate', 'response'] as const;
type Intent = (typeof INTENTS)[number];
/** The CEO answers what it is asked, and does nothing with anything else. */
const TO_CEO: Intent = 'request';

const TO =
  'ceo, worker:<id or name>, pm:<project>, project:<id> or position:<position>@<project>';

function intentOf(value: string | undefined): Intent | undefined {
  if (value === undefined) return undefined;
  if (!(INTENTS as readonly string[]).includes(value)) {
    throw new UsageError(`--intent is one of ${INTENTS.join(', ')}`);
  }
  return value as Intent;
}

function messageLines(m: Message): string[] {
  return [
    chalk.bold(m.subject),
    `ID: ${m.id}`,
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Intent: ${m.intent}   Status: ${m.status}`,
    `Sent: ${m.createdAt}`,
    ...(m.projectId === undefined ? [] : [`Project: ${m.projectId}`]),
    ...(m.replyTo === undefined ? [] : [`Reply to: ${m.replyTo}`]),
    '',
    m.markdown,
  ];
}

async function send(
  context: CommandContext,
  attached: AttachOptions,
  body: PostMessagesBody
) {
  const { projectId } = body;
  if (attached.attach !== undefined && projectId === undefined) {
    throw new UsageError(
      '--attach goes with a message about a project: give --project'
    );
  }
  const data = await withAttached(
    context,
    attached,
    { for: 'message', project: projectId, to: body.to, intent: body.intent },
    files => context.client.postMessages({ ...body, files })
  );
  return { data, text: chalk.green(`Message sent: ${data.id}`) };
}

export function registerMessageCommands(program: Command, run: Runner) {
  const message = program
    .command('message')
    .description('Write to agents and read what was said');

  const sending = message
    .command('send')
    .description('Send a message as you (--project to keep it in one project)')
    .argument('<to>', TO)
    .argument('[text]', 'The message; - to read it from stdin')
    .option('-s, --subject <text>', 'Default: the start of the message')
    .option(
      '--intent <intent>',
      `${INTENTS.join(', ')}. Default: ${TO_CEO} to the CEO, which ignores an inform; inform to others`
    );
  withAttach(sending).action(
    run.action(
      async (
        context: CommandContext,
        to: string,
        text: string | undefined,
        options: { subject?: string; intent?: string } & AttachOptions
      ) => {
        if (!RECIPIENT.test(to)) {
          throw new UsageError(`Write to ${TO}`);
        }
        const intent =
          intentOf(options.intent) ?? (to === 'ceo' ? TO_CEO : undefined);
        const markdown = await context.text(text);
        return send(context, options, {
          to,
          markdown,
          subject: options.subject ?? excerpt(markdown, 60),
          intent,
          projectId: context.options.project,
        });
      }
    )
  );

  message
    .command('list')
    .description('List messages, oldest first (--project for one project)')
    .option('--to <address>', 'Only those sent to this address')
    .option('--from <address>', 'Only those from this address')
    .action(
      run.action(
        async (
          context: CommandContext,
          options: { to?: string; from?: string }
        ) => {
          const messages = await allPages(query =>
            context.client.getMessages({
              ...query,
              to: options.to,
              from: options.from,
              project: context.options.project,
            })
          );
          return {
            data: messages,
            text:
              messages.length === 0
                ? 'No messages.'
                : table(
                    messages.map(m => ({
                      ID: m.id,
                      From: m.from,
                      To: m.to,
                      Subject: excerpt(m.subject),
                      Status: m.status,
                      Date: m.createdAt,
                    }))
                  ),
          };
        }
      )
    );

  message
    .command('show <id>')
    .description('Show a message')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const found = await context.client.getMessagesById(id);
        return { data: found, text: messageLines(found) };
      })
    );

  const replying = message
    .command('reply')
    .description('Answer a message, in its thread')
    .argument('<id>', 'Message ID')
    .argument('[text]', 'The answer; - to read it from stdin');
  withAttach(replying).action(
    run.action(
      async (
        context: CommandContext,
        id: string,
        text: string | undefined,
        options: AttachOptions
      ) => {
        const found = await context.client.getMessagesById(id);
        // Replying to your own message follows it up
        const to = found.from === 'user' ? found.to : found.from;
        if (!RECIPIENT.test(to)) {
          throw new ConflictError(`${to} can't be written to`);
        }
        return send(context, options, {
          to,
          markdown: await context.text(text),
          subject: replySubject(found.subject),
          intent: to === 'ceo' ? TO_CEO : 'response',
          replyTo: found.id,
          projectId: found.projectId,
        });
      }
    )
  );
}
