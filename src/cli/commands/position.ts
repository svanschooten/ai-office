import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import { validatePositionFiles } from '../../data/config/loader';
import { getPositionsDir } from '../../shared/paths';

/** YAML files to validate: the given paths (files or folders) or the positions folder. */
function collectPositionFiles(paths: string[]): string[] {
  const targets = paths.length > 0 ? paths : [getPositionsDir(process.cwd())];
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

export function registerPositionCommands(program: Command) {
  const position = program
    .command('position')
    .description('Work with position templates');

  position
    .command('validate')
    .description(
      'Validate position templates (schema, tool allowlist and tool settings)'
    )
    .argument(
      '[paths...]',
      'Position files or folders (default: the positions folder)'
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
