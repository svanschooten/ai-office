/** Which desktop the office runs on, and starting a program there. */
import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';

export type DesktopKind = 'windows' | 'wsl' | 'macos' | 'linux';

/** A program and what it gets; nothing goes through a shell. */
export interface Command {
  program: string;
  args: string[];
  /** Its exit code says nothing: Windows' Explorer always gives 1. */
  anyExit?: boolean | undefined;
}

/** What the office asks of the computer; a test gives its own. */
export interface System {
  platform: NodeJS.Platform;
  /** Of the kernel: how WSL shows itself, also to a service. */
  release: string;
  env: NodeJS.ProcessEnv;
  home: string;
  exists: (file: string) => boolean;
  /** Run something that ends at once; returns what it prints. */
  run: (program: string, args: string[]) => Promise<Buffer>;
  /** Start something that may stay; whether that seems to have worked. */
  start: (command: Command) => Promise<boolean>;
}

const RUN_TIMEOUT_MS = 10_000;
/** How long a program that fails gets to say so. */
const FAILS_WITHIN_MS = 1000;

/**
 * What a program of the desktop needs. Not all the office has: its variables
 * hold API keys, and an editor runs extensions.
 */
const PASSED_ON =
  /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|TMPDIR|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_\w+|DBUS_SESSION_BUS_ADDRESS|DESKTOP_SESSION|WSL_INTEROP|WSL_DISTRO_NAME|SystemRoot|SystemDrive|windir|TEMP|TMP|USERPROFILE|USERNAME|USERDOMAIN|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|ALLUSERSPROFILE|ProgramData|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|PUBLIC|PATHEXT|ComSpec|OS|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i;

export const desktopEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([name]) => PASSED_ON.test(name))
  );

export function thisSystem(): System {
  const env = desktopEnv(process.env);
  return {
    platform: process.platform,
    release: os.release(),
    env,
    home: os.homedir(),
    exists: fs.existsSync,
    run: async (program, args) =>
      (
        await promisify(execFile)(program, args, {
          env,
          cwd: path.parse(program).root,
          timeout: RUN_TIMEOUT_MS,
          encoding: 'buffer',
          windowsHide: true,
        })
      ).stdout,
    start: command => start(command, env),
  };
}

function start(
  { program, args, anyExit }: Command,
  env: NodeJS.ProcessEnv
): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(program, args, {
      detached: true,
      stdio: 'ignore',
      env,
      // Never the project's: Windows looks for libraries where one starts
      cwd: path.dirname(program),
    });
    const timer = setTimeout(() => finish(true), FAILS_WITHIN_MS);
    const finish = (worked: boolean) => {
      clearTimeout(timer);
      resolve(worked);
    };
    child.once('error', () => finish(false));
    child.once('exit', code => finish(anyExit === true || code === 0));
    child.unref();
  });
}

/** The full path of a program on the `PATH`. */
export function onPath(
  { env, exists }: Pick<System, 'env' | 'exists'>,
  program: string
): string | undefined {
  return (env['PATH'] ?? '')
    .split(path.delimiter)
    .filter(dir => path.isAbsolute(dir))
    .map(dir => path.join(dir, program))
    .find(exists);
}

/** The desktop of this computer, or why there is none to open a file on. */
export function desktopOf(system: System): DesktopKind | { why: string } {
  const { platform, release, env, exists } = system;
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  // A container on WSL has its kernel too, but not its programs
  if (/microsoft/i.test(release) && exists('/usr/bin/wslpath')) return 'wsl';
  if (exists('/.dockerenv') || exists('/run/.containerenv')) {
    return {
      why: 'The office runs in a container, which has no desktop to open a file on',
    };
  }
  const isSet = (name: string) => (env[name] ?? '') !== '';
  return isSet('DISPLAY') || isSet('WAYLAND_DISPLAY')
    ? 'linux'
    : {
        why: 'The office was started where it sees no desktop. Start it again from a terminal on the desktop',
      };
}
