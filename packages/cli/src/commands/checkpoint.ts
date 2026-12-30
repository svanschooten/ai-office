import { Command, Option } from 'commander';
import chalk from 'chalk';
import type { Checkpoint } from '@svanschooten/ai-office-contract';
import {
  AIOfficeError,
  ConflictError,
  UnprocessableError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { checkpointOf } from '@svanschooten/ai-office-core/checkpoints';
import { allPages } from '../api/client';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { printable, table } from '../format';
import { changeLines, ignoredLines } from './save-point';

/** The most changed files shown; `save-point diff` shows more. */
const MAX_FILES = 40;

export const WHEN =
  'design, milestones, result, cost=<dollars>, or when it comes in your own words';

/** What the user typed for when one comes. */
export function typedCheckpoint(when: string) {
  try {
    return checkpointOf(when);
  } catch (error) {
    throw new UsageError(`${errorMessage(error)}. Say when: ${WHEN}`);
  }
}

const ids = (value: string): string[] =>
  value.split(/[\s,]+/).filter(id => id !== '');

function state({ status, after, kind }: Checkpoint): string {
  switch (status) {
    case 'proposed':
      return 'proposed with the plan';
    case 'open':
      return kind === 'cost' || kind === 'result'
        ? 'not reached'
        : 'its tasks are not named yet';
    case 'placed':
      return `after ${after.join(', ')}`;
    case 'waiting':
      return 'waits for you';
    case 'passed':
      return 'passed';
  }
}

/** Those the plan proposes, to decide on with it. */
export async function proposedLines(
  context: CommandContext,
  projectId: string
): Promise<string[]> {
  const found = await all(context, projectId);
  const line = (c: Checkpoint) =>
    `  ${c.id}  ${printable(c.text)}${c.reason === undefined ? '' : `\n      ${printable(c.reason)}`}`;
  const proposed = found.filter(c => c.status === 'proposed');
  const yours = found.filter(
    c => c.status !== 'proposed' && c.status !== 'passed'
  );
  return [
    ...(yours.length === 0
      ? []
      : [chalk.bold('Your checkpoints'), ...yours.map(line), '']),
    ...(proposed.length === 0
      ? []
      : [
          chalk.bold('Checkpoints it proposes, where the work waits for you'),
          ...proposed.map(line),
          `Approving the plan keeps them. Before that, drop one with: ai-office checkpoint drop ${proposed[0]!.id} --project ${projectId}`,
          '',
        ]),
  ];
}

const all = (context: CommandContext, projectId: string) =>
  allPages(query =>
    context.client.getProjectsByIdCheckpoints(projectId, query)
  );

/** The one named, or else the first that waits for the user. */
async function find(
  context: CommandContext,
  projectId: string,
  id: string | undefined
): Promise<Checkpoint> {
  const checkpoints = await all(context, projectId);
  const found = checkpoints.find(c =>
    id === undefined ? c.status === 'waiting' : c.id === id.toUpperCase()
  );
  if (found !== undefined) return found;
  if (id === undefined) {
    throw new ConflictError(
      'No checkpoint waits for you. See them with: ai-office checkpoint list'
    );
  }
  throw new UsageError(
    `The project has no checkpoint ${id}: it has ${checkpoints.map(c => c.id).join(', ') || 'none'}`
  );
}

async function list(context: CommandContext): Promise<Outcome> {
  const data = await all(context, await context.requireProject());
  if (data.length === 0) {
    return {
      data,
      text: 'No checkpoints: the team works until the project is completed. Add one with: ai-office checkpoint add design',
    };
  }
  return {
    data,
    text: table(
      data.map(c => ({
        ID: c.id,
        When: printable(c.text),
        State: state(c),
        'Waits for you': c.approval ? 'yes' : 'no, only tells you',
        'Holds tasks': c.holds.join(', ') || '-',
      }))
    ),
  };
}

/** What changed since the checkpoint before it, or else since the start. */
async function changesAt(
  context: CommandContext,
  { projectId, savePoint, since }: Checkpoint
) {
  const points = await allPages(query =>
    context.client.getProjectsByIdSavePoints(projectId, query)
  );
  // The office keeps so many: an old one can be gone
  const kept = (id: string | undefined) => points.find(p => p.id === id)?.id;
  if (points.every(p => p.error !== undefined)) return undefined;
  return context.client.getProjectsByIdChanges(projectId, {
    from: kept(since),
    to: kept(savePoint),
  });
}

async function describe(context: CommandContext, checkpoint: Checkpoint) {
  const { id, text, after, needs, meanwhile, holds, cancelled } = checkpoint;
  const { comesAfter, reachedAt } = checkpoint;
  const changes =
    reachedAt === undefined
      ? undefined
      : await changesAt(context, checkpoint).catch((error: unknown) => {
          // Only the files can't be shown
          if (!(error instanceof AIOfficeError)) throw error;
          context.info(`Could not see what changed: ${error.message}`);
          return undefined;
        });
  const lines = [
    chalk.bold(`${id}: ${printable(text)}`),
    `State: ${state(checkpoint)}`,
    ...(checkpoint.reason === undefined
      ? []
      : [`Proposed because: ${printable(checkpoint.reason)}`]),
    ...(after.length === 0 ? [] : [`Tasks for it: ${after.join(', ')}`]),
    ...(needs.length === 0
      ? []
      : [`Tasks that come along, as those build on them: ${needs.join(', ')}`]),
    ...(comesAfter === undefined
      ? []
      : [
          `The project manager says it comes after ${comesAfter}, and holds nothing before that`,
        ]),
    ...(cancelled.length === 0
      ? []
      : [chalk.yellow(`Cancelled of those: ${cancelled.join(', ')}`)]),
    ...(holds.length === 0 ? [] : [`Tasks that wait: ${holds.join(', ')}`]),
    ...(meanwhile.length === 0
      ? []
      : [`Tasks that may go on meanwhile: ${meanwhile.join(', ')}`]),
    ...(changes === undefined
      ? []
      : [
          '',
          `Changed between ${changes.from} and ${changes.to ?? 'now'}: ${changeLines(changes)[0]!}`,
          ...changeLines(changes, MAX_FILES).slice(1),
          ...ignoredLines(changes.ignored, changes.from),
          `See it line by line: ai-office save-point diff ${changes.from}${changes.to === undefined ? '' : ` ${changes.to}`} --patch`,
        ]),
  ];
  return { data: { ...checkpoint, changes }, lines };
}

async function show(
  context: CommandContext,
  id: string | undefined
): Promise<Outcome> {
  const found = await find(context, await context.requireProject(), id);
  const { data, lines } = await describe(context, found);
  return {
    data,
    text: [
      ...lines,
      ...(found.status === 'waiting' ? ['', ...answers(found.id)] : []),
    ],
  };
}

/** So that an answer is only taken for what was shown. */
const seen = ({ reachedAt }: Checkpoint) => ({ reachedAt });

const answers = (id: string) => [
  `Go on:            ai-office checkpoint approve ${id}`,
  `Ask for a change: ai-office checkpoint change "<what to change>" ${id}`,
  `Pause:            ai-office checkpoint stop ${id}`,
];

async function add(
  context: CommandContext,
  when: string,
  { notify }: { notify?: boolean }
): Promise<Outcome> {
  const data = await context.client.postProjectsByIdCheckpoints(
    await context.requireProject(),
    { ...typedCheckpoint(when), approval: notify !== true }
  );
  return {
    data,
    text: chalk.green(
      `Added ${data.id}: ${printable(data.text)}.${data.approval ? '' : ' It only tells you, and the work goes on.'}`
    ),
  };
}

interface EditOptions {
  text?: string;
  cost?: number;
  notify?: boolean;
  approval?: boolean;
  after?: string[];
  meanwhile?: string[];
}

async function edit(
  context: CommandContext,
  id: string,
  { text, cost, notify, approval, after, meanwhile }: EditOptions
): Promise<Outcome> {
  const changes = {
    text,
    amount: cost,
    approval: notify === true ? false : approval,
    after,
    meanwhile,
  };
  if (Object.values(changes).every(value => value === undefined)) {
    throw new UsageError('Say what to change: see --help');
  }
  const data = await context.client.patchProjectsByIdCheckpointsByCheckpoint(
    await context.requireProject(),
    id,
    changes
  );
  return {
    data,
    text: chalk.green(
      `Changed ${data.id}: ${printable(data.text)} (${state(data)}).`
    ),
  };
}

async function drop(
  context: CommandContext,
  id: string
): Promise<Outcome | void> {
  const projectId = await context.requireProject();
  const found = await find(context, projectId, id);
  return context.ifConfirmed(
    `drop checkpoint ${found.id} (${printable(found.text)}), so that nothing waits for it`,
    async () => ({
      data: await context.client.deleteProjectsByIdCheckpointsByCheckpoint(
        projectId,
        found.id
      ),
      text: chalk.green(`Dropped ${found.id}.`),
    })
  );
}

async function approve(
  context: CommandContext,
  id: string | undefined
): Promise<Outcome | void> {
  const projectId = await context.requireProject();
  const found = await find(context, projectId, id);
  if (found.status === 'waiting') {
    const { lines } = await describe(context, found);
    for (const line of lines) context.info(line);
  }
  return context.ifConfirmed(
    `approve the work at ${found.id}, so that it goes on`,
    async () => ({
      data: await context.client.postProjectsByIdCheckpointsByCheckpointApprove(
        projectId,
        found.id,
        seen(found)
      ),
      text: chalk.green(`Approved ${found.id}. The work goes on.`),
    })
  );
}

async function change(
  context: CommandContext,
  text: string,
  id: string | undefined
): Promise<Outcome> {
  const projectId = await context.requireProject();
  const found = await find(context, projectId, id);
  const said = (await context.text(text)).trim();
  if (said === '') {
    throw new UnprocessableError('Say what to change');
  }
  const data =
    await context.client.postProjectsByIdCheckpointsByCheckpointChange(
      projectId,
      found.id,
      { change: said, ...seen(found) }
    );
  return {
    data,
    text: chalk.green(
      `The team gets it, as task ${data.taskId}.${data.checkpoint.status === 'passed' ? '' : ` ${found.id} comes again once that is done.`}`
    ),
  };
}

async function stop(
  context: CommandContext,
  id: string | undefined
): Promise<Outcome> {
  const projectId = await context.requireProject();
  const found = await find(context, projectId, id);
  return {
    data: await context.client.postProjectsByIdCheckpointsByCheckpointStop(
      projectId,
      found.id,
      seen(found)
    ),
    text: chalk.green(
      `The project is paused, and ${found.id} still waits for you. Go on with: ai-office project resume ${projectId}`
    ),
  };
}

const ID = 'The checkpoint (default: the one that waits for you)';

export function registerCheckpointCommands(program: Command, run: Runner) {
  const checkpoint = program
    .command('checkpoint')
    .description(
      "Say where you want to look before the work goes on, and answer (--project, or this folder's)"
    );

  checkpoint
    .command('list')
    .description('List the checkpoints of a project')
    .action(run.action(list));

  checkpoint
    .command('show')
    .description('Show a checkpoint, with what changed since the one before it')
    .argument('[id]', ID)
    .action(run.action(show));

  checkpoint
    .command('add')
    .description('Add a checkpoint: the work behind it waits until you approve')
    .argument('<when>', WHEN)
    .option('--notify', 'Only tell you, and let the work go on')
    .action(run.action(add));

  checkpoint
    .command('edit')
    .description('Change a checkpoint, or say yourself which tasks it is for')
    .argument('<id>', 'The checkpoint')
    .option('--text <text>', 'When it comes, for one in your own words')
    .option('--cost <dollars>', 'The amount, for one of those', value => {
      const amount = Number(value);
      if (!(amount > 0)) throw new UsageError('--cost must be above 0');
      return amount;
    })
    .addOption(
      new Option('--notify', 'Only tell you, and let the work go on').conflicts(
        'approval'
      )
    )
    .option('--approval', 'Have the work wait for you')
    .option(
      '--after <tasks>',
      'The tasks that must be finished for it, such as T1,T2',
      ids
    )
    .option(
      '--meanwhile <tasks>',
      'Tasks that may go on without your answer; "" for none',
      ids
    )
    .action(run.action(edit));

  checkpoint
    .command('drop')
    .description('Drop a checkpoint, so that nothing waits for it')
    .argument('<id>', 'The checkpoint')
    .action(run.action(drop));

  checkpoint
    .command('approve')
    .description('Approve the work at a checkpoint, so that it goes on')
    .argument('[id]', ID)
    .action(run.action(approve));

  checkpoint
    .command('change')
    .description('Ask for a change at a checkpoint, and look again after it')
    .argument('<change>', 'What to change, or - to read it from stdin')
    .argument('[id]', ID)
    .action(run.action(change));

  checkpoint
    .command('stop')
    .description('Pause the project at a checkpoint, and answer it later')
    .argument('[id]', ID)
    .action(run.action(stop));
}
