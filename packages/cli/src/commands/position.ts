import { Command } from 'commander';
import chalk from 'chalk';
import { validatePositionFiles } from '@svanschooten/ai-office-core/config/template-validation';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { allPages, ApiClient, InvalidTemplate } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { collectFiles, validationReport } from '../validation';

/** The template's source with another id (and name, if given). */
function renameTemplate(
  source: string,
  id: string,
  name: string | undefined
): string {
  const renamed = source.replace(/^id:.*$/m, `id: ${id}`);
  return name === undefined
    ? renamed
    : renamed.replace(/^name:.*$/m, `name: ${JSON.stringify(name)}`);
}

/** Save what may open your own network, asking first if it does. */
async function withOwnNetwork<T>(
  context: CommandContext,
  action: string,
  send: (query: { confirm?: string }) => Promise<T>
): Promise<T | undefined> {
  try {
    return await send({});
  } catch (error) {
    if (
      !(error instanceof ApiRequestError) ||
      error.code !== 'confirmation_required'
    ) {
      throw error;
    }
    for (const { message } of error.details) context.info(message);
    return (await context.confirm(action))
      ? send({ confirm: error.details.map(d => d.path).join(',') })
      : undefined;
  }
}

/** The templates the daemon has, with the files it couldn't use. */
async function listPositions(client: ApiClient, project?: string) {
  let invalid: InvalidTemplate[] = [];
  const positions = await allPages(async page => {
    const found = await client.getPositions({ ...page, project });
    invalid = found.invalid;
    return found;
  });
  return { positions, invalid };
}

export function registerPositionCommands(program: Command, run: Runner) {
  const position = program
    .command('position')
    .description('Work with position templates');

  position
    .command('list')
    .description(
      "List the templates to hire from (--project adds a project's own)"
    )
    .action(
      run.action(async (context: CommandContext) => {
        const found = await listPositions(
          context.client,
          context.options.project
        );
        return {
          data: found,
          text: [
            ...found.positions.map(p => {
              const role = p.role === 'worker' ? '' : `  [${p.role}]`;
              return `${chalk.cyan(p.id)}  ${p.name}${role}  ${chalk.gray(`${p.level} ${p.version}`)}`;
            }),
            ...found.invalid.map(bad =>
              chalk.red(`invalid: ${bad.file}\n  ${bad.error}`)
            ),
          ],
        };
      })
    );

  position
    .command('show')
    .description('Show a position template')
    .argument('<id>', 'Position id')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const template = await context.client.getPositionsById(id, {
          project: context.options.project,
        });
        return {
          data: template,
          text: [
            chalk.gray(
              `# ${template.level} ${template.version} ${template.file}`
            ),
            ...template.warnings.map(w => chalk.yellow(`# warning: ${w}`)),
            ...(template.ownNetworkWaits === true
              ? [
                  chalk.yellow(
                    `# asks to reach your own network, which you have not allowed: ai-office position allow-network ${id}`
                  ),
                ]
              : []),
            template.yaml.trimEnd(),
          ],
        };
      })
    );

  position
    .command('new')
    .description('Create a template of your own from an existing one')
    .argument('<id>', 'Id of the new position')
    .requiredOption('--from <template>', 'Position to copy')
    .option('--name <name>', 'Name of the new position')
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          options: { from: string; name?: string }
        ) => {
          const source = await context.client.getPositionsById(options.from);
          const yaml = renameTemplate(source.yaml, id, options.name);
          const saved = await withOwnNetwork(context, `create ${id}`, query =>
            context.client.postPositions({ yaml }, query)
          );
          if (saved === undefined) {
            return { data: { created: false }, text: 'Nothing created.' };
          }
          context.info('Edit it to taste; changes are picked up as you save.');
          return {
            data: saved,
            text: chalk.green(`Created ${saved.file}`),
          };
        }
      )
    );

  position
    .command('allow-network')
    .description(
      "Let a position that asks for it reach your own network (--project for a project's own)"
    )
    .argument('<id>', 'Position id')
    .option('--withdraw', 'Take that back, also for its earlier versions')
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          options: { withdraw?: true }
        ) => {
          const project = context.options.project;
          if (options.withdraw === true) {
            await context.client.deletePositionsByIdOwnNetwork(id, { project });
            return {
              data: { allowed: false },
              text: `${id} may no longer reach your own network. That counts from the next program its workers run; one that runs now goes on.`,
            };
          }
          const found = await context.client.getPositionsById(id, { project });
          if (found.config.execution?.network !== 'own_network') {
            throw new UsageError(
              `${id} doesn't ask for your own network. Set execution.network: own_network in ${found.file} first.`
            );
          }
          if (found.ownNetworkWaits === undefined) {
            return {
              data: { allowed: true },
              text: `${id} may reach your own network already.`,
            };
          }
          context.info(
            `Code that workers of ${id} run can then reach your router, other computers and, with bwrap, services on this machine, and send what it finds there to the internet. The template is ${found.file}, and ai-office position show ${id} shows it.`
          );
          const allowed = await context.confirm(
            `let ${id} reach your own network`
          );
          if (allowed) {
            await context.client.postPositionsByIdOwnNetwork(
              id,
              { version: found.version },
              { project }
            );
          }
          return {
            data: { allowed },
            text: allowed
              ? chalk.green(`${id} may reach your own network.`)
              : 'Nothing changed.',
          };
        }
      )
    );

  position
    .command('validate')
    .description(
      'Validate position templates (schema, tool allowlist and tool settings)'
    )
    .argument(
      '[paths...]',
      "Local files or folders (default: the daemon's templates)"
    )
    .action(
      run.action(async (context: CommandContext, paths: string[]) => {
        if (paths.length === 0) {
          const { positions, invalid } = await listPositions(
            context.client,
            context.options.project
          );
          return validationReport(
            [
              ...positions.map(p => ({
                file: p.file,
                ok: true,
                warnings: p.warnings,
              })),
              ...invalid.map(bad => ({ ...bad, ok: false })),
            ],
            'templates'
          );
        }
        const files = collectFiles(
          context.environment.cwd,
          paths,
          name => name.endsWith('.yaml') || name.endsWith('.yml')
        );
        if (files.length === 0) {
          throw new UsageError('No position templates found.');
        }
        return validationReport(validatePositionFiles(files), 'templates');
      })
    );
}
