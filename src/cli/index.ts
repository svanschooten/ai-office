#!/usr/bin/env node

/**
 * CLI entry point for AI.Office
 * 
 * This is the main entry point for the command-line interface.
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { CEOAgent } from '../orchestration/ceo/agent';
import { loadGlobalConfig, ensureCEOConfig } from '../data/config/loader';
import { modelService } from '../orchestration/backends/service';
import * as path from 'path';

// Create the main program
const program = new Command();

// Create a global CEO agent instance
let ceoAgent: CEOAgent | null = null;

// Set up the program metadata
program
  .name('ai-office')
  .description('A hierarchical multi-agent orchestration system')
  .version('0.1.0');

// Add start command
program
  .command('start')
  .description('Start the CEO agent')
  .action(async () => {
    try {
      if (ceoAgent) {
        console.log(chalk.yellow('CEO agent is already running'));
        return;
      }

      // Load configuration from the project root config/ and positions/ directories
      const projectRoot = path.join(__dirname, '..', '..');
      const positionsDir = path.join(projectRoot, 'positions');
      const globalConfigPath = path.join(projectRoot, 'config', 'config.yaml');

      const ceoConfig = ensureCEOConfig(positionsDir);
      const globalConfig = loadGlobalConfig(globalConfigPath);

      // Create and start CEO agent
      ceoAgent = new CEOAgent(ceoConfig, globalConfig);
      await ceoAgent.start();
      console.log(chalk.green('CEO agent is now running'));
    } catch (error) {
      console.error(chalk.red(`Failed to start CEO agent: ${error instanceof Error ? error.message : String(error)}`));
    }
  });

// Add stop command
program
  .command('stop')
  .description('Stop the CEO agent')
  .action(async () => {
    try {
      if (!ceoAgent) {
        console.log(chalk.yellow('CEO agent is not running'));
        return;
      }

      await ceoAgent.stop();
      ceoAgent = null;
      console.log(chalk.green('CEO agent has been stopped'));
    } catch (error) {
      console.error(chalk.red(`Failed to stop CEO agent: ${error instanceof Error ? error.message : String(error)}`));
    }
  });

// Add status command
program
  .command('status')
  .description('Show office status')
  .action(() => {
    try {
      if (!ceoAgent) {
        console.log(chalk.yellow('CEO agent is not running'));
        return;
      }

      const status = ceoAgent.getStatus();
      console.log(chalk.blue.bold('AI.Office Status'));
      console.log(chalk.gray('=================='));
      console.log(`CEO Agent: ${status.isActive ? chalk.green('Active') : chalk.red('Inactive')}`);
      console.log(`Current Task: ${status.currentTaskId || chalk.gray('None')}`);
      console.log(`Managed Teams: ${status.managedTeamsCount}`);
    } catch (error) {
      console.error(chalk.red(`Failed to get status: ${error instanceof Error ? error.message : String(error)}`));
    }
  });

// Add task create command
program
  .command('task')
  .description('Manage tasks')
  .command('create <description>')
  .description('Create a new task')
  .action(async (description: string) => {
    try {
      if (!ceoAgent) {
        console.log(chalk.yellow('CEO agent is not running. Please start it first.'));
        return;
      }

      const taskId = await ceoAgent.submitTask(description);
      console.log(chalk.green(`Task created with ID: ${taskId}`));
      console.log(chalk.yellow('The CEO will analyze the task and propose a team.'));
    } catch (error) {
      console.error(chalk.red(`Failed to create task: ${error instanceof Error ? error.message : String(error)}`));
    }
  });

// Add team approval commands
program
  .command('approve <teamId>')
  .description('Approve a team proposal')
  .action(async (teamId: string) => {
    try {
      if (!ceoAgent) {
        console.log(chalk.yellow('CEO agent is not running. Please start it first.'));
        return;
      }

      await ceoAgent.approveTeam(teamId);
      console.log(chalk.green(`Team ${teamId} approved`));
    } catch (error) {
      console.error(chalk.red(`Failed to approve team: ${error instanceof Error ? error.message : String(error)}`));
    }
  });

program
  .command('reject <teamId>')
  .description('Reject a team proposal')
  .action(async (teamId: string) => {
    try {
      if (!ceoAgent) {
        console.log(chalk.yellow('CEO agent is not running. Please start it first.'));
        return;
      }

      await ceoAgent.rejectTeam(teamId);
      console.log(chalk.green(`Team ${teamId} rejected`));
    } catch (error) {
      console.error(chalk.red(`Failed to reject team: ${error instanceof Error ? error.message : String(error)}`));
    }
  });

// Add models command
const models = program.command('models').description('Manage models');

models
  .command('list')
  .description('List available models in all backends')
  .option('-b, --backend <backendId>', 'Filter by backend ID')
  .action(async (options) => {
    try {
      const projectRoot = path.join(__dirname, '..', '..');
      const backendsConfigPath = path.join(projectRoot, 'config', 'backends.yaml');
      
      modelService.initialize(backendsConfigPath);
      
      console.log(chalk.blue.bold('Available Models'));
      console.log(chalk.gray('=================='));
      
      if (options.backend) {
        const result = await modelService.discoverModels(options.backend);
        if (result.success) {
          console.log(chalk.cyan(`\nBackend: ${options.backend}`));
          result.data.forEach(model => {
            console.log(`  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`);
          });
        } else {
          console.error(chalk.red(`Failed to discover models for backend ${options.backend}: ${result.error.message}`));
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
              console.log(`  - ${chalk.yellow(model.id)} (${model.provider})${model.description ? `: ${model.description}` : ''}`);
            });
          } else {
            console.log(chalk.red(`  Error: ${result.error.message}`));
          }
        }
      }
      console.log('');
    } catch (error) {
      console.error(chalk.red(`Failed to list models: ${error instanceof Error ? error.message : String(error)}`));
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
