/**
 * Shortcuts on Windows for an office in WSL. Each starts a small script on the
 * Linux side through `wslg.exe`, which opens no window and stays until the
 * script ends: WSL stops, services included, soon after the last program that
 * Windows started in it has ended.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { UsageError } from './errors';

/** Its names on Windows, in the Start menu and among what starts with it. */
const NAME = 'AI.Office';

export const launcherFile = (home: string) =>
  path.join(home, 'windows-start.sh');

export interface LauncherSettings {
  node: string;
  cli: string;
  home: string;
  path: string;
}

const shellQuoted = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
const powershellQuoted = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** The script on the Linux side: runs the CLI, and shows what went wrong. */
export function launcherScript(settings: LauncherSettings): string {
  const { node, cli, home } = settings;
  return `#!/bin/sh
# Written by \`ai-office office shortcut\`, for its shortcuts on Windows
export AI_OFFICE_HOME=${shellQuoted(home)}
export PATH=${shellQuoted(settings.path)}
# API keys named by api_key_env, one NAME=value per line
keys=${shellQuoted(path.join(home, 'environment'))}
[ -f "$keys" ] && keys="--env-file=$keys" || keys=
said=$(${shellQuoted(node)} \${keys:+"$keys"} ${shellQuoted(cli)} "$@" 2>&1) && exit 0
# There is no window to say it in
AI_OFFICE_SAID="$said" WSLENV=AI_OFFICE_SAID powershell.exe -NoProfile -Command 'Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show($env:AI_OFFICE_SAID, "${NAME}")'
exit 1
`;
}

export interface ShortcutSettings {
  distro: string;
  launcher: string;
  /** Also start the office when the user signs in to Windows. */
  atSignIn: boolean;
  /** The icon file, in base64. */
  icon?: string | undefined;
}

/** What the PowerShell scripts below share. */
const PLACES = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) '${NAME}.lnk'
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) '${NAME}.lnk'
$folder = Join-Path $env:LOCALAPPDATA '${NAME}'
$icon = Join-Path $folder 'office.ico'`;

/** Makes the shortcuts, and prints where they are. */
export function shortcutScript(settings: ShortcutSettings): string {
  const { distro, launcher, atSignIn, icon } = settings;
  // wslg.exe finds no distribution by a quoted name
  if (!/^[\w.-]+$/.test(distro)) {
    throw new UsageError(`A shortcut can't name this distribution: ${distro}`);
  }
  // Linux's shell reads it, inside double quotes
  if (/["$`\\\n\r]/.test(launcher)) {
    throw new UsageError(`A shortcut can't name this folder: ${launcher}`);
  }
  const args = (command: string) =>
    powershellQuoted(`-d ${distro} --cd ~ -- "${launcher}" ${command}`);
  return `${PLACES}
$wslg = (Get-Command wslg.exe -ErrorAction SilentlyContinue).Source
if (-not $wslg) { [Console]::Error.WriteLine('wslg.exe is not there. Update WSL in a Windows terminal: wsl --update'); exit 1 }
${
  icon === undefined
    ? ''
    : `[void](New-Item -ItemType Directory -Force $folder)
[IO.File]::WriteAllBytes($icon, [Convert]::FromBase64String('${icon}'))
`
}$shell = New-Object -ComObject WScript.Shell
function Save-Shortcut($file, $arguments, $description) {
  $link = $shell.CreateShortcut($file)
  $link.TargetPath = $wslg
  $link.Arguments = $arguments
  $link.WorkingDirectory = $env:USERPROFILE
  $link.Description = $description
  if (Test-Path $icon) { $link.IconLocation = "$icon,0" }
  $link.Save()
  $file
}
Save-Shortcut $menu ${args('open --start --stay')} 'Start the office and open it in the browser'
${
  atSignIn
    ? `Save-Shortcut $startup ${args('start --web --stay')} 'Start the office'`
    : 'Remove-Item $startup -ErrorAction SilentlyContinue'
}
exit 0
`;
}

/** Removes what the script above made, and prints which shortcuts it found. */
export const REMOVE_SCRIPT = `${PLACES}
foreach ($file in $menu, $startup) { if (Test-Path $file) { Remove-Item $file; $file } }
Remove-Item $icon -ErrorAction SilentlyContinue
if ((Test-Path $folder) -and -not (Get-ChildItem $folder)) { Remove-Item $folder }
exit 0
`;

/** Run a script in Windows's PowerShell; returns the lines it prints. */
export async function runOnWindows(
  script: string,
  env: NodeJS.ProcessEnv
): Promise<string[]> {
  const encoded = Buffer.from(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`,
    'utf16le'
  ).toString('base64');
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { env, timeout: 60_000 }
    );
    return stdout.split(/\r?\n/).filter(line => line !== '');
  } catch (error) {
    const { code, stderr } = error as { code?: unknown; stderr?: string };
    throw new UsageError(
      code === 'ENOENT'
        ? 'powershell.exe is not on the PATH: run this in WSL, where Windows programs can be started'
        : `Windows refused: ${(stderr ?? '').trim() || String(error)}`
    );
  }
}

/** The web UI's icon, if it is installed with one. */
export function officeIcon(webEntry: string): string | undefined {
  const file = path.join(path.dirname(webEntry), '../dist/office.ico');
  return fs.existsSync(file)
    ? fs.readFileSync(file).toString('base64')
    : undefined;
}
