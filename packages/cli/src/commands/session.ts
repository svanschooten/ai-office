/** The browsers that are signed in to the web UI. */
import { Command } from 'commander';
import chalk from 'chalk';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import { Runner } from '../action';
import { allPages, BrowserSession } from '../api/client';
import { CommandContext } from '../context';

/** One line per session. */
function describeSession(session: BrowserSession): string {
  const at = (time: string) => new Date(time).toLocaleString();
  return [
    session.id,
    session.browser,
    `token ${session.token}`,
    ...(session.onComputer ? ["on the office's computer"] : []),
    `since ${at(session.createdAt)}`,
    `last used ${at(session.lastUsedAt)}`,
    `${session.remembered ? 'remembered until' : 'until'} ${at(session.expiresAt)}`,
  ].join('  ');
}

export function registerSessionCommands(program: Command, run: Runner) {
  const session = program
    .command('session')
    .description('See and end browser sessions of the web UI');

  session
    .command('list')
    .description('List the browsers that are signed in')
    .action(
      run.action(async (context: CommandContext) => {
        const sessions = await allPages(q => context.client.getAuthSessions(q));
        return {
          data: sessions,
          text:
            sessions.length === 0
              ? 'No browser is signed in.'
              : sessions.map(describeSession),
        };
      })
    );

  session
    .command('end <id>')
    .description('Sign a browser out; its token keeps working')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const sessions = await allPages(q => context.client.getAuthSessions(q));
        const found = sessions.find(s => s.id === id);
        if (found === undefined) throw new NotFoundError('Session', id);
        context.print(describeSession(found));
        return context.ifConfirmed(`sign ${found.browser} out`, async () => ({
          data: await context.client.deleteAuthSessionsById(id),
          text: chalk.green(`Session ${id} ended.`),
        }));
      })
    );
}
