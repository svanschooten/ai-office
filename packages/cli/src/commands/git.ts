import { Argument, Command } from 'commander';
import chalk from 'chalk';
import type { CommitPreview, ProjectCommit } from '../api/client';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { LEFT_OUT, printable, table } from '../format';

/** The most files shown before a commit; `--json` has more. */
const MAX_FILES = 40;

const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;
const short = (commit: string) => commit.slice(0, 10);

const MARK = { added: '+', changed: '~', removed: '-' } as const;

function previewLines(preview: CommitPreview): string[] {
  const shown = preview.files.slice(0, MAX_FILES);
  const yours = preview.files.filter(file => file.yours === true);
  return [
    chalk.bold(
      `${files(preview.count)} on the branch ${printable(preview.branch)}, ${
        preview.isNew
          ? preview.onto === undefined
            ? 'the first commit of the repository'
            : `a new one from ${short(preview.onto)}`
          : `on top of ${short(preview.onto ?? '')}`
      }`
    ),
    ...shown.map(
      file =>
        `  ${MARK[file.change]} ${printable(file.path)}${file.yours === true ? chalk.yellow('  has work of your own too') : ''}`
    ),
    ...(preview.count > shown.length
      ? [`  and ${preview.count - shown.length} more`]
      : []),
    ...(yours.length === 0
      ? []
      : [
          chalk.yellow(
            'Those marked were not as in your last commit when the project began. Leave them out by naming the others with --file.'
          ),
        ]),
    ...(preview.leftOut.length === 0
      ? []
      : [
          '',
          'Not in it:',
          ...preview.leftOut.map(
            l => `  ${printable(l.path)} (${LEFT_OUT[l.why]})`
          ),
        ]),
    ...(preview.working
      ? ['', chalk.yellow('The team is still at work: files may be half done.')]
      : []),
    ...(preview.hooks
      ? ['', 'Your repository has hooks. The office runs none of them.']
      : []),
    '',
    `By ${printable(preview.author)}:`,
    '',
    ...preview.message.split('\n').map(line => `  ${printable(line)}`),
    '',
  ];
}

interface CommitOptions {
  branch?: string;
  file?: string[];
  message?: string;
  dryRun?: boolean;
}

async function commit(
  context: CommandContext,
  options: CommitOptions
): Promise<Outcome> {
  const projectId = await context.requireProject();
  const choice = { branch: options.branch, files: options.file };
  const found = await context.client.postProjectsByIdCommitsPreview(
    projectId,
    choice
  );
  const message =
    options.message === undefined
      ? found.message
      : await context.text(options.message);
  const preview = { ...found, message };
  if (options.dryRun === true) {
    return { data: preview, text: previewLines(preview) };
  }
  for (const line of previewLines(preview)) context.info(line);
  return context.ifConfirmed(
    `commit this to ${preview.branch} in your own git`,
    async () => {
      const data = await context.client.postProjectsByIdCommits(projectId, {
        // As shown, also when the next choice would be another
        branch: preview.branch,
        files: options.file,
        message,
        version: preview.version,
      });
      return {
        data,
        text: [
          chalk.green(
            `Committed as ${short(data.commit)} (${data.id}) on ${printable(data.branch)}. Your own branch and files are as they were.`
          ),
          `Look at it with: git show ${short(data.commit)}`,
          'Push it with: ai-office git push',
        ],
      };
    }
  );
}

async function push(
  context: CommandContext,
  id: string | undefined,
  options: { remote?: string }
): Promise<Outcome> {
  const projectId = await context.requireProject();
  const { commit: made, remotes } =
    await context.client.getProjectsByIdCommitsPush(projectId, { commit: id });
  const to =
    remotes.find(({ name }) => name === (options.remote ?? 'origin')) ??
    (options.remote === undefined && remotes.length === 1
      ? remotes[0]
      : undefined);
  if (to === undefined) {
    throw new UsageError(
      `Say where to with --remote: ${remotes.map(({ name }) => name).join(', ')}`
    );
  }
  const { count, commits } = to.along;
  if (count > 0) {
    context.info(
      chalk.yellow(
        `${count === 1 ? 'This commit of your own goes' : `These ${count} commits of your own go`} along, as your git doesn't know ${count === 1 ? 'it' : 'them'} to be at ${printable(to.name)} yet:`
      )
    );
    for (const { commit: sha, title } of commits) {
      context.info(`  ${short(sha)} ${printable(title)}`);
    }
    if (count > commits.length) {
      context.info(`  and ${count - commits.length} more`);
    }
  }
  return context.ifConfirmed(
    `push ${made.id}, "${made.title}" (${short(made.commit)})${count === 0 ? '' : `, and ${count} of your own before it`}, to the branch ${made.branch} at ${to.url}. What is pushed can't be taken back`,
    async () => {
      const data = await context.client.postProjectsByIdCommitsByCommitPush(
        projectId,
        made.id,
        { remote: to.name, url: to.url }
      );
      return {
        data,
        text: chalk.green(
          `Pushed ${short(data.commit)} to ${printable(data.branch)} at ${printable(to.url)}`
        ),
      };
    }
  );
}

const row = (made: ProjectCommit) => ({
  ID: made.id,
  Commit: short(made.commit),
  Branch: printable(made.branch),
  Title: printable(made.title),
  'Pushed to':
    made.pushedTo === undefined ? 'nowhere yet' : printable(made.pushedTo),
});

export function registerGitCommands(program: Command, run: Runner) {
  const git = program
    .command('git')
    .description(
      "Put a project's work in your own git, on a branch of its own (--project, or this folder's)"
    );

  git
    .command('commit')
    .description('Commit what the project changed, after you have seen it')
    .option('--branch <name>', 'The branch (default: one named after it)')
    .option('--file <path...>', 'Only these files, from the project folder')
    .option('--message <text>', 'Your text for it, or - to read it from stdin')
    .option('--dry-run', 'Only show what the commit would be')
    .action(run.action(commit));

  git
    .command('list')
    .description('List the commits the office made of a project')
    .action(
      run.action(async (context: CommandContext) => {
        const projectId = await context.requireProject();
        const data = await context.client.getProjectsByIdCommits(projectId);
        return {
          data,
          text:
            data.items.length === 0
              ? 'No commits yet. Make one with: ai-office git commit'
              : table(data.items.map(row)),
        };
      })
    );

  git
    .command('push')
    .description('Push the branch of a commit, after you agreed')
    .argument('[commit]', 'Such as C1 (default: the last one)')
    .option('--remote <name>', 'Where to (default: origin)')
    .action(run.action(push));

  git
    .command('sign-off')
    .description(
      'Say whether commits of a project say below the text how the office made it'
    )
    .addArgument(new Argument('<choice>').choices(['on', 'off']))
    .action(
      run.action(async (context: CommandContext, choice: string) => {
        const projectId = await context.requireProject();
        const data = await context.client.patchProjectsById(projectId, {
          withoutSignOff: choice === 'off',
        });
        return {
          data,
          text: chalk.green(
            choice === 'on'
              ? 'Commits of this project have the sign-off, if the office has it on.'
              : 'Commits of this project have no sign-off.'
          ),
        };
      })
    );
}
