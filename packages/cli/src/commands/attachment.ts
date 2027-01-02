/** The photos and files that were sent to a project. */
import type { Command } from 'commander';
import chalk from 'chalk';
import type { Runner } from '../action';
import type { CommandContext } from '../context';
import { table } from '../format';

const ID_ARGUMENT = 'Project ID (default: --project or the current folder)';

export function registerAttachmentCommands(program: Command, run: Runner) {
  const attachment = program
    .command('attachment')
    .description('The photos and files you sent to a project, with --attach');

  attachment
    .command('list')
    .description('List them')
    .argument('[project]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, given?: string) => {
        const { items } = await context.client.getProjectsByIdAttachments(
          await context.requireProject(given)
        );
        return {
          data: items,
          text:
            items.length === 0
              ? 'No photos or files were sent.'
              : table(
                  items.map(file => ({
                    ID: file.id,
                    File: file.path ?? file.name,
                    Type: file.type,
                    kB: String(Math.ceil(file.bytes / 1024)),
                    Sent: file.createdAt,
                  }))
                ),
        };
      })
    );

  attachment
    .command('delete')
    .description("Delete one from the project's folder")
    .argument('<id>', 'ID of the file: see ai-office attachment list')
    .argument('[project]', ID_ARGUMENT)
    .action(
      run.action(
        async (context: CommandContext, id: string, given?: string) => {
          const project = await context.requireProject(given);
          await context.client.deleteProjectsByIdAttachmentsByFileId(
            project,
            id
          );
          return { data: { success: true }, text: chalk.green('Deleted.') };
        }
      )
    );
}
