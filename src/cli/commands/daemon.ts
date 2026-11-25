import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';
import { DaemonClient } from '../../api/client';
import { getProjectIdFromCwd } from '../utils';
import { getLogsDir } from '../../core/paths';
import { packageRoot } from '../../config/defaults';

async function startDaemon() {
  console.log(chalk.blue('Starting AI.Office daemon...'));

  const logsDir = getLogsDir();
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }
  const logPath = path.join(logsDir, 'log.txt');
  const out = fs.openSync(logPath, 'a');
  const err = fs.openSync(logPath, 'a');

  // The built daemon entry point, also when the CLI runs from src/ with tsx
  const daemonPath = path.join(packageRoot(), 'dist', 'server.js');

  const subprocess = spawn('node', [daemonPath], {
    detached: true,
    stdio: ['ignore', out, err],
  });

  subprocess.unref();

  console.log(chalk.green('Daemon started in background.'));
  console.log(`Logs available at: ${logPath}`);
}

/** What the scheduler runs and what waits for capacity. */
async function printScheduler(client: DaemonClient) {
  try {
    const { scheduler } = await client.getStatus();
    if (scheduler === undefined) return;
    console.log(
      `Turns running: ${scheduler.running.length}, waiting for capacity: ${scheduler.waiting.length}`
    );
    for (const fault of scheduler.faults ?? []) {
      console.log(
        chalk.red(
          `Backend ${fault.backend} can't be used (${fault.failure.reason}). Fix it, then: ai-office backend resume ${fault.backend}`
        )
      );
    }
    if (scheduler.queuedProjects.length > 0) {
      console.log(
        chalk.yellow(
          `Queued for a team slot: ${scheduler.queuedProjects.join(', ')}`
        )
      );
    }
  } catch {
    // Health already answered; the details are optional
  }
}

async function checkStatus(client: DaemonClient, showProject: boolean = false) {
  let daemonRunning = false;
  try {
    await client.getHealth();
    console.log(chalk.green('Daemon is running and responsive.'));
    daemonRunning = true;
  } catch {
    console.log(chalk.red('Daemon is not running or not responsive.'));
  }

  if (daemonRunning) await printScheduler(client);

  if (showProject && daemonRunning) {
    const projectId = await getProjectIdFromCwd();
    if (projectId) {
      try {
        const projectData = await client.getProject(projectId);
        if (projectData?.id) {
          console.log(
            chalk.blue(`\nCurrent Project: ${projectData.name || 'Unnamed'}`)
          );
          console.log(`ID: ${projectData.id}`);
          console.log(`Status: ${chalk.cyan(projectData.status)}`);
        }
      } catch {
        // Silently ignore project errors if just checking global status
      }
    }
  }
}

export function registerDaemonCommands(program: Command, client: DaemonClient) {
  const daemon = program
    .command('daemon')
    .description('Manage AI.Office daemon');

  daemon
    .command('start')
    .description('Start the AI.Office daemon')
    .action(startDaemon);

  daemon
    .command('status')
    .description('Check daemon status')
    .action(() => checkStatus(client));

  daemon
    .command('stop')
    .description('Stop the AI.Office daemon')
    .action(async () => {
      try {
        const response = await client.stopDaemon();
        console.log(chalk.green(response.message));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });

  // Top-level aliases for convenience
  program
    .command('start')
    .description('Start the AI.Office daemon')
    .action(startDaemon);

  program
    .command('status')
    .description('Check AI.Office status')
    .action(() => checkStatus(client, true));

  program
    .command('stop')
    .description('Stop the AI.Office daemon')
    .action(async () => {
      try {
        const response = await client.stopDaemon();
        console.log(chalk.green(response.message));
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : String(error)}`
          )
        );
        process.exit(1);
      }
    });
}
