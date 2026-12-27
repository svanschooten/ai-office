/** `office service install`: run the daemon under systemd. */
import { Command } from 'commander';
import chalk from 'chalk';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getAIOfficeHome } from '@svanschooten/ai-office-core/paths';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { daemonEntry } from '../daemon-entry';
import { UsageError } from '../errors';

const UNIT = 'ai-office.service';

export interface UnitSettings {
  node: string;
  entry: string;
  home: string;
  path: string;
  /** The account of a system service; a user service has its owner's. */
  user?: string | undefined;
}

/** A value inside a quoted word of a unit file. */
function quoted(value: string): string {
  if (/[\n\r]/.test(value)) {
    throw new UsageError('A path in a unit file can not hold a line break');
  }
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    // systemd expands these
    .replace(/%/g, '%%');
  return `"${escaped}"`;
}

export function systemdUnit(settings: UnitSettings): string {
  const { node, entry, home, user } = settings;
  const command = [node, entry]
    .map(word => quoted(word).replace(/\$/g, '$$$$'))
    .join(' ');
  return `# Written by \`ai-office office service install\`
[Unit]
Description=AI.Office daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
${user === undefined ? '' : `User=${user}\n`}ExecStart=${command}
Environment=${quoted(`AI_OFFICE_HOME=${home}`)}
Environment=${quoted(`PATH=${settings.path}`)}
# API keys named by api_key_env, one NAME=value per line
EnvironmentFile=-${path.join(home, 'environment').replace(/%/g, '%%')}
Restart=on-failure
RestartSec=5
# Running turns are wound down first
TimeoutStopSec=120

[Install]
WantedBy=${user === undefined ? 'default.target' : 'multi-user.target'}
`;
}

/** An account's home folder, from the system's list of users. */
function homeOf(user: string): string | undefined {
  if (user === os.userInfo().username) return os.homedir();
  const line = fs
    .readFileSync('/etc/passwd', 'utf8')
    .split('\n')
    .find(l => l.startsWith(`${user}:`));
  return line?.split(':')[5];
}

interface Options {
  user?: boolean;
  runAs?: string;
  print?: boolean;
}

function plan(context: CommandContext, options: Options) {
  const { env } = context.environment;
  const base = {
    node: process.execPath,
    entry: daemonEntry(),
    path: env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
  };
  if (options.user === true) {
    if (options.runAs !== undefined) {
      throw new UsageError('A user service runs as you: leave out --run-as');
    }
    const config =
      env['XDG_CONFIG_HOME'] ??
      path.join(env['HOME'] ?? os.homedir(), '.config');
    return {
      file: path.join(config, 'systemd', 'user', UNIT),
      unit: systemdUnit({ ...base, home: context.home }),
      systemctl: 'systemctl --user',
    };
  }
  const user = options.runAs ?? env['SUDO_USER'] ?? os.userInfo().username;
  if (!/^[a-z_][a-z0-9_.-]*\$?$/i.test(user)) {
    throw new UsageError(`Not a user name: ${user}`);
  }
  // The daemon runs workers: root would give them the machine
  if (user === 'root') {
    throw new UsageError('Name an ordinary account with --run-as');
  }
  // Under sudo the environment is root's, and so is its home folder
  const accountHome = homeOf(user);
  const home =
    env['AI_OFFICE_HOME'] !== undefined && env['AI_OFFICE_HOME'] !== ''
      ? getAIOfficeHome(env)
      : accountHome === undefined
        ? undefined
        : path.join(accountHome, '.ai-office');
  if (home === undefined) {
    throw new UsageError(
      `No home folder known for ${user}: set AI_OFFICE_HOME`
    );
  }
  return {
    file: path.join('/etc/systemd/system', UNIT),
    unit: systemdUnit({ ...base, home, user }),
    systemctl: 'sudo systemctl',
  };
}

async function install(context: CommandContext, options: Options) {
  const { file, unit, systemctl } = plan(context, options);
  if (options.print === true) {
    return { data: { file, unit }, text: unit.trimEnd() };
  }
  const write = async () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, unit, { mode: 0o644 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
      throw new UsageError(
        `Can't write ${file}: run with sudo, or use --user for a service of your own`
      );
    }
    const next = [
      `${systemctl} daemon-reload`,
      `${systemctl} enable --now ${UNIT}`,
      ...(options.user === true ? ['loginctl enable-linger'] : []),
    ];
    return {
      data: { file, next },
      text: [
        chalk.green(`Wrote ${file}`),
        'Stop a daemon started by hand (ai-office stop), then:',
        ...next.map(line => `  ${line}`),
      ],
    };
  };
  return fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== unit
    ? context.ifConfirmed(`replace ${file}`, write)
    : write();
}

export function registerServiceCommand(office: Command, run: Runner) {
  office
    .command('service')
    .description('Run the daemon as a service of this machine')
    .command('install')
    .description('Write a systemd unit for the daemon')
    .option('--user', 'A service of your own, without root')
    .option('--run-as <account>', 'The account a system service runs as')
    .option('--print', 'Show the unit instead of writing it')
    .action(
      run.action((context: CommandContext, options: Options) =>
        install(context, options)
      )
    );
}
