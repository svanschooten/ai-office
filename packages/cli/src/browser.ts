/** Opens a page in the user's browser, where there is one to open. */
import { spawn } from 'child_process';

/** How long an opener that fails gets to say so; one that works may run on. */
const FAILS_WITHIN_MS = 2000;

/** The program that opens a page; undefined without a browser to expect. */
export function browserCommand(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): [string, ...string[]] | undefined {
  const has = (name: string) => env[name] !== undefined && env[name] !== '';
  // The browser would open there, not where the user sits
  if (has('SSH_CONNECTION') || has('SSH_TTY')) return undefined;
  const windows: [string, ...string[]] = [
    'rundll32.exe',
    'url.dll,FileProtocolHandler',
  ];
  if (platform === 'win32') return windows;
  if (platform === 'darwin') return ['open'];
  // Windows programs run from WSL too, and its browser reaches our localhost
  if (has('WSL_DISTRO_NAME')) return windows;
  return has('DISPLAY') || has('WAYLAND_DISPLAY') ? ['xdg-open'] : undefined;
}

/** Open the page; returns whether that seems to have worked. */
export function openBrowser(
  url: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  const command = browserCommand(platform, env);
  if (command === undefined) return Promise.resolve(false);
  const [program, ...args] = command;
  return new Promise(resolve => {
    const child = spawn(program, [...args, url], {
      detached: true,
      stdio: 'ignore',
      env,
    });
    const timer = setTimeout(() => resolve(true), FAILS_WITHIN_MS);
    const finish = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };
    child.once('error', () => finish(false));
    child.once('exit', code => finish(code === 0));
    child.unref();
  });
}
