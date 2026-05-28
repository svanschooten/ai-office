#!/usr/bin/env node

/**
 * CLI entry point for AI.Office
 *
 * This is the main entry point for the command-line interface.
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { DaemonClient } from '../daemon/client';
import { getModelService } from '../orchestration/backends/service';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';
import packageInfo from '../../package.json';

import { Logger } from '../shared/logger';
import {ModelInfo} from "../shared/types";

/**
 * Helper to get project root
 */
function getProjectRoot() {
  return path.join(__dirname, '..', '..');
}

/**
 * Main command-line interface for AI.Office
 */
const program = new Command();

/**
 * Set up the program metadata
 */
program
  .name(packageInfo.name)
  .description(packageInfo.description)
  .version(packageInfo.version);

/**
 * Start command: Initializes and starts the CEO agent daemon
 */
program
  .command('start')
  .description('Start the CEO agent daemon')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      if (await client.isRunning()) {
        return Logger.warn('CEO agent daemon is already running');
      }

      Logger.info('Starting CEO agent daemon...');

      // Find the daemon script path
      let daemonPath = path.join(__dirname, '..', 'daemon', 'server.js');
      if (!fs.existsSync(daemonPath)) {
        // Fallback for development mode (using tsx)
        daemonPath = path.join(__dirname, '..', 'daemon', 'server.ts');
      }

      const isTS = daemonPath.endsWith('.ts');

      // Ensure data directory exists
      if (!fs.existsSync(path.join(getProjectRoot(), '.ai-office'))) {
        fs.mkdirSync(path.join(getProjectRoot(), '.ai-office'), {
          recursive: true,
        });
      }

      const out = fs.openSync(
        path.join(getProjectRoot(), '.ai-office', 'daemon.log'),
        'a'
      );
      const err = fs.openSync(
        path.join(getProjectRoot(), '.ai-office', 'daemon.log'),
        'a'
      );

      const subprocess = spawn(
        isTS ? 'npx' : 'node',
        isTS ? ['tsx', daemonPath] : [daemonPath],
        {
          detached: true,
          stdio: ['ignore', out, err],
          cwd: getProjectRoot(),
          shell: true, // Needed for npx on some systems
        }
      );

      subprocess.unref();

      // Wait a bit for the server to start
      let retries = 5;
      while (retries > 0) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (await client.isRunning()) {
          Logger.info('CEO agent daemon is now running');
          return;
        }
        retries--;
      }

      Logger.error(
        'Daemon started but could not verify status. Check .ai-office/daemon.log for details.'
      );
    } catch (error) {
      Logger.error('Failed to start CEO agent', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Stop command: Stops the CEO agent daemon
 */
program
  .command('stop')
  .description('Stop the CEO agent daemon')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent daemon is not running');
      }

      const result = await client.stopDaemon();
      Logger.info(result.message || 'CEO agent daemon has been stopped');
    } catch (error) {
      Logger.error('Failed to stop CEO agent', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Status command: Shows the current status of the office
 */
program
  .command('status')
  .description('Show office status')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running');
      }

      const status = await client.getStatus();

      Logger.infoC(chalk.blue.bold('AI.Office Status'));
      Logger.infoC(chalk.gray('=================='));
      Logger.infoC(
        `CEO Agent: ${status.isActive ? chalk.green('Active') : chalk.red('Inactive')}`
      );
      Logger.infoC(
        `Current Task: ${status.currentTaskId || chalk.gray('None')}`
      );
      Logger.infoC(`Managed Teams: ${status.managedTeamsCount}`);
      Logger.infoC(`Active Workers: ${status.activeWorkersCount}`);
    } catch (error) {
      Logger.error('Failed to get status', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Task command: Group for task management
 */
const taskCommand = program.command('task').description('Manage tasks');

/**
 * Task create command: Submits a new task to the CEO
 */
taskCommand
  .command('create <description>')
  .description('Create a new task')
  .action(async (description: string) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      const { taskId } = await client.submitTask(description);
      Logger.info(`Task created with ID: ${taskId}`);
      Logger.info('The CEO will analyze the task and propose a team.');
    } catch (error) {
      Logger.error('Failed to create task', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Team approval command: Approves a team proposal
 */
program
  .command('approve <teamId>')
  .description('Approve a team proposal')
  .action(async (teamId: string) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      await client.approveTeam(teamId);
      Logger.info(`Team ${teamId} approved`);
    } catch (error) {
      Logger.error('Failed to approve team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Team rejection command: Rejects a team proposal
 */
program
  .command('reject <teamId>')
  .description('Reject a team proposal')
  .action(async (teamId: string) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      await client.rejectTeam(teamId);
      Logger.info(`Team ${teamId} rejected`);
    } catch (error) {
      Logger.error('Failed to reject team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// Add models command
const models = program.command('models').description('Manage models');

/**
 * Print formatted model list
 * @param models - Model list
 */
function printFormatted(models: ModelInfo[]) {
  models.forEach(model => {
    Logger.infoC(
      `  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`
    );
  });
}

models
  .command('list')
  .description('List available models in all backends')
  .option('-b, --backend <backendId>', 'Filter by backend ID')
  .action(async options => {
    try {
      const projectRoot = getProjectRoot();
      const backendsConfigPath = path.join(
        projectRoot,
        'config',
        'backends.yaml'
      );

      const modelService = getModelService();
      modelService.initialize(backendsConfigPath);

      Logger.infoC(chalk.blue.bold('Available Models'));
      Logger.infoC(chalk.gray('=================='));

      if (options.backend) {
        const result = await modelService.discoverModels(options.backend);
        if (result.success) {
          Logger.infoC(chalk.cyan(`Backend: ${options.backend}`));
          printFormatted(result.data);
        } else {
          Logger.error(
            `Failed to discover models for backend ${options.backend}`,
            { error: result.error.message }
          );
        }
      } else {
        const results = await modelService.discoverAllModels();
        for (const [backendId, result] of results.entries()) {
          Logger.infoC(chalk.cyan(`Backend: ${backendId}`));
          if (result.success) {
            if (result.data.length === 0) {
              Logger.infoC(chalk.gray('  No models found'));
            }
            printFormatted(result.data);
          } else {
            Logger.error(`  Error: ${result.error.message}`);
          }
        }
      }
    } catch (error) {
      Logger.error('Failed to list models', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// Add a welcome command
program
  .command('welcome')
  .description('Show welcome message')
  .action(() => {
    Logger.infoC(chalk.blue.bold('Welcome to AI.Office!'));
    Logger.infoC(chalk.gray('A hierarchical multi-agent orchestration system'));
    Logger.infoC(chalk.green('Use --help to see available commands'));
  });

// Parse command line arguments
program.parse();
