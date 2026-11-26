import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import { validatePositionFiles } from '../../config/template-validation';
import { allPages, ApiClient, InvalidTemplate } from '../../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';

/** YAML files among the paths, which may be folders. */
function collectPositionFiles(cwd: string, paths: string[]): string[] {
  return paths.flatMap(given => {
    const target = path.resolve(cwd, given);
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      return fs
        .readdirSync(target)
        .filter(name => name.endsWith('.yaml') || name.endsWith('.yml'))
        .sort()
        .map(name => path.join(target, name));
    }
    return [target];
  });
}

/** The template's source with another id (and name, if given). */
export function renameTemplate(
  source: string,
  id: string,
  name: string | undefined
): string {
  const renamed = source.replace(/^id:.*$/m, `id: ${id}`);
  return name === undefined
    ? renamed
    : renamed.replace(/^name:.*$/m, `name: ${JSON.stringify(name)}`);
}

/** The templates the daemon has, with the files it couldn't use. */
export async function listPositions(client: ApiClient, project?: string) {
  let invalid: InvalidTemplate[] = [];
  const positions = await allPages(async page => {
    const found = await client.getPositions({ ...page, project });
    invalid = found.invalid;
    return found;
  });
  return { positions, invalid };
}

interface Validation {
  file: string;
  ok: boolean;
  error?: string | undefined;
  warnings?: readonly string[] | undefined;
}

function validationReport(results: readonly Validation[]) {
  const failed = results.filter(r => !r.ok).length;
  return {
    data: results,
    text: [
      ...results.flatMap(r =>
        r.ok
          ? [
              `${chalk.green('OK  ')} ${r.file}`,
              ...(r.warnings ?? []).map(w => chalk.yellow(`     ${w}`)),
            ]
          : [
              `${chalk.red('FAIL')} ${r.file}`,
              chalk.red(`     ${r.error ?? ''}`),
            ]
      ),
      '',
      failed === 0
        ? chalk.green(`All ${results.length} templates are valid.`)
        : chalk.red(`${failed} of ${results.length} templates are invalid.`),
    ],
    exitCode: failed === 0 ? EXIT.ok : EXIT.usage,
  };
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
          const saved = await context.client.postPositions({
            yaml: renameTemplate(source.yaml, id, options.name),
          });
          context.info('Edit it to taste; changes are picked up as you save.');
          return {
            data: saved,
            text: chalk.green(`Created ${saved.file}`),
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
          return validationReport([
            ...positions.map(p => ({
              file: p.file,
              ok: true,
              warnings: p.warnings,
            })),
            ...invalid.map(bad => ({ ...bad, ok: false })),
          ]);
        }
        const files = collectPositionFiles(context.environment.cwd, paths);
        if (files.length === 0) {
          throw new UsageError('No position templates found.');
        }
        return validationReport(validatePositionFiles(files));
      })
    );
}
