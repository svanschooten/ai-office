import { Command } from 'commander';
import chalk from 'chalk';
import {
  isPlaybookFile,
  validatePlaybookFiles,
} from '@svanschooten/ai-office-core/config/playbooks';
import {
  allPages,
  ApiClient,
  InvalidTemplate,
  MissingPlaybooks,
} from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { collectFiles, validationReport } from '../validation';

/** The playbooks the daemon has, and what is wrong with the others. */
async function listPlaybooks(client: ApiClient, project?: string) {
  let invalid: InvalidTemplate[] = [];
  let shadowed: InvalidTemplate[] = [];
  let missing: MissingPlaybooks[] = [];
  const playbooks = await allPages(async page => {
    const found = await client.getPlaybooks({ ...page, project });
    ({ invalid, shadowed, missing } = found);
    return found;
  });
  return { playbooks, invalid, shadowed, missing };
}

const missingText = (m: MissingPlaybooks) =>
  `position ${m.position} names playbooks the office doesn't have: ${m.playbooks.join(', ')}`;

export function registerPlaybookCommands(program: Command, run: Runner) {
  const playbook = program
    .command('playbook')
    .description('Work with playbooks, the know-how workers read when needed');

  playbook
    .command('list')
    .description("List the playbooks (--project adds a project's own)")
    .action(
      run.action(async (context: CommandContext) => {
        const found = await listPlaybooks(
          context.client,
          context.options.project
        );
        return {
          data: found,
          text: [
            ...found.playbooks.flatMap(p => [
              `${chalk.cyan(p.id)}  ${p.title}  ${chalk.gray(`${p.level} ${p.version}`)}`,
              `  ${p.when}`,
            ]),
            ...found.invalid.map(bad =>
              chalk.red(`invalid: ${bad.file}\n  ${bad.error}`)
            ),
            ...found.shadowed.map(unused =>
              chalk.yellow(`not used: ${unused.file}\n  ${unused.error}`)
            ),
            ...found.missing.map(m => chalk.red(`missing: ${missingText(m)}`)),
          ],
        };
      })
    );

  playbook
    .command('show')
    .description('Show a playbook, with the text a worker reads')
    .argument('<id>', 'Playbook id')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const found = await context.client.getPlaybooksById(id, {
          project: context.options.project,
        });
        return {
          data: found,
          text: [
            chalk.gray(`# ${found.level} ${found.version} ${found.file}`),
            `${chalk.bold(found.title)}  ${chalk.gray(`(${found.when})`)}`,
            '',
            found.body,
          ],
        };
      })
    );

  playbook
    .command('validate')
    .description('Validate playbooks, and that those positions name exist')
    .argument(
      '[paths...]',
      "Local files or folders (default: the daemon's playbooks and positions)"
    )
    .action(
      run.action(async (context: CommandContext, paths: string[]) => {
        if (paths.length === 0) {
          const { playbooks, invalid, shadowed, missing } = await listPlaybooks(
            context.client,
            context.options.project
          );
          return validationReport(
            [
              ...playbooks.map(p => ({ file: p.file, ok: true })),
              ...invalid.map(bad => ({ ...bad, ok: false })),
              // Valid, but another file is used: a warning, as doctor says
              ...shadowed.map(unused => ({
                file: unused.file,
                ok: true,
                warnings: [unused.error],
              })),
              ...missing.map(m => ({
                file: m.file,
                ok: false,
                error: missingText(m),
              })),
            ],
            'files'
          );
        }
        const files = collectFiles(
          context.environment.cwd,
          paths,
          isPlaybookFile
        );
        if (files.length === 0) throw new UsageError('No playbooks found.');
        return validationReport(validatePlaybookFiles(files), 'files');
      })
    );
}
