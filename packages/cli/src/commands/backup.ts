import * as path from 'path';
import { Command } from 'commander';
import chalk from 'chalk';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import type { Backup, CheckedBackup } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { printable } from '../format';

const size = (bytes: number) =>
  bytes < 1e6
    ? `${Math.ceil(bytes / 1000)} kB`
    : `${(bytes / 1e6).toFixed(1)} MB`;

const line = (backup: Backup) =>
  `${chalk.cyan(printable(backup.name))}  ${new Date(backup.madeAt).toLocaleString()}  ${size(backup.bytes)}`;

function contents(backup: CheckedBackup): string[] {
  const { keys, projects } = backup;
  return [
    line(backup),
    `The database and ${backup.files} files of the office, by version ${printable(backup.office)}.`,
    ...(backup.usable
      ? []
      : [
          chalk.yellow(
            'It is of a newer version of the office: this one can not open it.'
          ),
        ]),
    ...(projects.length === 0
      ? []
      : [
          'Not in it: the folders of your projects.',
          ...projects.map(
            p => `  ${printable(p.name ?? 'no name')}: ${printable(p.folder)}`
          ),
        ]),
    ...(keys.length === 0
      ? []
      : [
          'Not in it: your keys. Keep them somewhere safe, such as in a password manager:',
          ...keys.map(key => `  ${printable(key)}`),
        ]),
  ];
}

async function setFolder(context: CommandContext, given: string) {
  const folder = path.resolve(given);
  const save = (confirm?: string) =>
    context.client.patchSettings({ backups: { folder } }, { confirm });
  try {
    await save();
  } catch (error) {
    if (
      !(error instanceof ApiRequestError) ||
      error.code !== 'confirmation_required'
    ) {
      throw error;
    }
    for (const { message } of error.details) context.info(printable(message));
    if (!(await context.confirm(`put backups in ${printable(folder)}`))) {
      return { data: { cancelled: true }, text: 'Nothing was changed.' };
    }
    await save(error.details.map(({ path: setting }) => setting).join(','));
  }
  return {
    data: { folder },
    text: [
      chalk.green(`Backups go to ${printable(folder)}`),
      'Make one with: ai-office backup make',
    ],
  };
}

export function registerBackupCommands(program: Command, run: Runner) {
  const backup = program
    .command('backup')
    .description('Copies of the office, to restore it from');

  backup
    .command('folder')
    .description('Show or choose the folder for backups')
    .argument(
      '[folder]',
      "A folder on the office's computer that is there already, such as one on another disk"
    )
    .option('--off', 'Use none; the backups you have stay where they are')
    .action(
      run.action(
        async (
          context: CommandContext,
          given: string | undefined,
          { off }: { off?: boolean }
        ) => {
          if (off === true) {
            if (given !== undefined) {
              throw new UsageError('Give a folder or --off, not both');
            }
            await context.client.patchSettings({ backups: { folder: null } });
            return {
              data: { folder: null },
              text: chalk.green('The office has no folder for backups now.'),
            };
          }
          if (given !== undefined) return setFolder(context, given);
          const { settings } = await context.client.getSettings();
          const folder = settings.backups.folder ?? null;
          return {
            data: { folder },
            text:
              folder === null
                ? 'No folder is set. Choose one with: ai-office backup folder <folder>'
                : printable(folder),
          };
        }
      )
    );

  backup
    .command('make')
    .description('Make a backup now, while the office runs, and check it')
    .action(
      run.action(async (context: CommandContext) => {
        const data = await context.client.postBackups();
        return {
          data,
          text: [chalk.green('Made and checked:'), ...contents(data)],
        };
      })
    );

  backup
    .command('list')
    .description('List the backups, newest first')
    .action(
      run.action(async (context: CommandContext) => {
        const data = await context.client.getBackups();
        return {
          data,
          text:
            data.items.length > 0
              ? data.items.map(line)
              : data.folder === undefined
                ? 'No folder is set for backups. Choose one with: ai-office backup folder <folder>'
                : `No backups in ${printable(data.folder)}. Make one with: ai-office backup make`,
        };
      })
    );

  backup
    .command('check')
    .description('Read a backup whole, and say what is in it')
    .argument('<backup>', 'Its name: see ai-office backup list')
    .action(
      run.action(async (context: CommandContext, name: string) => {
        const data = await context.client.postBackupsCheck({ name });
        return { data, text: [chalk.green('It is whole:'), ...contents(data)] };
      })
    );
}
