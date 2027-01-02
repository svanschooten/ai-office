import { Command } from 'commander';
import { createRunner, Runner } from './action';
import { registerApprovalCommands } from './commands/approve';
import { registerBackendCommands } from './commands/backend';
import { registerBenchmarkCommands } from './commands/benchmark';
import { registerBoardCommands } from './commands/board';
import { registerCompletionCommand } from './commands/completion';
import { registerContextCommands } from './commands/context';
import { registerEventCommands } from './commands/events';
import { registerFolderCommands } from './commands/folder';
import { registerAttachmentCommands } from './commands/attachment';
import { registerInboxCommands } from './commands/inbox';
import { registerNotificationCommands } from './commands/notifications';
import { registerMessageCommands } from './commands/message';
import { registerModelCommands } from './commands/models';
import { registerOfficeCommands, registerShortcuts } from './commands/office';
import { registerLessonCommands } from './commands/lesson';
import { registerBackupCommands } from './commands/backup';
import { registerMemoryCommands } from './commands/memory';
import { registerGitCommands } from './commands/git';
import { registerWebSearchCommands } from './commands/web-search';
import { registerConnectionCommands } from './commands/connection';
import { registerOpenCommand } from './commands/open';
import { registerPlaybookCommands } from './commands/playbook';
import { registerPositionCommands } from './commands/position';
import { registerSessionCommands } from './commands/session';
import { registerJobCommands } from './commands/job';
import { registerRoutineCommands } from './commands/routine';
import { registerProjectCommands } from './commands/project';
import { registerFileCommands } from './commands/file';
import { registerCheckpointCommands } from './commands/checkpoint';
import { registerSavePointCommands } from './commands/save-point';
import { registerTaskCommands } from './commands/task';
import { registerTokenCommands } from './commands/token';
import { registerWorkerCommands } from './commands/worker';
import { registerCeoCommands } from './commands/ceo';
import { CliEnvironment, processEnvironment } from './context';
import { EXAMPLES } from './examples';

// The CLI package's own manifest: next to `src/` and to `dist/`
// eslint-disable-next-line @typescript-eslint/no-require-imports
const packageInfo = require('../package.json') as {
  description: string;
  version: string;
};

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

/** Put each command's examples under its help. */
function addExamples(command: Command, path: readonly string[] = []) {
  const examples = EXAMPLES[path.join(' ')];
  if (examples !== undefined) {
    command.addHelpText(
      'after',
      `\nExamples:\n${examples.map(e => `  $ ${e}`).join('\n')}`
    );
  }
  command.helpCommand(false);
  for (const below of command.commands) {
    addExamples(below, [...path, below.name()]);
  }
}

export function buildCli(
  environment: CliEnvironment = processEnvironment()
): Cli {
  const program = new Command();
  const runner = createRunner(environment);
  const { io } = environment;

  program
    // The command, not the package, which is @svanschooten/ai-office
    .name('ai-office')
    .description(packageInfo.description)
    .version(packageInfo.version)
    .configureOutput({ writeOut: io.out, writeErr: io.err });
  addGlobalOptions(program);

  // In the order `--help` lists them
  for (const register of [
    registerOfficeCommands,
    registerProjectCommands,
    registerJobCommands,
    registerRoutineCommands,
    registerFolderCommands,
    registerApprovalCommands,
    registerCeoCommands,
    registerWorkerCommands,
    registerMessageCommands,
    registerInboxCommands,
    registerNotificationCommands,
    registerBoardCommands,
    registerTaskCommands,
    registerFileCommands,
    registerAttachmentCommands,
    registerSavePointCommands,
    registerCheckpointCommands,
    registerPositionCommands,
    registerPlaybookCommands,
    registerLessonCommands,
    registerMemoryCommands,
    registerBackupCommands,
    registerGitCommands,
    registerBackendCommands,
    registerModelCommands,
    registerBenchmarkCommands,
    registerWebSearchCommands,
    registerConnectionCommands,
    registerTokenCommands,
    registerSessionCommands,
    registerContextCommands,
    registerEventCommands,
    registerShortcuts,
    registerOpenCommand,
    registerCompletionCommand,
  ]) {
    register(program, runner);
  }
  addExamples(program);
  return { program, runner };
}
