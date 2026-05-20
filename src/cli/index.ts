#!/usr/bin/env node

/**
 * CLI entry point for AI.Office
 * 
 * This is the main entry point for the command-line interface.
 */

import { Command } from 'commander';
import chalk from 'chalk';

// Create the main program
const program = new Command();

// Set up the program metadata
program
  .name('ai-office')
  .description('A hierarchical multi-agent orchestration system')
  .version('0.1.0');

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

// Add placeholder commands that will be implemented later
program
  .command('start')
  .description('Start the CEO agent')
  .action(() => {
    console.log(chalk.yellow('Not implemented yet'));
  });

program
  .command('status')
  .description('Show office status')
  .action(() => {
    console.log(chalk.yellow('Not implemented yet'));
  });

// Parse command line arguments
program.parse();
