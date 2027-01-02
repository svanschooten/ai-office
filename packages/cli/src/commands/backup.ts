import { execFile } from 'child_process';
import * as path from 'path';
import { promisify } from 'util';
import { Argument, Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import {
  UnreachableError,
  type Backup,
  type CheckedBackup,
} from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { daemonEntry } from '../daemon-entry';
import { UsageError } from '../errors';
import { printable } from '../format';
import { startThisDaemon, stopServices } from './office';

function wholeNumber(value: string): number {
  if (!/^\d{1,4}$/.test(value)) {
    throw new InvalidArgumentError('Not a whole number.');
  }
  return Number(value);
}

const size = (bytes: number) =>
  bytes < 1e6
    ? `${Math.ceil(bytes / 1000)} kB`
    : `${(bytes / 1e6).toFixed(1)} MB`;

const line = (backup: Backup) =>
  `${chalk.cyan(printable(backup.name))}  ${new Date(backup.madeAt).toLocaleString()}  ${size(backup.bytes)}${backup.own ? '' : '  of another office'}`;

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
      'The office makes one each day from now on. Make one now with: ai-office backup make',
    ],
  };
}

const PERIODS = ['days', 'weeks', 'months', 'years'] as const;

interface KeepOptions {
  days?: number;
  weeks?: number;
  months?: number;
  years?: number;
}

function kept(settings: {
  keep: string;
  last: number;
  days: number;
  weeks: number;
  months: number;
  years: number;
}): string {
  if (settings.keep === 'last') return `The last ${settings.last} are kept.`;
  if (settings.keep === 'spread') {
    return 'Kept are one for each of the last 7 days and the last 12 months, and one for each year.';
  }
  const periods = PERIODS.filter(name => settings[name] > 0).map(
    name => `${settings[name]} ${name}`
  );
  return periods.length === 0
    ? 'Only the newest is kept.'
    : `One is kept for each of the last ${periods.join(', ')}.`;
}

async function keep(
  context: CommandContext,
  rule: string | undefined,
  count: number | undefined,
  options: KeepOptions
) {
  // The flags every command takes are among them
  const numbers = Object.fromEntries(
    PERIODS.flatMap(name =>
      options[name] === undefined ? [] : [[name, options[name]]]
    )
  );
  const given = Object.keys(numbers).length > 0;
  if (given && rule !== 'custom') {
    throw new UsageError(
      '--days, --weeks, --months and --years go with custom'
    );
  }
  if ((count === undefined) === (rule === 'last')) {
    throw new UsageError(
      rule === 'last' ? 'Say how many: last 7' : 'A number goes with last only'
    );
  }
  const { settings } =
    rule === undefined
      ? await context.client.getSettings()
      : await context.client.patchSettings({
          backups: {
            keep: rule as 'spread' | 'last' | 'custom',
            ...(count === undefined ? {} : { last: count }),
            // What isn't named is not kept, whatever it was before
            ...(rule === 'custom' && given
              ? { days: 0, weeks: 0, months: 0, years: 0, ...numbers }
              : {}),
          },
        });
  const { folder: _folder, ...data } = settings.backups;
  return {
    data,
    text: [
      kept(settings.backups),
      ...(rule === undefined
        ? []
        : ['Older ones go when the next backup is made.']),
    ],
  };
}

interface Differing {
  name: string;
  only?: 'now' | 'backup';
}

interface RestorePlan {
  file: string;
  madeAt: string;
  office: string;
  risks: string[];
  host?: string;
  fresh: boolean;
  folders: PlannedFolder[];
  backends: { id: string; address: string; now?: string }[];
  privateModels: string[];
  positions: { id: string; isNew: boolean; more: string[] }[];
  otherPositions: number;
  playbooks: Differing[];
  messageTemplates: Differing[];
  workers: string[];
  memory: { gone: number; back: number; changed: number };
  connections: { id: string; address: string; tools: string[] }[];
  refused: string[];
  checksum: string;
}

interface PlannedFolder {
  name: string;
  folder: string;
  refused?: string;
}

interface Restored extends RestorePlan {
  projects: string[];
  routines: string[];
  calls: number;
  forCeo: number;
  keys: string[];
  missing: PlannedFolder[];
  ignored: string[];
  otherVariables: boolean;
  aside: string;
}

interface Undone {
  backup: string;
  restoredAt: string;
  aside?: string;
}

/** Have this machine's daemon program do it, while the office is stopped. */
async function byDaemon<T>(
  context: CommandContext,
  ...args: string[]
): Promise<T> {
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [daemonEntry(), ...args],
      { env: context.environment.env, maxBuffer: 64 * 1024 * 1024 }
    );
    return JSON.parse(stdout.trim().split('\n').at(-1)!) as T;
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim();
    throw said === undefined || said === ''
      ? error
      : new Error(printable(said.split('\n').at(-1)!));
  }
}

const listed = (title: string, items: string[]) =>
  items.length === 0
    ? []
    : [title, ...items.map(item => `  ${printable(item)}`)];

const refusedIn = (folders: PlannedFolder[]) =>
  folders.flatMap(({ name, folder, refused }) =>
    refused === undefined ? [] : [`${name}: ${folder}. ${refused}`]
  );

const REFUSED = "Folders of the backup that can't be used:";

/** So that the plan of a large office stays on one screen. */
const MAX_NAMED = 5;

const named = (title: string, names: string[]) => {
  if (names.length === 0) return [];
  const more = names.length - MAX_NAMED;
  const shown = names.slice(0, MAX_NAMED).map(printable).join(', ');
  return [`${title}: ${shown}${more > 0 ? ` and ${more} more` : ''}.`];
};

const ONLY = { now: ' (not in the backup)', backup: ' (not here now)' };
const differing = (items: Differing[] = []) =>
  items.map(({ name, only }) => `${name}${only ? ONLY[only] : ''}`);

/** What is as it was on the day of the backup, and differs from now. */
function otherwise(plan: RestorePlan): string[] {
  const { gone, back, changed } = plan.memory;
  const facts = [
    ...(gone > 0 ? [`${gone} added since would be gone`] : []),
    ...(back > 0 ? [`${back} erased since would be back`] : []),
    ...(changed > 0 ? [`${changed} would be worded as before`] : []),
  ];
  return [
    ...named('Playbooks that differ from now', differing(plan.playbooks)),
    ...named(
      'Message templates that differ from now',
      differing(plan.messageTemplates)
    ),
    ...named(
      'Workers who would get another version of their position',
      plan.workers
    ),
    ...(facts.length === 0
      ? []
      : [`Facts the office remembers of you: ${facts.join(', ')}.`]),
  ];
}

/** What to know before saying yes. */
function planned(plan: RestorePlan): string[] {
  const { fresh, risks, backends, privateModels, folders } = plan;
  const warn = (title: string, items: string[]) =>
    listed(chalk.yellow(title), items);
  return [
    ...warn(
      fresh
        ? "What its settings do that those of a new office don't:"
        : "What its settings do that those of now don't:",
      risks
    ),
    ...warn(
      fresh
        ? 'Text of your projects can go to these models:'
        : 'Models at another address than now, where text of your projects can go:',
      backends.map(
        ({ id, address, now }) =>
          `${id}: ${address}${now === undefined ? (fresh ? '' : ' (not here now)') : ` (now ${now})`}`
      )
    ),
    ...warn(
      fresh ? 'Marked as private models:' : 'Marked private, and not so now:',
      privateModels
    ),
    ...warn(
      fresh
        ? 'Positions that may do more than those that come with the office:'
        : 'Positions that may do more than now:',
      plan.positions.map(
        ({ id, isNew, more }) =>
          `${id}${isNew ? ' (new)' : ''}: ${more.join('; ')}`
      )
    ),
    ...(plan.otherPositions === 0
      ? []
      : [
          `${plan.otherPositions} other position${plan.otherPositions === 1 ? ' has' : 's have'} other instructions, and may do no more.`,
        ]),
    ...otherwise(plan),
    ...warn(
      'Connections that are new, elsewhere or with more tools on; each tool asks you first:',
      plan.connections.map(
        ({ id, address, tools }) =>
          `${id}: ${address}${tools.length === 0 ? '' : `, with ${tools.join(', ')}`}`
      )
    ),
    ...warn(
      "Folders that a new project couldn't have. A project there that is at work or proposed stays paused:",
      refusedIn(folders)
    ),
    ...listed(
      'Folders its projects work in:',
      folders
        .filter(({ refused }) => refused === undefined)
        .map(({ name, folder }) => `${name}: ${folder}`)
    ),
    ...warn(REFUSED, plan.refused),
  ];
}

const toLookAt = (restored: Restored): string[] => [
  ...listed('Keys and sign-ins to enter again:', restored.keys),
  ...listed(
    "Folders that a new project couldn't have:",
    refusedIn(restored.folders)
  ),
  ...listed(
    "Projects whose folder isn't there. Put it back, or say where it is: ai-office project move <folder> <id>",
    restored.missing.map(({ name, folder }) => `${name}: ${folder}`)
  ),
  ...listed(
    'Paused projects, which were at work or waited for you:',
    restored.projects
  ),
  ...listed('Paused routines:', restored.routines),
  ...(restored.calls === 0
    ? []
    : [
        `Closed, as they may have been sent since: ${restored.calls} requests of workers to connections`,
      ]),
  ...(restored.forCeo === 0
    ? []
    : [
        `Messages that waited for the CEO, which answers them now, also if it did so before: ${restored.forCeo}`,
      ]),
  ...listed('Not files of the office, and left out:', restored.ignored),
  ...(restored.otherVariables
    ? [
        'The backup allows other variables for keys. Yours were kept: see config/api-key-variables.txt',
      ]
    : []),
  ...(restored.host === undefined
    ? []
    : [
        chalk.yellow(
          `It listened on ${printable(restored.host)}, where other devices could reach it. Now only this computer can. To open it again: ai-office token create --name <device> --scopes read,interact,approve, then set server.host.`
        ),
      ]),
  ...listed(REFUSED, restored.refused),
  'A position that may reach your own network asks you for that again.',
  'Tools of connections ask you first again, and everyone has to sign in again.',
  `The office of before is in ${printable(restored.aside)}. It holds your keys: delete it once all is well.`,
  'To go back to it: ai-office stop, then ai-office backup restore --undo',
];

const when = (at: string) => new Date(at).toLocaleString();

async function undo(context: CommandContext) {
  return context.ifConfirmed(
    'put back the office of before the last restore, and set the one of now aside',
    async () => {
      const data = await byDaemon<Undone>(context, '--undo-restore');
      return {
        data,
        text: [
          chalk.green('The office of before the restore is back.'),
          ...(data.aside === undefined
            ? []
            : [`What was there now is in ${printable(data.aside)}`]),
          'Start it with: ai-office start',
        ],
      };
    }
  );
}

async function restore(
  context: CommandContext,
  given: string | undefined,
  options: { undo?: boolean }
) {
  if (!context.client.isLocal) {
    throw new UsageError(
      "A backup is restored on the office's own computer: run this there"
    );
  }
  if (options.undo === true) {
    if (given !== undefined) {
      throw new UsageError('Give a backup or --undo, not both');
    }
    return undo(context);
  }
  if (given === undefined) {
    throw new UsageError('Say which backup: its name, or its file');
  }
  // A name such as --undo-restore would be taken for something else
  if (given.startsWith('-')) throw new UsageError('That is not a backup');
  const plan = await byDaemon<RestorePlan>(context, '--restore-plan', given);
  context.info(
    `The backup is whole. It is of ${when(plan.madeAt)}, by version ${printable(plan.office)}. The office of now is set aside, not deleted.`
  );
  for (const line of planned(plan)) context.info(line);
  return context.ifConfirmed('restore this backup', async () => {
    const data = await byDaemon<Restored>(
      context,
      '--restore',
      given,
      plan.checksum
    );
    try {
      await startThisDaemon(context);
    } catch (error) {
      // It runs, but takes long: what is in place may be fine
      if (error instanceof UnreachableError) throw error;
      const why = (error as Error).message;
      await stopServices(context);
      await byDaemon<Undone>(context, '--undo-restore');
      throw new Error(
        `The office doesn't start with this backup, so the office of before is back. Start it with: ai-office start\n${why}`,
        { cause: error }
      );
    }
    return {
      data,
      text: [
        chalk.green(
          `Restored, and the office runs: it is as on ${when(data.madeAt)}.`
        ),
        ...toLookAt(data),
      ],
    };
  });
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
    .command('keep')
    .description('Show or choose which backups are kept')
    .addArgument(
      new Argument(
        '[rule]',
        'spread: days, then months, then years; last: the newest ones; custom: your own numbers'
      ).choices(['spread', 'last', 'custom'])
    )
    .argument('[count]', 'With last: how many', wholeNumber)
    .option(
      '--days <n>',
      'With custom: for how many days one each',
      wholeNumber
    )
    .option('--weeks <n>', 'The same for weeks', wholeNumber)
    .option('--months <n>', 'The same for months', wholeNumber)
    .option('--years <n>', 'The same for years', wholeNumber)
    .action(run.action(keep));

  backup
    .command('make')
    .description('Make a backup now, while the office runs, and check it')
    .action(
      run.action(async (context: CommandContext) => {
        const data = await context.client.postBackups();
        return {
          data,
          text: [
            chalk.green('Made and checked:'),
            ...contents(data),
            ...(data.removed.length === 0
              ? []
              : [`Removed, as not to be kept: ${data.removed.join(', ')}`]),
          ],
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

  backup
    .command('restore')
    .description('Put the office back from a backup, while it is stopped')
    .argument('[backup]', 'Its name, or its file')
    .option('--undo', 'Go back to the office of before the last restore')
    .action(run.action(restore));
}
