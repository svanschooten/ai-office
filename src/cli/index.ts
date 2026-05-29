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
import { ModelInfo } from '../shared/types';

/**
 * Helper to get project root
 */
function getProjectRoot() {
  return path.join(__dirname, '..', '..');
}

/**
 * Helper to find task root directory
 */
function findTaskRoot(startPath: string = process.cwd()): string | null {
  let currentPath = startPath;
  const root = path.parse(currentPath).root;
  while (currentPath !== root) {
    const taskMdPath = path.join(currentPath, '.ai-office', 'task.md');
    if (fs.existsSync(taskMdPath)) {
      return currentPath;
    }
    currentPath = path.dirname(currentPath);
  }
  // Check root as well
  const taskMdPath = path.join(currentPath, '.ai-office', 'task.md');
  if (fs.existsSync(taskMdPath)) {
    return currentPath;
  }
  return null;
}

/**
 * Helper to get task ID from task root
 */
function getTaskIdFromRoot(taskRoot: string): string | null {
  const taskMdPath = path.join(taskRoot, '.ai-office', 'task.md');
  if (fs.existsSync(taskMdPath)) {
    const content = fs.readFileSync(taskMdPath, 'utf8');
    const match = content.match(/ID:\s*([^\n\r]+)/);
    if (match && match[1]) return match[1].trim();
  }
  return null;
}

/**
 * Helper to get task ID from CWD
 */
function getTaskIdFromCwd(): string | null {
  const root = findTaskRoot();
  return root ? getTaskIdFromRoot(root) : null;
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
 * Start command: Initializes and starts the AI.Office daemon
 */
program
  .command('start')
  .description('Start the AI.Office daemon')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      if (await client.isRunning()) {
        return Logger.warn('AI.Office daemon is already running');
      }

      Logger.info('Starting AI.Office daemon...');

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
          Logger.info('AI.Office daemon is now running');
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
  .option('--name <name>', 'Name of the task')
  .option('--dir <dir>', 'Root directory for the task (defaults to CWD)')
  .action(async (description: string, options) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      const rootDirectory = options.dir
        ? path.resolve(options.dir)
        : process.cwd();

      const { taskId, taskUrl } = await client.submitTask({
        description,
        name: options.name,
        rootDirectory,
      });

      Logger.info(`Task created with ID: ${taskId}`);
      if (taskUrl) {
        Logger.info(`Task document created at: ${taskUrl}`);
      }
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
  .command('approve [teamId]')
  .description('Approve a team proposal')
  .action(async (teamId?: string) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      let actualTeamId = teamId;
      if (!actualTeamId) {
        const taskId = getTaskIdFromCwd();
        if (taskId) {
          actualTeamId = `team-${taskId}`;
        }
      }

      if (!actualTeamId) {
        return Logger.error('Team ID required (not in a task root directory)');
      }

      await client.approveTeam(actualTeamId);
      Logger.info(`Team ${actualTeamId} approved`);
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
  .command('reject [teamId]')
  .description('Reject a team proposal')
  .action(async (teamId?: string) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      let actualTeamId = teamId;
      if (!actualTeamId) {
        const taskId = getTaskIdFromCwd();
        if (taskId) {
          actualTeamId = `team-${taskId}`;
        }
      }

      if (!actualTeamId) {
        return Logger.error('Team ID required (not in a task root directory)');
      }

      await client.rejectTeam(actualTeamId);
      Logger.info(`Team ${actualTeamId} rejected`);
    } catch (error) {
      Logger.error('Failed to reject team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Plan approval command: Approves a task plan
 */
program
  .command('approve-plan [taskId]')
  .description('Approve the execution plan for a task')
  .action(async (id?: string) => {
    try {
      const taskId = id || getTaskIdFromCwd();
      if (!taskId) {
        return Logger.error('Task ID required (not in a task root directory)');
      }
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      await client.approvePlan(taskId);
      Logger.info(`Plan for task ${taskId} approved`);
    } catch (error) {
      Logger.error('Failed to approve plan', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Backend commands
 */
const backend = program.command('backend').description('Manage backends');

backend
  .command('list')
  .description('List all configured backends')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      const backends = await client.listBackends();
      console.table(backends);
    } catch (error) {
      Logger.error('Failed to list backends', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

backend
  .command('add <id>')
  .description('Add a new backend')
  .option(
    '--type <type>',
    'Backend type (ollama, openai, anthropic, openai-compatible)'
  )
  .option('--url <url>', 'Backend URL')
  .option('--api-key <key>', 'API key')
  .action(async (id, options) => {
    try {
      const client = DaemonClient.getInstance();
      const config: any = {
        type: options.type,
      };
      if (options.url) config.url = options.url;
      if (options.apiKey) config.api_key = options.apiKey;

      const added = await client.addBackend(id, config);
      Logger.info(`Backend ${id} added successfully`);
      console.log(JSON.stringify(added, null, 2));
    } catch (error) {
      Logger.error('Failed to add backend', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

backend
  .command('get <id>')
  .description('Get backend details')
  .action(async id => {
    try {
      const client = DaemonClient.getInstance();
      const b = await client.getBackend(id);
      console.log(JSON.stringify(b, null, 2));
    } catch (error) {
      Logger.error('Failed to get backend', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

backend
  .command('update <id> <config>')
  .description('Update backend configuration (JSON string)')
  .action(async (id, configStr) => {
    try {
      const client = DaemonClient.getInstance();
      const config = JSON.parse(configStr);
      const updated = await client.updateBackend(id, config);
      Logger.info('Backend updated successfully');
      console.log(JSON.stringify(updated, null, 2));
    } catch (error) {
      Logger.error('Failed to update backend', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Additional Task commands
 */
taskCommand
  .command('list')
  .description('List all tasks')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      const tasks = await client.listTasks();
      console.table(tasks);
    } catch (error) {
      Logger.error('Failed to list tasks', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

taskCommand
  .command('get [id]')
  .description('Get task details')
  .action(async (id?: string) => {
    try {
      const taskId = id || getTaskIdFromCwd();
      if (!taskId) {
        return Logger.error('Task ID required (not in a task root directory)');
      }
      const client = DaemonClient.getInstance();
      const t = await client.getTask(taskId);
      console.log(JSON.stringify(t, null, 2));
    } catch (error) {
      Logger.error('Failed to get task', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

taskCommand
  .command('update [id] <update>')
  .description('Update task details (JSON string)')
  .action(async (id?: string, updateStr?: string) => {
    try {
      // Handle the case where id is omitted and run in task root
      let actualId = id;
      let actualUpdateStr = updateStr;

      if (id && !updateStr && getTaskIdFromCwd()) {
        actualUpdateStr = id;
        actualId = getTaskIdFromCwd()!;
      }

      if (!actualId || !actualUpdateStr) {
        return Logger.error('Task ID and update JSON are required');
      }

      const client = DaemonClient.getInstance();
      const update = JSON.parse(actualUpdateStr);
      const updated = await client.updateTask(actualId, update);
      Logger.info('Task updated successfully');
      console.log(JSON.stringify(updated, null, 2));
    } catch (error) {
      Logger.error('Failed to update task', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

taskCommand
  .command('pause [id]')
  .description('Pause a task')
  .action(async (id?: string) => {
    try {
      const taskId = id || getTaskIdFromCwd();
      if (!taskId) {
        return Logger.error('Task ID required (not in a task root directory)');
      }
      const client = DaemonClient.getInstance();
      await client.pauseTask(taskId);
      Logger.info(`Task ${taskId} paused`);
    } catch (error) {
      Logger.error('Failed to pause task', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

taskCommand
  .command('delete [id]')
  .description('Delete a task')
  .action(async (id?: string) => {
    try {
      const taskId = id || getTaskIdFromCwd();
      if (!taskId) {
        return Logger.error('Task ID required (not in a task root directory)');
      }
      const client = DaemonClient.getInstance();
      await client.deleteTask(taskId);
      Logger.info(`Task ${taskId} deleted`);
    } catch (error) {
      Logger.error('Failed to delete task', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

taskCommand
  .command('re-evaluate [id]')
  .description(
    'Tell the CEO to re-evaluate the task and team proposal based on the updated task.md'
  )
  .action(async (id?: string) => {
    try {
      const taskId = id || getTaskIdFromCwd();
      if (!taskId) {
        return Logger.error('Task ID required (not in a task root directory)');
      }
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }
      await client.reEvaluateTask(taskId);
      Logger.info(`Task ${taskId} re-evaluation started`);
    } catch (error) {
      Logger.error('Failed to re-evaluate task', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

const teamGroup = taskCommand.command('team').description('Manage task team');

teamGroup
  .command('get <taskId>')
  .description('Get the team for a task')
  .action(async taskId => {
    try {
      const client = DaemonClient.getInstance();
      const t = await client.getTaskTeam(taskId);
      console.log(JSON.stringify(t, null, 2));
    } catch (error) {
      Logger.error('Failed to get task team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

teamGroup
  .command('update <taskId> <update>')
  .description('Update the team for a task (JSON string)')
  .action(async (taskId, updateStr) => {
    try {
      const client = DaemonClient.getInstance();
      const update = JSON.parse(updateStr);
      const updated = await client.updateTaskTeam(taskId, update);
      Logger.info('Task team updated successfully');
      console.log(JSON.stringify(updated, null, 2));
    } catch (error) {
      Logger.error('Failed to update task team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Questions command
 */
program
  .command('questions')
  .description('List incoming questions and approval requests')
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      const questions = await client.listQuestions();
      if (questions.length === 0) {
        Logger.info('No incoming questions or approval requests.');
      } else {
        console.table(questions);
      }
    } catch (error) {
      Logger.error('Failed to list questions', {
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
