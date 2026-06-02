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
import { getAIOfficeHome, getConfigDir } from '../shared/paths';

/**
 * Helper to get project root
 */
function getProjectRoot() {
  return path.join(__dirname, '..', '..');
}

/**
 * Helper to find project root directory
 */
function findAIOfficeProjectRoot(
  startPath: string = process.cwd()
): string | null {
  let currentPath = startPath;
  const root = path.parse(currentPath).root;
  while (currentPath !== root) {
    const projectMdPath = path.join(currentPath, '.ai-office', 'project.md');
    if (fs.existsSync(projectMdPath)) {
      return currentPath;
    }
    currentPath = path.dirname(currentPath);
  }
  // Check root as well
  const projectMdPath = path.join(currentPath, '.ai-office', 'project.md');
  if (fs.existsSync(projectMdPath)) {
    return currentPath;
  }
  return null;
}

/**
 * Helper to get project ID from project root
 */
function getProjectIdFromRoot(projectRoot: string): string | null {
  const projectMdPath = path.join(projectRoot, '.ai-office', 'project.md');

  if (fs.existsSync(projectMdPath)) {
    const content = fs.readFileSync(projectMdPath, 'utf8');
    const match = content.match(/ID:\s*([^\n\r]+)/);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

/**
 * Helper to get project ID from CWD
 */
function getProjectIdFromCwd(): string | null {
  const root = findAIOfficeProjectRoot();
  return root ? getProjectIdFromRoot(root) : null;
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
      const aiOfficeHome = getAIOfficeHome();
      if (!fs.existsSync(aiOfficeHome)) {
        fs.mkdirSync(aiOfficeHome, {
          recursive: true,
        });
      }

      const logPath = path.join(aiOfficeHome, 'log');
      const out = fs.openSync(logPath, 'a');
      const err = fs.openSync(logPath, 'a');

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
        'Daemon started but could not verify status. Check ~/.ai-office/log for details.'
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
        `Current Project: ${status.currentProjectId || chalk.gray('None')}`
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
 * Project command: Group for project management
 */
const projectCommand = program
  .command('project')
  .description('Manage projects');

/**
 * Project create command: Submits a new project to the CEO
 */
projectCommand
  .command('create <description>')
  .description('Create a new project by providing a high-level description')
  .option(
    '--name <name>',
    'Formal name of the project (CEO will generate one if not provided)'
  )
  .option(
    '--dir <dir>',
    'Root directory for the project (defaults to current directory)'
  )
  .action(async (description: string, options) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      const rootDirectory = options.dir
        ? path.resolve(options.dir)
        : process.cwd();

      const { projectId, projectUrl } = await client.submitProject({
        description,
        name: options.name,
        rootDirectory,
      });

      Logger.info(`Project created with ID: ${projectId}`);
      if (projectUrl) {
        Logger.info(`Project document created at: ${projectUrl}`);
      }
      Logger.info('The CEO will analyze the project and propose a team.');
    } catch (error) {
      Logger.error('Failed to create project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Team approval command: Approves a team proposal
 */
program
  .command('approve [teamId]')
  .description(
    'Approve a team proposal suggested by the CEO. If teamId is omitted, it attempts to find a project in the current directory.'
  )
  .action(async (teamId?: string) => {
    try {
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      let actualTeamId = teamId;
      if (!actualTeamId) {
        const projectId = getProjectIdFromCwd();
        if (projectId) {
          actualTeamId = `team-${projectId}`;
        }
      }

      if (!actualTeamId) {
        return Logger.error(
          'Team ID required (not in a project root directory)'
        );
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
        const projectId = getProjectIdFromCwd();
        if (projectId) {
          actualTeamId = `team-${projectId}`;
        }
      }

      if (!actualTeamId) {
        return Logger.error(
          'Team ID required (not in a project root directory)'
        );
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
 * Plan approval command: Approves a project plan
 */
program
  .command('approve-plan [projectId]')
  .description(
    'Approve the proposed execution plan for a project. Workers will begin execution after approval.'
  )
  .action(async (id?: string) => {
    try {
      const projectId = id || getProjectIdFromCwd();
      if (!projectId) {
        return Logger.error(
          'Project ID required (not in a project root directory)'
        );
      }
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }

      await client.approveProjectPlan(projectId);
      Logger.info(`Plan for project ${projectId} approved`);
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
  .description('Add a new LLM backend configuration')
  .option(
    '--type <type>',
    'Provider type: ollama, openai, anthropic, or openai-compatible'
  )
  .option(
    '--url <url>',
    'Base URL for the API (required for ollama and openai-compatible)'
  )
  .option(
    '--api-key <key>',
    'API key for authentication (required for openai, anthropic, and openai-compatible)'
  )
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
 * Additional Project commands
 */
projectCommand
  .command('list')
  .description(
    'List all projects managed by the office and their current statuses'
  )
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      const projects = await client.listProjects();
      console.table(projects);
    } catch (error) {
      Logger.error('Failed to list projects', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

projectCommand
  .command('get [id]')
  .description(
    'Get detailed information about a project. Defaults to the project in the current directory if ID is omitted.'
  )
  .action(async (id?: string) => {
    try {
      const projectId = id || getProjectIdFromCwd();
      if (!projectId) {
        return Logger.error(
          'Project ID required (not in a project root directory)'
        );
      }
      const client = DaemonClient.getInstance();
      const p = await client.getProject(projectId);
      console.log(JSON.stringify(p, null, 2));
    } catch (error) {
      Logger.error('Failed to get project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

projectCommand
  .command('update [id] <update>')
  .description('Update project details (JSON string)')
  .action(async (id?: string, updateStr?: string) => {
    try {
      // Handle the case where id is omitted and run in project root
      let actualId = id;
      let actualUpdateStr = updateStr;

      if (id && !updateStr && getProjectIdFromCwd()) {
        actualUpdateStr = id;
        actualId = getProjectIdFromCwd()!;
      }

      if (!actualId || !actualUpdateStr) {
        return Logger.error('Project ID and update JSON are required');
      }

      const client = DaemonClient.getInstance();
      const update = JSON.parse(actualUpdateStr);
      const updated = await client.updateProject(actualId, update);
      Logger.info('Project updated successfully');
      console.log(JSON.stringify(updated, null, 2));
    } catch (error) {
      Logger.error('Failed to update project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

projectCommand
  .command('pause [id]')
  .description(
    'Pause project execution. All active workers for this project will be paused.'
  )
  .action(async (id?: string) => {
    try {
      const projectId = id || getProjectIdFromCwd();
      if (!projectId) {
        return Logger.error(
          'Project ID required (not in a project root directory)'
        );
      }
      const client = DaemonClient.getInstance();
      await client.pauseProject(projectId);
      Logger.info(`Project ${projectId} paused`);
    } catch (error) {
      Logger.error('Failed to pause project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

projectCommand
  .command('delete [id]')
  .description('Delete a project')
  .action(async (id?: string) => {
    try {
      const projectId = id || getProjectIdFromCwd();
      if (!projectId) {
        return Logger.error(
          'Project ID required (not in a project root directory)'
        );
      }
      const client = DaemonClient.getInstance();
      await client.deleteProject(projectId);
      Logger.info(`Project ${projectId} deleted`);
    } catch (error) {
      Logger.error('Failed to delete project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

projectCommand
  .command('re-evaluate [id]')
  .description(
    'Tell the CEO to re-evaluate the project and team proposal based on the updated project.md'
  )
  .action(async (id?: string) => {
    try {
      const projectId = id || getProjectIdFromCwd();
      if (!projectId) {
        return Logger.error(
          'Project ID required (not in a project root directory)'
        );
      }
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }
      await client.reEvaluateProject(projectId);
      Logger.info(`Project ${projectId} re-evaluation started`);
    } catch (error) {
      Logger.error('Failed to re-evaluate project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

projectCommand
  .command('resume [id]')
  .description('Resume a paused or interrupted project')
  .action(async (id?: string) => {
    try {
      const projectId = id || getProjectIdFromCwd();
      if (!projectId) {
        return Logger.error(
          'Project ID required (not in a project root directory)'
        );
      }
      const client = DaemonClient.getInstance();
      if (!(await client.isRunning())) {
        return Logger.warn('CEO agent is not running. Please start it first');
      }
      await client.resumeProject(projectId);
      Logger.info(`Project ${projectId} resumption started`);
    } catch (error) {
      Logger.error('Failed to resume project', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

const teamGroup = projectCommand
  .command('team')
  .description('Manage project team');

teamGroup
  .command('get <projectId>')
  .description('Get the team for a project')
  .action(async projectId => {
    try {
      const client = DaemonClient.getInstance();
      const t = await client.getProjectTeam(projectId);
      console.log(JSON.stringify(t, null, 2));
    } catch (error) {
      Logger.error('Failed to get project team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

teamGroup
  .command('update <projectId> <update>')
  .description('Update the team for a project (JSON string)')
  .action(async (projectId, updateStr) => {
    try {
      const client = DaemonClient.getInstance();
      const update = JSON.parse(updateStr);
      const updated = await client.updateProjectTeam(projectId, update);
      Logger.info('Project team updated successfully');
      console.log(JSON.stringify(updated, null, 2));
    } catch (error) {
      Logger.error('Failed to update project team', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Respond command
 */
program
  .command('respond <messageId> <response>')
  .description('Respond to a message in your inbox')
  .action(async (messageId, response) => {
    try {
      const client = DaemonClient.getInstance();
      await client.respondToInbox(messageId, response);
      Logger.info(`Response sent for message ${messageId}`);
    } catch (error) {
      Logger.error('Failed to respond to message', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Inbox command
 */
program
  .command('inbox')
  .description(
    'List incoming questions, approval requests, and resumption prompts'
  )
  .action(async () => {
    try {
      const client = DaemonClient.getInstance();
      const items = await client.listInbox();
      if (items.length === 0) {
        Logger.info('Your inbox is empty.');
      } else {
        console.table(items);
      }
    } catch (error) {
      Logger.error('Failed to list inbox items', {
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
        getConfigDir(projectRoot),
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
  .description('Show welcome message and system overview')
  .action(() => {
    Logger.infoC(chalk.blue.bold('Welcome to AI.Office!'));
    Logger.infoC(chalk.gray('A hierarchical multi-agent orchestration system'));
    Logger.infoC(chalk.green('Use --help to see available commands'));
  });

// Add completion command
program
  .command('completion')
  .description('Generate shell completion script (Bash/Zsh)')
  .action(() => {
    console.log(`
# AI.Office shell completion
# To enable, add 'source <(ai-office completion)' to your .bashrc or .zshrc
complete -W "start stop status project approve reject approve-plan backend inbox respond models welcome" ai-office
    `);
  });

// Parse command line arguments
program.parse();
