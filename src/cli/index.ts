#!/usr/bin/env node

/**
 * CLI entry point for AI.Office
 *
 * This is the main entry point for the command-line interface.
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { CEOAgent } from '../orchestration/ceo/agent';
import { getModelService } from '../orchestration/backends/service';
import * as path from 'path';
import packageInfo from '../../package.json';

import { Logger } from '../shared/logger';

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
 * Start command: Initializes and starts the CEO agent
 */
program
  .command('start')
  .description('Start the CEO agent')
  .action(async () => {
    try {
      /**
       * Get and start CEO agent singleton
       * It will load its own configuration automatically
       */
      const ceoAgent = CEOAgent.getInstance();

      const status = ceoAgent.getStatus();
      if (status.isActive) {
        Logger.warn('CEO agent is already running');
        return;
      }

      await ceoAgent.start();
      Logger.info('CEO agent is now running');
    } catch (error) {
      Logger.error('Failed to start CEO agent', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Stop command: Stops the CEO agent and cleans up resources
 */
program
  .command('stop')
  .description('Stop the CEO agent')
  .action(async () => {
    try {
      const ceoAgent = CEOAgent.getInstance();
      const status = ceoAgent.getStatus();

      if (!status.isActive) {
        Logger.warn('CEO agent is not running');
        return;
      }

      await ceoAgent.stop();
      Logger.info('CEO agent has been stopped');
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
  .action(() => {
    try {
      const ceoAgent = CEOAgent.getInstance();
      const status = ceoAgent.getStatus();

      if (!status.isActive) {
        Logger.warn('CEO agent is not running');
        return;
      }

      console.log(chalk.blue.bold('\nAI.Office Status'));
      console.log(chalk.gray('=================='));
      console.log(
        `CEO Agent: ${status.isActive ? chalk.green('Active') : chalk.red('Inactive')}`
      );
      console.log(
        `Current Task: ${status.currentTaskId || chalk.gray('None')}`
      );
      console.log(`Managed Teams: ${status.managedTeamsCount}\n`);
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
      const ceoAgent = CEOAgent.getInstance();
      const status = ceoAgent.getStatus();

      if (!status.isActive) {
        Logger.warn('CEO agent is not running. Please start it first.');
        return;
      }

      const taskId = await ceoAgent.submitTask(description);
      Logger.info('Task created successfully', { taskId });
      console.log(chalk.green(`Task created with ID: ${taskId}`));
      console.log(
        chalk.yellow('The CEO will analyze the task and propose a team.')
      );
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
      const ceoAgent = CEOAgent.getInstance();
      const status = ceoAgent.getStatus();

      if (!status.isActive) {
        Logger.warn('CEO agent is not running. Please start it first.');
        return;
      }

      await ceoAgent.approveTeam(teamId);
      Logger.info('Team approved', { teamId });
      console.log(chalk.green(`Team ${teamId} approved`));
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
      const ceoAgent = CEOAgent.getInstance();
      const status = ceoAgent.getStatus();

      if (!status.isActive) {
        Logger.warn('CEO agent is not running. Please start it first.');
        return;
      }

      await ceoAgent.rejectTeam(teamId);
      Logger.info('Team rejected', { teamId });
      console.log(chalk.green(`Team ${teamId} rejected`));
    } catch (error) {
      Logger.error('Failed to reject team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// Add models command
const models = program.command('models').description('Manage models');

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

      console.log(chalk.blue.bold('Available Models'));
      console.log(chalk.gray('=================='));

      if (options.backend) {
        const result = await modelService.discoverModels(options.backend);
        if (result.success) {
          console.log(chalk.cyan(`\nBackend: ${options.backend}`));
          result.data.forEach(model => {
            console.log(
              `  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`
            );
          });
        } else {
          Logger.error(
            `Failed to discover models for backend ${options.backend}`,
            { error: result.error.message }
          );
        }
      } else {
        const results = await modelService.discoverAllModels();
        for (const [backendId, result] of results.entries()) {
          console.log(chalk.cyan(`\nBackend: ${backendId}`));
          if (result.success) {
            if (result.data.length === 0) {
              console.log(chalk.gray('  No models found'));
            }
            result.data.forEach(model => {
              console.log(
                `  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`
              );
            });
          } else {
            console.log(chalk.red(`  Error: ${result.error.message}`));
          }
        }
      }
      console.log('');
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
    console.log(chalk.blue.bold('Welcome to AI.Office!'));
    console.log(chalk.gray('A hierarchical multi-agent orchestration system'));
    console.log('');
    console.log(chalk.green('Use --help to see available commands'));
  });

// Parse command line arguments
program.parse();
