/** `office shortcut`: start the office in WSL from Windows's Start menu. */
import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { webEntry } from '../web-entry';
import {
  launcherFile,
  launcherScript,
  officeIcon,
  REMOVE_SCRIPT,
  runOnWindows,
  shortcutScript,
} from '../windows';

interface Options {
  atSignIn?: boolean;
  remove?: boolean;
  print?: boolean;
}

async function shortcut(
  context: CommandContext,
  options: Options
): Promise<Outcome> {
  const { home } = context;
  const { env } = context.environment;
  const distro = env['WSL_DISTRO_NAME'];
  if (distro === undefined || distro === '') {
    throw new UsageError(
      'This makes a shortcut on Windows to an office in WSL: run it in WSL. On Linux, make the office a service: ai-office office service install --user'
    );
  }
  const launcher = launcherFile(home);
  if (options.remove === true) {
    if (options.atSignIn === true || options.print === true) {
      throw new UsageError('Give --remove alone');
    }
    const removed = await runOnWindows(REMOVE_SCRIPT, env);
    fs.rmSync(launcher, { force: true });
    return {
      data: { removed },
      text:
        removed.length === 0
          ? 'There was no shortcut.'
          : removed.map(file => `Removed ${file}`),
    };
  }

  const script = launcherScript({
    node: process.execPath,
    // The built one, also when the CLI runs from src/
    cli: path.resolve(__dirname, '../../dist/index.js'),
    home,
    path: env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
  });
  const settings = { distro, launcher, atSignIn: options.atSignIn === true };
  if (options.print === true) {
    const windows = shortcutScript(settings);
    return {
      data: { launcher: { file: launcher, script }, windows },
      text: [`# ${launcher}`, script, '# In PowerShell, on Windows', windows],
    };
  }
  const windows = shortcutScript({ ...settings, icon: officeIcon(webEntry()) });
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(launcher, script, { mode: 0o700 });
  const files = await runOnWindows(windows, env);
  return {
    data: { files, launcher },
    text: [
      chalk.green('AI.Office is in the Start menu of Windows.'),
      settings.atSignIn
        ? 'The office also starts when you sign in to Windows.'
        : 'To also start it when you sign in to Windows, add --at-sign-in.',
      ...files.map(file => `  ${file}`),
    ],
  };
}

export function registerShortcutCommand(office: Command, run: Runner) {
  office
    .command('shortcut')
    .description(
      "Put the office in Windows's Start menu, when it runs in WSL: starts and opens it"
    )
    .option('--at-sign-in', 'Also start it when you sign in to Windows')
    .option('--remove', 'Remove what this command made')
    .option('--print', 'Show the scripts instead of running them')
    .action(run.action(shortcut));
}
