import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  desktopCommand,
  Notifier,
  popupMeans,
  popupSequence,
  toastScript,
} from '../src/notifier';

const ESC = '\u001b';

describe('what shows a popup', () => {
  let bin: string;
  beforeEach(() => {
    bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-bin-'));
    fs.writeFileSync(path.join(bin, 'notify-send'), '');
  });
  afterEach(() => fs.rmSync(bin, { recursive: true, force: true }));

  it('is where the user sits', () => {
    const desktop = { DISPLAY: ':0', PATH: bin };
    const wsl = { WSL_DISTRO_NAME: 'Ubuntu', ...desktop };
    expect(popupMeans(desktop, true, 'linux')).toBe('linux');
    expect(popupMeans(wsl, true, 'linux')).toBe('windows');
    expect(popupMeans({}, true, 'darwin')).toBe('macos');
    // Over SSH that computer's own popups show where nobody sits
    for (const platform of ['linux', 'darwin'] as const) {
      const env = { ...wsl, SSH_CONNECTION: 'a b' };
      expect(popupMeans(env, true, platform)).toBe('terminal');
      expect(popupMeans(env, false, platform)).toBeUndefined();
    }
  });

  it('is the terminal on Linux without a desktop or notify-send', () => {
    expect(popupMeans({ PATH: bin }, true, 'linux')).toBe('terminal');
    expect(popupMeans({ DISPLAY: ':0', PATH: '' }, true, 'linux')).toBe(
      'terminal'
    );
    expect(popupMeans({ PATH: bin }, false, 'linux')).toBeUndefined();
  });
});

describe('the text of a popup', () => {
  const nasty = `a;b\n${ESC}]0;title\u0007<b>&'"$(id)`;

  it('drives no terminal', () => {
    for (const env of [
      {},
      { TERM: 'xterm-kitty' },
      { LC_TERMINAL: 'iTerm2' },
    ]) {
      const sequence = popupSequence(nasty, env);
      // Its own start and end only
      expect(sequence.split(ESC)).toHaveLength(3);
      expect(sequence).not.toContain('\u0007');
      expect(sequence).not.toContain('\n');
    }
    expect(popupSequence(nasty, {}).split(';')).toHaveLength(4);
  });

  it('is wrapped for tmux', () => {
    expect(popupSequence('Hi', { TMUX: '/tmp/x' })).toBe(
      `${ESC}Ptmux;${ESC}${ESC}]777;notify;AI.Office;Hi${ESC}${ESC}\\${ESC}\\`
    );
  });

  it('is only text to Windows', () => {
    const script = toastScript({
      text: nasty,
      sound: false,
      url: `http://localhost:1/a?b&c"'`,
    });
    const [, base64] = /FromBase64String\('([^']*)'\)/.exec(script)!;
    const toast = Buffer.from(base64!, 'base64').toString('utf8');
    expect(toast).toContain('&lt;b&gt;&amp;&apos;&quot;$(id)</text>');
    expect(toast).toContain(
      'launch="http://localhost:1/a?b&amp;c&quot;&apos;"'
    );
    expect(toast).toContain('<audio silent="true"/>');
    expect(script).not.toContain('$(id)');
  });

  it('is only text to a desktop', () => {
    const popup = { text: `--x ${nasty}`, sound: true };
    const [, args] = desktopCommand('linux', popup);
    expect(args.slice(0, 4)).toEqual([
      '--app-name=AI.Office',
      '--hint=string:sound-name:message-new-instant',
      '--',
      'AI.Office',
    ]);
    expect(args[4]).toContain('&lt;b&gt;');
    const [, mac] = desktopCommand('macos', popup);
    expect(mac[1]).not.toContain('$(id)');
    expect(mac[2]).toContain('$(id)');
  });

  it('asks a Linux desktop to be silent without a sound', () => {
    const [, args] = desktopCommand('linux', { text: 'x', sound: false });
    expect(args).toContain('--hint=boolean:suppress-sound:true');
  });
});

describe('telling', () => {
  const written: string[] = [];
  const control = (s: string) => void written.push(s);
  beforeEach(() => void written.splice(0));

  it('makes one sound: that of the popup, else the bell', async () => {
    const ways = { popup: true, sound: true };
    const windows = new Notifier({
      env: { WSL_DISTRO_NAME: 'Ubuntu' },
      control,
      platform: 'linux',
      runWindows: () => Promise.resolve(),
    });
    expect(await windows.tell({ text: 'Hi' }, ways)).toEqual([
      { way: 'popup', ok: true, how: 'a notification of Windows' },
      { way: 'sound', ok: true, how: 'with the popup' },
    ]);
    expect(written).toEqual([]);

    const broken = new Notifier({
      env: { WSL_DISTRO_NAME: 'Ubuntu' },
      control,
      platform: 'linux',
      runWindows: () => Promise.reject(new Error('its notifications are off')),
    });
    expect(await broken.tell({ text: 'Hi' }, ways)).toEqual([
      { way: 'popup', ok: false, why: 'its notifications are off' },
      { way: 'sound', ok: true, how: 'the bell of the terminal' },
    ]);
    expect(written).toEqual(['\u0007']);
  });

  it('says why nothing can be told', async () => {
    const nowhere = new Notifier({ env: {}, platform: 'linux' });
    const told = [
      ...(await nowhere.tell({ text: 'Hi' }, { popup: true, sound: true })),
      nowhere.title(1),
    ];
    expect(told.map(t => t.ok)).toEqual([false, false, false]);
  });

  it('gives the title back', () => {
    const notifier = new Notifier({ env: {}, control });
    notifier.close();
    notifier.title(2);
    notifier.title(0);
    notifier.close();
    notifier.close();
    expect(written).toEqual([
      `${ESC}[22;0t${ESC}]0;(2) AI.Office${ESC}\\`,
      `${ESC}]0;AI.Office${ESC}\\`,
      `${ESC}[23;0t`,
    ]);
  });
});
