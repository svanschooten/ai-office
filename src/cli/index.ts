#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient, clientOptionsFromEnv } from '../api/client';
import { registerProjectCommands } from './commands/project';
import { registerWorkerCommands } from './commands/worker';
import { registerTeamCommands } from './commands/team';
import { registerInboxCommands } from './commands/inbox';
import { registerBackendCommands } from './commands/backend';
import { registerDaemonCommands } from './commands/daemon';
import { registerConfigCommands } from './commands/config';
import { registerModelCommands } from './commands/models';
import { registerPositionCommands } from './commands/position';
import { registerEventCommands } from './commands/events';
import { registerBoardCommands } from './commands/board';
import { registerTokenCommands } from './commands/token';
import { registerContextCommands } from './commands/context';
import packageInfo from '../../package.json';

async function main() {
  const program = new Command();
  const client = new DaemonClient(clientOptionsFromEnv());

  program
    .name(packageInfo.name)
    .description(packageInfo.description)
    .version(packageInfo.version);

  // Register command modules
  registerProjectCommands(program, client);
  registerWorkerCommands(program, client);
  registerTeamCommands(program, client);
  registerInboxCommands(program, client);
  registerBackendCommands(program, client);
  registerDaemonCommands(program, client);
  registerConfigCommands(program, client);
  registerModelCommands(program, client);
  registerPositionCommands(program, client);
  registerEventCommands(program);
  registerBoardCommands(program, client);
  registerTokenCommands(program, client);
  registerContextCommands(program);

  // Global welcome
  program
    .command('welcome')
    .description('Show welcome message')
    .action(() => {
      console.log(chalk.blue.bold('Welcome to AI.Office!'));
    });

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    console.error(
      chalk.red(
        `Error: ${error instanceof Error ? error.message : String(error)}`
      )
    );
    process.exit(1);
  }
}

void main();
