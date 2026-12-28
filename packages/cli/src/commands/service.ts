/** `office service install`: run the daemon and the web UI under systemd. */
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
import { webEntry } from '../web-entry';
import { webRecordFile } from '../web-server';

const UNIT = 'ai-office.service';
const WEB_UNIT = 'ai-office-web.service';
const SYSTEM_UNITS = '/etc/systemd/system';

/** Where the user's own units are. */
const userUnits = (env: NodeJS.ProcessEnv) =>
  path.join(
    env['XDG_CONFIG_HOME'] ?? path.join(env['HOME'] ?? os.homedir(), '.config'),
    'systemd',
    'user'
  );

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

/** The command line of a unit: each word quoted. */
const commandLine = (words: string[]) =>
  words.map(word => quoted(word).replace(/\$/g, '$$$$')).join(' ');

const wantedBy = (user: string | undefined) =>
  user === undefined ? 'default.target' : 'multi-user.target';

export function systemdUnit(settings: UnitSettings): string {
  const { node, entry, home, user } = settings;
  return `# Written by \`ai-office office service install\`
[Unit]
Description=AI.Office daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
${user === undefined ? '' : `User=${user}\n`}ExecStart=${commandLine([node, entry])}
Environment=${quoted(`AI_OFFICE_HOME=${home}`)}
Environment=${quoted(`PATH=${settings.path}`)}
# API keys named by api_key_env, one NAME=value per line
EnvironmentFile=-${path.join(home, 'environment').replace(/%/g, '%%')}
Restart=on-failure
RestartSec=5
# Running turns are wound down first
TimeoutStopSec=120

[Install]
WantedBy=${wantedBy(user)}
`;
}

/**
 * The web UI's unit. It isn't tied to the daemon's: the page says itself that
 * the daemon is away, and finds it again. The API keys are not for it.
 */
export function webUnit(
  settings: Omit<UnitSettings, 'path'> & {
    /** Its own settings, as `start --web` takes them from the environment. */
    env?: Record<string, string>;
  }
): string {
  const { node, entry, home, user, env = {} } = settings;
  const variables = Object.entries({ AI_OFFICE_HOME: home, ...env });
  return `# Written by \`ai-office office service install\`
[Unit]
Description=AI.Office web UI
After=network-online.target ${UNIT}
Wants=network-online.target

[Service]
Type=simple
${user === undefined ? '' : `User=${user}\n`}ExecStart=${commandLine([node, entry, '--record', webRecordFile(home)])}
${variables.map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`).join('\n')}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=${wantedBy(user)}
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

/**
 * The services installed for this home folder: those of the user, which the
 * CLI can start, or of the system, which start with the machine.
 */
export function installedServices(
  home: string,
  env: NodeJS.ProcessEnv
): { own: boolean; names: string[] } | undefined {
  const folders = [userUnits(env), SYSTEM_UNITS];
  for (const folder of folders) {
    const names = [UNIT, WEB_UNIT].filter(name => {
      try {
        return fs
          .readFileSync(path.join(folder, name), 'utf8')
          .includes(quoted(`AI_OFFICE_HOME=${home}`));
      } catch {
        return false;
      }
    });
    if (names.includes(UNIT)) return { own: folder !== SYSTEM_UNITS, names };
  }
  return undefined;
}

interface Options {
  user?: boolean;
  runAs?: string;
  print?: boolean;
  web: boolean;
}

interface Unit {
  file: string;
  unit: string;
}

/** What the environment sets for the web UI's server; see its README. */
function webSettings(env: NodeJS.ProcessEnv): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    const own =
      name.startsWith('AI_OFFICE_WEB_') || name === 'AI_OFFICE_DAEMON';
    if (own && value !== undefined && value !== '') found[name] = value;
  }
  return found;
}

/** The units to write into a folder, and the settings they share. */
function units(
  folder: string,
  settings: Omit<UnitSettings, 'entry'>,
  web: Record<string, string> | undefined
): Unit[] {
  const written = [
    {
      file: path.join(folder, UNIT),
      unit: systemdUnit({ ...settings, entry: daemonEntry() }),
    },
  ];
  if (web !== undefined) {
    written.push({
      file: path.join(folder, WEB_UNIT),
      unit: webUnit({ ...settings, entry: webEntry(), env: web }),
    });
  }
  return written;
}

function plan(context: CommandContext, options: Options) {
  const { env } = context.environment;
  const web = options.web ? webSettings(env) : undefined;
  const base = {
    node: process.execPath,
    path: env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
  };
  if (options.user === true) {
    if (options.runAs !== undefined) {
      throw new UsageError('A user service runs as you: leave out --run-as');
    }
    return {
      units: units(userUnits(env), { ...base, home: context.home }, web),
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
    units: units(SYSTEM_UNITS, { ...base, home, user }, web),
    systemctl: 'sudo systemctl',
  };
}

async function install(context: CommandContext, options: Options) {
  const { units, systemctl } = plan(context, options);
  if (options.print === true) {
    return {
      data: { units },
      text: units.flatMap(({ file, unit }) => [`# ${file}`, unit]),
    };
  }
  const write = async () => {
    for (const { file, unit } of units) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, unit, { mode: 0o644 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
        throw new UsageError(
          `Can't write ${file}: run with sudo, or use --user for a service of your own`
        );
      }
    }
    const names = units.map(({ file }) => path.basename(file)).join(' ');
    const next = [
      `${systemctl} daemon-reload`,
      `${systemctl} enable --now ${names}`,
      ...(options.user === true ? ['loginctl enable-linger'] : []),
    ];
    return {
      data: { files: units.map(({ file }) => file), next },
      text: [
        ...units.map(({ file }) => chalk.green(`Wrote ${file}`)),
        'Stop an office started by hand (ai-office stop), then:',
        ...next.map(line => `  ${line}`),
      ],
    };
  };
  const changed = units
    .filter(
      ({ file, unit }) =>
        fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== unit
    )
    .map(({ file }) => file);
  return changed.length > 0
    ? context.ifConfirmed(`replace ${changed.join(' and ')}`, write)
    : write();
}

export function registerServiceCommand(office: Command, run: Runner) {
  office
    .command('service')
    .description('Run the office as a service of this machine')
    .command('install')
    .description('Write systemd units for the daemon and the web UI')
    .option('--user', 'A service of your own, without root')
    .option('--run-as <account>', 'The account a system service runs as')
    .option('--print', 'Show the units instead of writing them')
    .option('--no-web', 'Only the daemon')
    .action(
      run.action((context: CommandContext, options: Options) =>
        install(context, options)
      )
    );
}
