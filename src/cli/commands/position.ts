import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import { validatePositionFiles } from '../../config/template-validation';
import { packageRoot } from '../../config/defaults';
import type { DaemonClient } from '../../api/client';
import { getPositionsDir } from '../../core/paths';

/** YAML files to validate: the given paths (files or folders) or the positions folder. */
function collectPositionFiles(paths: string[]): string[] {
  const targets =
    paths.length > 0
      ? paths
      : [path.join(packageRoot(), 'positions'), getPositionsDir()];
  return targets.flatMap(target => {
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

const out = (line: string) => process.stdout.write(`${line}\n`);
const err = (line: string) => process.stderr.write(`${line}\n`);

/** Run a command, printing a failure as one line. */
const run =
  <A extends unknown[]>(action: (...args: A) => Promise<void>) =>
  async (...args: A) => {
    try {
      await action(...args);
    } catch (error) {
      err(
        chalk.red(
          `Error: ${error instanceof Error ? error.message : String(error)}`
        )
      );
      process.exit(1);
    }
  };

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

export function registerPositionCommands(
  program: Command,
  client: DaemonClient
) {
  const position = program
    .command('position')
    .description('Work with position templates');

  position
    .command('list')
    .description('List the position templates the office can hire from')
    .option('-p, --project <id>', "Include a project's own templates")
    .action(
      run(async (options: { project?: string }) => {
        const { positions, invalid } = await client.listPositions(
          options.project
        );
        for (const p of positions) {
          const role = p.role === 'worker' ? '' : `  [${p.role}]`;
          out(
            `${chalk.cyan(p.id)}  ${p.name}${role}  ${chalk.gray(`${p.level} ${p.version}`)}`
          );
        }
        for (const bad of invalid) {
          out(chalk.red(`invalid: ${bad.file}\n  ${bad.error}`));
        }
      })
    );

  position
    .command('show')
    .description('Show a position template')
    .argument('<id>', 'Position id')
    .option('-p, --project <id>', "Look at a project's own templates too")
    .action(
      run(async (id: string, options: { project?: string }) => {
        const template = await client.getPosition(id, options.project);
        out(
          chalk.gray(`# ${template.level} ${template.version} ${template.file}`)
        );
        for (const warning of template.warnings) {
          out(chalk.yellow(`# warning: ${warning}`));
        }
        out(template.yaml.trimEnd());
      })
    );

  position
    .command('new')
    .description('Create a template of your own from an existing one')
    .argument('<id>', 'Id of the new position')
    .requiredOption('--from <template>', 'Position to copy')
    .option('--name <name>', 'Name of the new position')
    .action(
      run(async (id: string, options: { from: string; name?: string }) => {
        const source = await client.getPosition(options.from);
        const saved = await client.savePosition(
          renameTemplate(source.yaml, id, options.name)
        );
        out(chalk.green(`Created ${saved.file}`));
        out('Edit it to taste; changes are picked up as you save.');
      })
    );

  position
    .command('validate')
    .description(
      'Validate position templates (schema, tool allowlist and tool settings)'
    )
    .argument(
      '[paths...]',
      'Position files or folders (default: the bundled and your own templates)'
    )
    .action((paths: string[]) => {
      const files = collectPositionFiles(paths);
      if (files.length === 0) {
        err(chalk.red('No position templates found.'));
        process.exit(1);
      }
      const results = validatePositionFiles(files);
      for (const result of results) {
        if (result.ok) {
          out(`${chalk.green('OK  ')} ${result.file}`);
          for (const warning of result.warnings ?? []) {
            out(chalk.yellow(`     ${warning}`));
          }
        } else {
          out(`${chalk.red('FAIL')} ${result.file}`);
          out(chalk.red(`     ${result.error ?? ''}`));
        }
      }
      const failed = results.filter(r => !r.ok).length;
      if (failed > 0) {
        err(
          chalk.red(`\n${failed} of ${results.length} templates are invalid.`)
        );
        process.exit(1);
      }
      out(chalk.green(`\nAll ${results.length} templates are valid.`));
    });
}
