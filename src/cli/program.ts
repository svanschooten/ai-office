import { Command } from 'commander';
import packageInfo from '../../package.json';
import { createRunner, Runner } from './action';
import { registerBackendCommands } from './commands/backend';
import { registerBoardCommands } from './commands/board';
import { registerCompletionCommand } from './commands/completion';
import { registerConfigCommands } from './commands/config';
import { registerContextCommands } from './commands/context';
import { registerDaemonCommands } from './commands/daemon';
import { registerEventCommands } from './commands/events';
import { registerInboxCommands } from './commands/inbox';
import { registerModelCommands } from './commands/models';
import { registerPositionCommands } from './commands/position';
import { registerProjectCommands } from './commands/project';
import { registerTeamCommands } from './commands/team';
import { registerTokenCommands } from './commands/token';
import { registerWorkerCommands } from './commands/worker';
import { CliEnvironment, processEnvironment } from './context';

/** The flags every command takes, before or after its name. */
function addGlobalOptions(program: Command) {
  program
    .option('--json', 'Print the result as JSON')
    .option('-p, --project <id>', 'The project to act on or filter by')
    .option('-y, --yes', 'Go ahead without asking')
    .option('-q, --quiet', 'Print the result only')
    .option(
      '--context <name>',
      'The daemon to talk to (see `context list`); "local" for this machine'
    );
}

export interface Cli {
  program: Command;
  runner: Runner;
}

export function buildCli(
  environment: CliEnvironment = processEnvironment()
): Cli {
  const program = new Command();
  const runner = createRunner(environment);
  const { io } = environment;

  program
    .name(packageInfo.name)
    .description(packageInfo.description)
    .version(packageInfo.version)
    .configureOutput({ writeOut: io.out, writeErr: io.err });
  addGlobalOptions(program);

  for (const register of [
    registerProjectCommands,
    registerWorkerCommands,
    registerTeamCommands,
    registerInboxCommands,
    registerBoardCommands,
    registerBackendCommands,
    registerModelCommands,
    registerPositionCommands,
    registerTokenCommands,
    registerContextCommands,
    registerEventCommands,
    registerConfigCommands,
    registerDaemonCommands,
    registerCompletionCommand,
  ]) {
    register(program, runner);
  }
  return { program, runner };
}
