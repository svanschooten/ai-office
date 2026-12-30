import { Command, Option } from 'commander';
import chalk from 'chalk';
import type {
  FileChanges,
  RestorePreview,
  SavePoint,
} from '@svanschooten/ai-office-contract';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { allPages } from '../api/client';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { LEFT_OUT, printable, table } from '../format';
import { desktopProof, saveDownload } from './file';

/** The most files shown before going back; `diff` shows more. */
const MAX_FILES = 40;
const MAX_STAYS = 10;

const plural = (count: number, one: string, more = `${one}s`) =>
  `${count} ${count === 1 ? one : more}`;

function why({ reason, taskId, checkpoint, restored }: SavePoint): string {
  switch (reason) {
    case 'start':
      return 'Plan approved';
    case 'task':
      return `${taskId ?? 'A task'} accepted`;
    case 'checkpoint':
      return `Checkpoint ${checkpoint ?? ''} reached`;
    case 'completed':
      return 'Project completed';
    case 'before_restore':
      return `Before going back to ${restored ?? 'another'}`;
  }
}

/** What the newest save point doesn't have, so nobody counts on it. */
function leftOutLines(points: readonly SavePoint[]): string[] {
  const last = [...points].reverse().find(p => p.error === undefined);
  if (last === undefined || last.leftOutCount === 0) return [];
  const more = last.leftOutCount - last.leftOut.length;
  return [
    '',
    `Not in ${last.id}, next to what .gitignore names:`,
    ...last.leftOut.map(l => `  ${printable(l.path)} (${LEFT_OUT[l.why]})`),
    ...(more > 0 ? [`  and ${more} more`] : []),
  ];
}

/** What a team can hide from you by naming it in a `.gitignore`. */
export function ignoredLines(
  ignored: FileChanges['ignored'],
  since: string,
  max = MAX_FILES
): string[] {
  if (ignored === undefined) return [];
  const { changed, hidden, count, atLeast } = ignored;
  const files = `${atLeast === true ? 'at least ' : ''}${plural(count, 'file')}`;
  const shown = hidden.slice(0, max);
  const more = count - shown.reduce((total, { files: n }) => total + n, 0);
  return [
    '',
    chalk.yellow(
      `Changed since ${since}: ${changed.slice(0, 5).map(printable).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}. ${count === 0 ? 'It hides no files.' : `That hides ${files} from the changes and save points:`}`
    ),
    ...shown.map(
      h =>
        `  ${printable(h.path)}${h.path.endsWith('/') ? ` (${plural(h.files, 'file')})` : ''}`
    ),
    ...(more > 0 ? [`  and ${plural(more, 'more file')}`] : []),
  ];
}

export function changeLines(changes: FileChanges, max = Infinity): string[] {
  const shown = changes.files.slice(0, max);
  const color = {
    added: chalk.green,
    changed: chalk.yellow,
    removed: chalk.red,
  };
  const lines = shown.map(f => {
    const count =
      f.added === undefined ? 'not text' : `+${f.added} -${f.removed ?? 0}`;
    return `  ${color[f.change](f.change.padEnd(7))}  ${count.padEnd(12)}  ${printable(f.path)}`;
  });
  const more = changes.count - shown.length;
  return [
    `${plural(changes.count, 'file')}, ${plural(changes.added, 'line')} added, ${changes.removed} removed`,
    ...lines,
    ...(more > 0 ? [`  and ${more} more`] : []),
  ];
}

function patchLines(patch: string): string[] {
  return patch.split('\n').map(line => {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      return chalk.green(printable(line));
    }
    if (line.startsWith('-') && !line.startsWith('---')) {
      return chalk.red(printable(line));
    }
    // A tab says nothing to a terminal but where to go on
    return line.split('\t').map(printable).join('\t');
  });
}

async function list(context: CommandContext): Promise<Outcome> {
  const projectId = await context.requireProject();
  const points = await allPages(query =>
    context.client.getProjectsByIdSavePoints(projectId, query)
  );
  if (points.length === 0) {
    return {
      data: points,
      text: 'No save points yet. The first is made when you approve the plan.',
    };
  }
  return {
    data: points,
    text: [
      ...table(
        points.map(p => ({
          ID: p.id,
          Made: p.createdAt,
          When: why(p),
          Files:
            p.error === undefined ? p.files : `failed: ${printable(p.error)}`,
        }))
      ),
      ...leftOutLines(points),
      ...ignoredLines(
        points.filter(p => p.error === undefined).at(-1)?.ignored,
        points.find(p => p.error === undefined)?.id ?? ''
      ),
    ],
  };
}

async function diff(
  context: CommandContext,
  from: string | undefined,
  to: string | undefined,
  options: { file?: string; patch?: boolean; output?: string; open?: boolean }
): Promise<Outcome> {
  if (options.open === true) {
    const projectId = await context.requireProject();
    const proof = await desktopProof(context);
    const data = await context.client.postProjectsByIdChangesEdit(projectId, {
      from,
      to,
      file: options.file,
      proof,
    });
    return {
      data,
      text: chalk.green(`Opened the changes in ${data.program}.`),
    };
  }
  if (options.output !== undefined) {
    return saveDownload(
      context,
      await context.client.getProjectsByIdChangesDownload(
        await context.requireProject(),
        { from, to, file: options.file }
      ),
      options.output
    );
  }
  const data = await context.client.getProjectsByIdChanges(
    await context.requireProject(),
    {
      from,
      to,
      file: options.file,
      patch: options.patch === true ? 'true' : undefined,
    }
  );
  const range = `${data.from} and ${data.to ?? 'now'}`;
  if (data.count === 0) {
    return {
      data,
      text: [
        `Nothing changed between ${range}.`,
        ...ignoredLines(data.ignored, data.from),
      ],
    };
  }
  if (data.patchTooLarge === true) {
    context.info(
      'The changes are too long to show as text. Choose one file with --file, or save them with --output.'
    );
  }
  return {
    data,
    text: [
      `Between ${range}: ${changeLines(data)[0]!}`,
      ...changeLines(data).slice(1),
      ...ignoredLines(data.ignored, data.from),
      ...(data.patch === undefined ? [] : ['', ...patchLines(data.patch)]),
    ],
  };
}

function previewLines({
  savePoint,
  changes,
  tasks,
  stays,
  staysCount,
  blocked,
}: RestorePreview): string[] {
  return [
    chalk.bold(
      `Back to ${savePoint.id}, of ${savePoint.createdAt} (${why(savePoint)}):`
    ),
    ...(changes.count === 0
      ? ['No file changes.']
      : changeLines(changes, MAX_FILES)),
    ...(changes.count > MAX_FILES
      ? [`See them all with: ai-office save-point diff ${savePoint.id}`]
      : []),
    ...(staysCount === 0
      ? []
      : [
          '',
          `Left out of ${savePoint.id}, so they stay as they are now:`,
          ...stays.slice(0, MAX_STAYS).map(file => `  ${printable(file)}`),
          ...(staysCount > MAX_STAYS
            ? [`  and ${staysCount - MAX_STAYS} more`]
            : []),
        ]),
    ...(tasks.length === 0
      ? []
      : [
          '',
          'Tasks that change:',
          ...tasks.map(
            t => `  ${t.id}  ${t.from} -> ${t.to}  ${printable(t.title)}`
          ),
        ]),
    ...(blocked.length === 0
      ? []
      : [
          '',
          chalk.red(
            'Not saved, and in the way of files that come back. Move them elsewhere first:'
          ),
          ...blocked.map(file => `  ${printable(file)}`),
        ]),
  ];
}

async function restore(
  context: CommandContext,
  id: string,
  options: { dryRun?: boolean }
): Promise<Outcome | void> {
  const projectId = await context.requireProject();
  const preview =
    await context.client.getProjectsByIdSavePointsBySavePointPreview(
      projectId,
      id
    );
  if (options.dryRun === true) {
    return { data: preview, text: previewLines(preview) };
  }
  const { status } = await context.client.getProjectsById(projectId);
  if (status !== 'paused') {
    throw new ConflictError(
      `The project is ${status}: only a paused project can go back. ${status === 'completed' ? 'See what changed with: ai-office save-point diff. To have the team go on: ai-office project change' : `Pause it with: ai-office project pause ${projectId}`}`
    );
  }
  for (const line of previewLines(preview)) context.info(line);
  if (preview.blocked.length > 0) {
    throw new ConflictError('Nothing was changed: files are in the way');
  }
  return context.ifConfirmed(
    `take the project's files and tasks back to ${preview.savePoint.id}, your own changes included`,
    async () => {
      const data =
        await context.client.postProjectsByIdSavePointsBySavePointRestore(
          projectId,
          preview.savePoint.id,
          { version: preview.version }
        );
      return {
        data,
        text: [
          chalk.green(
            `The project is back at ${data.savePoint.id}: ${plural(data.files, 'file')} and ${plural(data.tasks.length, 'task')} changed.`
          ),
          `To undo this: ai-office save-point restore ${data.before.id}`,
          `To go on from here: ai-office project resume ${projectId}`,
        ],
      };
    }
  );
}

export function registerSavePointCommands(program: Command, run: Runner) {
  const savePoint = program
    .command('save-point')
    .description(
      "See what changed in a project's files, and go back (--project, or this folder's)"
    );

  savePoint
    .command('list')
    .description('List the save points the office made')
    .action(run.action(list));

  savePoint
    .command('diff')
    .description('Show what changed since a save point, or between two')
    .argument('[from]', 'A save point (default: the first)')
    .argument('[to]', 'Another one (default: the files as they are now)')
    .option('--patch', 'Show the changes themselves, not only their numbers')
    .option('--file <path>', 'Only this file, by its path in the project')
    .option(
      '--output <path>',
      'Save the changes on this computer, as a patch for git apply'
    )
    .addOption(
      new Option(
        '--open',
        "Open the changes in an editor, on the office's own computer"
      ).conflicts(['patch', 'output'])
    )
    .action(run.action(diff));

  savePoint
    .command('restore')
    .description(
      'Take the files and tasks of a paused project back to a save point'
    )
    .argument('<id>', 'A save point')
    .option('--dry-run', 'Only show what would change')
    .action(run.action(restore));
}
