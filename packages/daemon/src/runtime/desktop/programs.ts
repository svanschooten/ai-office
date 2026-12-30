/** The editors and the file browser of each desktop, and how each is started. */
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EDITOR_IDS,
  type EditorId,
} from '@svanschooten/ai-office-core/desktop';
import { UnprocessableError } from '@svanschooten/ai-office-core/errors';
import { onPath, type Command, type DesktopKind, type System } from './system';

/** Below the folders Windows names by these variables. */
const ON_WINDOWS: Partial<Record<EditorId, readonly [string, string][]>> = {
  vscode: [
    ['LOCALAPPDATA', 'Programs/Microsoft VS Code/Code.exe'],
    ['ProgramFiles', 'Microsoft VS Code/Code.exe'],
  ],
  cursor: [
    ['LOCALAPPDATA', 'Programs/cursor/Cursor.exe'],
    ['ProgramFiles', 'cursor/Cursor.exe'],
  ],
  vscodium: [
    ['LOCALAPPDATA', 'Programs/VSCodium/VSCodium.exe'],
    ['ProgramFiles', 'VSCodium/VSCodium.exe'],
  ],
  zed: [['LOCALAPPDATA', 'Programs/Zed/Zed.exe']],
  sublime: [['ProgramFiles', 'Sublime Text/sublime_text.exe']],
  notepadplusplus: [
    ['ProgramFiles', 'Notepad++/notepad++.exe'],
    ['ProgramFiles(x86)', 'Notepad++/notepad++.exe'],
  ],
  notepad: [['SystemRoot', 'System32/notepad.exe']],
};

const ON_MACOS: Partial<Record<EditorId, string>> = {
  vscode: 'Visual Studio Code.app',
  cursor: 'Cursor.app',
  vscodium: 'VSCodium.app',
  zed: 'Zed.app',
  sublime: 'Sublime Text.app',
  textedit: 'TextEdit.app',
};

const ON_LINUX: Partial<Record<EditorId, readonly string[]>> = {
  vscode: ['code'],
  cursor: ['cursor'],
  vscodium: ['codium'],
  zed: ['zed', 'zeditor'],
  sublime: ['subl'],
  kate: ['kate'],
  gnome_text_editor: ['gnome-text-editor'],
  gedit: ['gedit'],
};

/**
 * File browsers of Linux desktops, for one that can't be asked to show a file.
 * Not `xdg-open`: that starts whatever a folder's default program is.
 */
const LINUX_BROWSERS = [
  'nautilus',
  'dolphin',
  'nemo',
  'thunar',
  'caja',
  'pcmanfm-qt',
  'pcmanfm',
];

/** Windows' own variables; on WSL with its folders as Linux sees them. */
async function windowsFolders(
  kind: 'windows' | 'wsl',
  system: System
): Promise<(name: string) => string | undefined> {
  if (kind === 'windows') {
    const { env } = system;
    return name =>
      Object.entries(env).find(
        ([key]) => key.toLowerCase() === name.toLowerCase()
      )?.[1];
  }
  const cmd =
    onPath(system, 'cmd.exe') ??
    (await toLinux(system, 'C:\\Windows\\System32\\cmd.exe'));
  // /u: in UTF-16, as a user's name needn't fit the terminal's characters
  const output = await system.run(cmd, ['/d', '/u', '/c', 'set']);
  const found = new Map<string, string>();
  for (const line of output.toString('utf16le').split(/\r?\n/)) {
    const [name = '', ...value] = line.split('=');
    found.set(name.toLowerCase(), value.join('='));
  }
  const folders = new Map<string, string>();
  for (const name of [
    'LOCALAPPDATA',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'SystemRoot',
  ]) {
    const value = found.get(name.toLowerCase());
    if (value !== undefined) folders.set(name, await toLinux(system, value));
  }
  return name => folders.get(name);
}

const wslpath = async (system: System, how: '-u' | '-w', file: string) =>
  (await system.run('/usr/bin/wslpath', [how, file]))
    .toString('utf8')
    .replace(/\r?\n$/, '');
const toLinux = (system: System, file: string) => wslpath(system, '-u', file);

/** The editors that are installed, the ones for code first. */
export async function findEditors(
  kind: DesktopKind,
  system: System
): Promise<Map<EditorId, string>> {
  const { exists, home } = system;
  let find: (id: EditorId) => string | undefined;
  if (kind === 'linux') {
    find = id =>
      ON_LINUX[id]
        ?.map(name => onPath(system, name))
        .find(p => p !== undefined);
  } else if (kind === 'macos') {
    const places = [
      '/Applications',
      path.join(home, 'Applications'),
      '/System/Applications',
    ];
    find = id => {
      const app = ON_MACOS[id];
      return app === undefined
        ? undefined
        : places.map(place => path.join(place, app)).find(exists);
    };
  } else {
    const folder = await windowsFolders(kind, system);
    find = id =>
      ON_WINDOWS[id]
        ?.flatMap(([name, below]) => {
          const base = folder(name);
          return base === undefined ? [] : [path.join(base, below)];
        })
        .find(exists);
  }
  const found = new Map<EditorId, string>();
  for (const id of EDITOR_IDS) {
    const program = find(id);
    if (program !== undefined) found.set(id, program);
  }
  return found;
}

/** Opens a file in an editor `findEditors` found: what to try, in order. */
export async function editorCommands(
  kind: DesktopKind,
  system: System,
  editor: string,
  file: string
): Promise<Command[]> {
  if (kind === 'macos') {
    return [{ program: '/usr/bin/open', args: ['-a', editor, file] }];
  }
  const args = [kind === 'wsl' ? await wslpath(system, '-w', file) : file];
  const run = kind === 'linux' ? onPath(system, 'systemd-run') : undefined;
  // As a service, the office takes what it started down with it, and what you
  // didn't save
  return [
    ...(run === undefined
      ? []
      : [
          {
            program: run,
            args: ['--user', '--scope', '--quiet', '--', editor, ...args],
          },
        ]),
    { program: editor, args },
  ];
}

/**
 * Shows a file or folder in the file browser: what to try, in order. A folder
 * inside the project is shown and not opened, as on macOS a folder can be a
 * program.
 */
export async function browserCommands(
  kind: DesktopKind,
  system: System,
  target: string,
  isProject: boolean
): Promise<Command[]> {
  if (kind === 'macos') {
    return [
      {
        program: '/usr/bin/open',
        args: isProject ? ['-a', 'Finder', target] : ['-R', target],
      },
    ];
  }
  if (kind === 'linux') {
    const uri = pathToFileURL(target).href.replaceAll(',', '%2C');
    const ask = onPath(system, 'dbus-send');
    const folder = isProject ? target : path.dirname(target);
    return [
      ...(ask === undefined
        ? []
        : [
            {
              program: ask,
              args: [
                '--session',
                '--print-reply',
                '--dest=org.freedesktop.FileManager1',
                '--type=method_call',
                '/org/freedesktop/FileManager1',
                `org.freedesktop.FileManager1.${isProject ? 'ShowFolders' : 'ShowItems'}`,
                `array:string:${uri}`,
                'string:',
              ],
            },
          ]),
      ...LINUX_BROWSERS.flatMap(name => {
        const program = onPath(system, name);
        return program === undefined ? [] : [{ program, args: [folder] }];
      }),
    ];
  }
  const root = (await windowsFolders(kind, system))('SystemRoot');
  const shown = kind === 'wsl' ? await wslpath(system, '-w', target) : target;
  // Explorer takes what follows a comma for another thing to open
  if (/[,"]/.test(shown)) {
    throw new UnprocessableError(
      "Windows' Explorer can't be sent to a path with a comma or a quote in it"
    );
  }
  return [
    {
      program: path.join(root ?? 'C:\\Windows', 'explorer.exe'),
      // Apart: quoted together with a path with a space, it shows another folder
      args: isProject ? [shown] : ['/select,', shown],
      anyExit: true,
    },
  ];
}
