/** `backup restore`, with a stand-in for the daemon's program. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';

let entry = '';
vi.mock('../src/daemon-entry', () => ({ daemonEntry: () => entry }));
const start = vi.hoisted(() => vi.fn());
const stopServices = vi.hoisted(() => vi.fn());
vi.mock('../src/commands/office', async original => ({
  ...(await original<object>()),
  startThisDaemon: start,
  stopServices,
}));

const PLAN = {
  file: '/b/one.db.gz',
  madeAt: '2026-12-30T21:45:00.000Z',
  office: '0.8.0',
  risks: ['Code can reach the internet.'],
  fresh: false,
  folders: [
    { name: 'Shop', folder: '/w/shop' },
    { name: 'Far', folder: '/far', refused: 'It is outside.' },
  ],
  backends: [
    { id: 'mine', address: 'https://b.example', now: 'https://a.example' },
  ],
  privateModels: ['mine: big'],
  positions: [{ id: 'coder', isNew: false, more: ['tools web_search'] }],
  otherPositions: 3,
  playbooks: [
    { name: 'house-style' },
    { name: 'releasing', only: 'now' },
    ...['a', 'b', 'c', 'd', 'e', 'f'].map(name => ({ name, only: 'backup' })),
  ],
  messageTemplates: [{ name: 'task.hbs' }],
  workers: ['Ada', 'Grace'],
  memory: { gone: 2, back: 1, changed: 0 },
  connections: [{ id: 'gh', address: 'https://gh.example', tools: ['send'] }],
  refused: ['backups.folder: /gone is not a folder'],
  checksum: 'abc123',
};
const RESTORED = {
  ...PLAN,
  host: '0.0.0.0',
  projects: ['Shop'],
  routines: ['Daily mail'],
  calls: 2,
  forCeo: 3,
  keys: ['backend mine'],
  missing: [{ name: 'Blog', folder: '/w/blog' }],
  ignored: ['evil.sh'],
  otherVariables: true,
  aside: '/home/before-restore-1',
};

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-restore-cli-'));
  entry = path.join(home, 'daemon.cjs');
  start.mockReset().mockResolvedValue({});
  daemon({
    '--restore-plan': PLAN,
    '--restore': RESTORED,
    '--undo-restore': { backup: 'one', restoredAt: PLAN.madeAt, aside: '/u' },
  });
});

afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

/** What the program prints for each action; it notes what it was asked. */
function daemon(answers: Record<string, object>): void {
  fs.writeFileSync(
    entry,
    `const [action, , sum] = process.argv.slice(2);
     if (action === '--restore' && sum !== 'abc123') throw new Error('no checksum');
     require('fs').appendFileSync(${JSON.stringify(path.join(home, 'asked'))}, action + '\\n');
     const answer = ${JSON.stringify(answers)}[action];
     if (answer) console.log(JSON.stringify(answer));
     else { console.error('The office runs. Stop it first'); process.exitCode = 1; }`
  );
}

const asked = () =>
  fs.readFileSync(path.join(home, 'asked'), 'utf8').trim().split('\n');
const cli = (...args: string[]) =>
  runCli(['backup', 'restore', ...args], { home });

describe('backup restore', () => {
  it('restores, starts the office, and says what to look at', async () => {
    const { code, out, err } = await cli('one.db.gz', '--yes');

    expect({ code, asked: asked() }).toEqual({
      code: EXIT.ok,
      asked: ['--restore-plan', '--restore'],
    });
    expect(start).toHaveBeenCalledOnce();
    expect(out + err).toContain('Code can reach the internet.');
    for (const part of [
      'backend mine',
      'Blog: /w/blog',
      'Shop',
      'Daily mail',
      '2 requests of workers',
      'waited for the CEO, which answers them now, also if it did so before: 3',
      'evil.sh',
      'api-key-variables.txt',
      'It listened on 0.0.0.0',
      'token create --name <device> --scopes read',
      '/home/before-restore-1',
    ]) {
      expect(out).toContain(part);
    }
  });

  it('says what comes along before the yes', async () => {
    daemon({ '--restore-plan': PLAN });
    // The restore itself fails: all of this was said before it
    const { out } = await cli('one.db.gz', '--yes');
    for (const part of [
      'mine: https://b.example (now https://a.example)',
      'mine: big',
      'coder: tools web_search',
      '3 other positions have other instructions',
      'gh: https://gh.example, with send',
      'Playbooks that differ from now: house-style, releasing (not in the backup), a (not here now), b (not here now), c (not here now) and 3 more.',
      'Message templates that differ from now: task.hbs.',
      'another version of their position: Ada, Grace.',
      'Facts the office remembers of you: 2 added since would be gone, 1 erased since would be back.',
      'Shop: /w/shop',
      'Far: /far. It is outside.',
      'backups.folder: /gone',
    ]) {
      expect(out).toContain(part);
    }
  });

  it('says it in other words on a new computer', async () => {
    const plan = { ...PLAN, fresh: true };
    daemon({ '--restore-plan': plan });
    const { out } = await cli('one.db.gz', '--yes');
    expect(out).toContain('Text of your projects can go to these models');
    expect(out).not.toContain('than now');
  });

  it('brings the office of before back when it does not start', async () => {
    start.mockRejectedValue(new Error('port taken'));
    let before: string[] = [];
    stopServices.mockImplementation(() => void (before = asked()));
    const { code, err } = await cli('one.db.gz', '--yes');

    expect(code).not.toBe(EXIT.ok);
    // A service would start it again while its files move
    expect(before.at(-1)).toBe('--restore');
    expect(asked().at(-1)).toBe('--undo-restore');
    expect(err).toContain('the office of before is back');
    expect(err).toContain('port taken');
  });

  it('undoes the last restore', async () => {
    const { code, out } = await cli('--undo', '--yes');
    expect({ code, asked: asked() }).toEqual({
      code: EXIT.ok,
      asked: ['--undo-restore'],
    });
    expect(out).toContain('What was there now is in /u');
  });

  it('passes on why it can not', async () => {
    daemon({});
    const { code, err } = await cli('one.db.gz', '--yes');
    expect(code).not.toBe(EXIT.ok);
    expect(err).toContain('Stop it first');
    expect(asked()).toEqual(['--restore-plan']);
  });

  it.each([[[]], [['one', '--undo']]])(
    'refuses %j as wrong usage',
    async args => {
      expect((await cli(...args)).code).toBe(EXIT.usage);
    }
  );
});
