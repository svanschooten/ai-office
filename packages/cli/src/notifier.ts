/**
 * Telling the user something while they look elsewhere: a popup, a sound and
 * the title of the terminal. Over SSH the popup is the terminal's own, as one
 * of this computer would show where nobody sits.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { terminalSafe } from '@svanschooten/ai-office-core/terminal';
import type { NotificationWay } from '@svanschooten/ai-office-core/notifications';
import { runOnWindows } from './windows';

const NAME = 'AI.Office';

/** What shows a popup here. */
export type PopupMeans = 'windows' | 'macos' | 'linux' | 'terminal';

export const MEANS: Record<PopupMeans, string> = {
  windows: 'a notification of Windows',
  macos: 'a notification of macOS',
  linux: 'a notification of your desktop',
  terminal: 'a notification of your terminal, if it supports that',
};

const isSet = (env: NodeJS.ProcessEnv, name: string) =>
  env[name] !== undefined && env[name] !== '';

export const overSsh = (env: NodeJS.ProcessEnv) =>
  isSet(env, 'SSH_CONNECTION') || isSet(env, 'SSH_TTY');

function onPath(program: string, env: NodeJS.ProcessEnv): boolean {
  return (env['PATH'] ?? '')
    .split(path.delimiter)
    .some(dir => dir !== '' && fs.existsSync(path.join(dir, program)));
}

/** Undefined where nothing can show one. */
export function popupMeans(
  env: NodeJS.ProcessEnv,
  hasTerminal: boolean,
  platform: NodeJS.Platform = process.platform
): PopupMeans | undefined {
  const terminal = hasTerminal ? 'terminal' : undefined;
  if (overSsh(env)) return terminal;
  if (platform === 'win32' || isSet(env, 'WSL_DISTRO_NAME')) return 'windows';
  if (platform === 'darwin') return 'macos';
  const desktop = isSet(env, 'DISPLAY') || isSet(env, 'WAYLAND_DISPLAY');
  return desktop && onPath('notify-send', env) ? 'linux' : terminal;
}

const ESC = '\u001b';
const END = `${ESC}\\`;

/** On one line, without what drives a terminal or separates its fields. */
const plain = (text: string) =>
  terminalSafe(text.replace(/\s+/g, ' ')).replace(/;/g, ',').slice(0, 200);

/** The sequence a terminal shows a notification for; each knows its own. */
export function popupSequence(text: string, env: NodeJS.ProcessEnv): string {
  const kitty = env['TERM'] === 'xterm-kitty';
  // iTerm2 passes LC_TERMINAL on over SSH
  const iterm = [env['LC_TERMINAL'], env['TERM_PROGRAM']].some(
    name => name?.startsWith('iTerm') === true
  );
  const sequence = kitty
    ? `${ESC}]99;;${NAME}: ${plain(text)}${END}`
    : iterm
      ? `${ESC}]9;${NAME}: ${plain(text)}${END}`
      : `${ESC}]777;notify;${NAME};${plain(text)}${END}`;
  // tmux keeps it to itself unless it is wrapped
  return isSet(env, 'TMUX')
    ? `${ESC}Ptmux;${sequence.replaceAll(ESC, ESC + ESC)}${END}`
    : sequence;
}

const xml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    char =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[char]!
  );

export interface Popup {
  text: string;
  sound: boolean;
  /** The page a click opens, where the popup can do that. */
  url?: string | undefined;
}

/** What Windows shows; as from PowerShell, since only installed apps have a name. */
export function toastScript({ text, sound, url }: Popup): string {
  const click =
    url === undefined ? '' : ` activationType="protocol" launch="${xml(url)}"`;
  const toast = `<toast${click}><visual><binding template="ToastGeneric"><text>${NAME}</text><text>${xml(plain(text))}</text></binding></visual><audio${sound ? ' src="ms-winsoundevent:Notification.Default"' : ' silent="true"'}/></toast>`;
  return `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(toast, 'utf8').toString('base64')}')))
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe')
$notifier.Show((New-Object Windows.UI.Notifications.ToastNotification $xml))
if ($notifier.Setting -ne 'Enabled') { [Console]::Error.WriteLine("its notifications are off ($($notifier.Setting)): see Settings, System, Notifications"); exit 1 }
exit 0
`;
}

/** The program that shows it on a desktop, and its arguments. */
export function desktopCommand(
  means: 'macos' | 'linux',
  { text, sound }: Popup
): [string, string[]] {
  if (means === 'linux') {
    // No markup: some desktops read it in the text
    const body = xml(plain(text));
    // A desktop may have a sound of its own for each notification
    const hint = sound
      ? ['--hint=string:sound-name:message-new-instant']
      : ['--hint=boolean:suppress-sound:true'];
    return ['notify-send', [`--app-name=${NAME}`, ...hint, '--', NAME, body]];
  }
  const script = `on run argv
display notification (item 1 of argv) with title "${NAME}"${sound ? ' sound name "Glass"' : ''}
end run`;
  return ['osascript', ['-e', script, plain(text)]];
}

export interface NotifierOptions {
  env: NodeJS.ProcessEnv;
  /** Writes straight to the terminal; undefined without one. */
  control?: ((sequence: string) => void) | undefined;
  platform?: NodeJS.Platform | undefined;
  /** Runs a program; replaced in tests. */
  run?: ((program: string, args: string[]) => Promise<unknown>) | undefined;
  runWindows?: ((script: string) => Promise<unknown>) | undefined;
}

/** What became of one way: how it was told, or why it could not be. */
export type Told =
  | { way: NotificationWay; ok: true; how: string }
  | { way: NotificationWay; ok: false; why: string };

const NO_TERMINAL = 'there is no terminal here';

export class Notifier {
  private titled = false;

  constructor(private readonly options: NotifierOptions) {}

  /** Tell it in these ways. Never throws: it says what went wrong. */
  async tell(
    message: { text: string; url?: string | undefined },
    ways: { popup: boolean; sound: boolean }
  ): Promise<Told[]> {
    const { env, control, platform } = this.options;
    const told: Told[] = [];
    const means = popupMeans(env, control !== undefined, platform);
    let heard = false;
    if (ways.popup) {
      const popup = await this.popup(means, { ...message, sound: ways.sound });
      told.push(popup);
      heard = popup.ok && ways.sound && means !== 'terminal';
    }
    if (ways.sound) {
      if (heard) {
        told.push({ way: 'sound', ok: true, how: 'with the popup' });
      } else if (control === undefined) {
        told.push({ way: 'sound', ok: false, why: NO_TERMINAL });
      } else {
        control('\u0007');
        told.push({ way: 'sound', ok: true, how: 'the bell of the terminal' });
      }
    }
    return told;
  }

  private async popup(
    means: PopupMeans | undefined,
    popup: Popup
  ): Promise<Told> {
    const { env, control } = this.options;
    const way = 'popup';
    if (means === undefined) {
      return {
        way,
        ok: false,
        why: overSsh(env)
          ? NO_TERMINAL
          : `${NO_TERMINAL}, and no desktop with notify-send`,
      };
    }
    try {
      if (means === 'terminal') {
        control!(popupSequence(popup.text, env));
      } else if (means === 'windows') {
        const run =
          this.options.runWindows ??
          ((script: string) => runOnWindows(script, env));
        await run(toastScript(popup));
      } else {
        const run =
          this.options.run ??
          ((program: string, args: string[]) =>
            promisify(execFile)(program, args, { env, timeout: 10_000 }));
        await run(...desktopCommand(means, popup));
      }
      return { way, ok: true, how: MEANS[means] };
    } catch (error) {
      return { way, ok: false, why: errorMessage(error) };
    }
  }

  /** How many wait, in the title; the title that was there is kept. */
  title(count: number): Told {
    const { control } = this.options;
    if (control === undefined) {
      return { way: 'title', ok: false, why: NO_TERMINAL };
    }
    const keep = this.titled ? '' : `${ESC}[22;0t`;
    this.titled = true;
    control(`${keep}${ESC}]0;${count === 0 ? '' : `(${count}) `}${NAME}${END}`);
    return { way: 'title', ok: true, how: 'in the title of the terminal' };
  }

  /** Put the title back as it was. */
  close(): void {
    if (!this.titled) return;
    this.titled = false;
    this.options.control?.(`${ESC}[23;0t`);
  }
}
