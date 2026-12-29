/** The folders a project can be put in, on the daemon's machine. */
import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import type { Folder } from '@svanschooten/ai-office-contract';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { printable } from '../format';

/** Another machine's folders are not ours to resolve. */
export const onDaemon = (context: CommandContext, folder: string) =>
  context.client.isLocal
    ? path.resolve(context.environment.cwd, folder)
    : folder;

/** What to know before a project gets this folder. */
function remarks(folder: Folder): string[] {
  if (folder.refused !== undefined) {
    return [
      chalk.yellow(
        `No project can have this folder. ${printable(folder.refused)}`
      ),
    ];
  }
  return [
    ...(folder.project === undefined
      ? []
      : [
          chalk.yellow(
            `Project ${printable(folder.project.name ?? folder.project.id)} has this folder already.`
          ),
        ]),
    ...(folder.caseInsensitive === true
      ? [
          chalk.yellow(
            "This drive ignores case, so the sandbox can't protect .env and .git here. In WSL, choose a folder on the Linux side."
          ),
        ]
      : []),
    ...(folder.git
      ? []
      : [
          chalk.yellow(
            'Not a git repository. Run git init there before agents start, so that they can make none with hooks of their own.'
          ),
        ]),
  ];
}

const shown = (folder: Folder): Outcome => ({
  data: folder,
  text: [
    chalk.bold(printable(folder.path)),
    ...folder.folders.map(
      ({ name, project }) =>
        `  ${printable(name)}/${project === undefined ? '' : `  (project ${printable(project.name ?? project.id)})`}`
    ),
    ...(folder.folders.length === 0 ? ['  No folders in it.'] : []),
    ...(folder.truncated ? ['  … and more'] : []),
    ...(folder.roots.length > 1
      ? [`Workspace roots: ${folder.roots.map(printable).join(', ')}`]
      : []),
    ...remarks(folder),
  ],
});

export function registerFolderCommands(program: Command, run: Runner) {
  const folder = program
    .command('folder')
    .description('See and make the folders a project can have');

  folder
    .command('list [path]')
    .description(
      "List the folders in one within the workspace roots, on the daemon's machine"
    )
    .action(
      run.action(async (context: CommandContext, at: string | undefined) =>
        shown(
          await context.client.getFolders(
            at === undefined ? {} : { path: onDaemon(context, at) }
          )
        )
      )
    );

  folder
    .command('create <path>')
    .description('Make a folder for a project, as a git repository')
    .option('--no-git', 'Make it without git')
    .action(
      run.action(
        async (
          context: CommandContext,
          at: string,
          options: { git: boolean }
        ) => {
          const made = await context.client.postFolders({
            path: onDaemon(context, at),
            git: options.git,
          });
          return {
            data: made,
            text: [
              chalk.green(`Made ${printable(made.path)}`),
              ...remarks(made),
            ],
          };
        }
      )
    );
}
