/** Starting, checking and hosting the daemon (ticket 063). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import { systemdUnit, webUnit } from '../src/commands/service';
import { EXIT } from '../src/errors';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { checkDisk, diagnose } from '@svanschooten/ai-office-daemon/doctor';
import { CASE_INSENSITIVE_RISK } from '@svanschooten/ai-office-daemon/runtime/folder-case';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { runCli } from '../../../tests/helpers/cli';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-ops-'));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

function configure(file: 'config' | 'backends', change: object) {
  loadOfficeConfig({ home, env: {} });
  const target = path.join(home, 'config', `${file}.yaml`);
  const data = yaml.parse(fs.readFileSync(target, 'utf8'));
  fs.writeFileSync(target, yaml.stringify({ ...data, ...change }));
}

const literalKey = {
  backends: {
    lmstudio: { type: 'openai-compatible', url: 'http://127.0.0.1:1/v1' },
    remote: {
      type: 'openai-compatible',
      url: 'http://127.0.0.1:1/v1',
      api_key: 'sk-literal',
    },
  },
};

describe('doctor', () => {
  it('says whether web_search can work', async () => {
    vi.stubEnv('TAVILY_API_KEY', '');
    const check = async () =>
      named(await diagnose({ home, env: {} }), 'web search');
    const file = path.join(home, 'config', 'config.yaml');
    try {
      loadOfficeConfig({ home, env: {} });
      expect(await check()).toMatchObject({
        status: 'warn',
        message: expect.stringContaining('web-search connect'),
      });
      fs.appendFileSync(file, '\nweb:\n  search:\n    service: tavily\n');
      expect(await check()).toMatchObject({
        status: 'warn',
        message: expect.stringContaining('No key for Tavily'),
      });
      vi.stubEnv('TAVILY_API_KEY', 'a-key');
      expect(await check()).toMatchObject({
        status: 'ok',
        message: expect.stringContaining('TAVILY_API_KEY'),
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  const named = (checks: { name: string }[], name: string) =>
    checks.find(c => c.name === name);

  it('flags a literal key and a missing execution runner', async () => {
    configure('config', { execution: { runner: 'disabled' } });
    configure('backends', literalKey);

    const checks = await diagnose({ home, env: {} });

    expect(named(checks, 'api key remote')).toMatchObject({
      status: 'warn',
      message: expect.stringContaining('plain text'),
    });
    expect(named(checks, 'execution runner')).toMatchObject({
      status: 'warn',
      message: expect.stringContaining('execute_code'),
    });
    expect(named(checks, 'backend remote')).toMatchObject({ status: 'fail' });
    expect(named(checks, 'configuration')).toMatchObject({ status: 'ok' });
    expect(named(checks, 'database')).toMatchObject({ status: 'ok' });
    expect(JSON.stringify(checks)).not.toContain('sk-literal');
  });

  it('flags an office still on 0.1.0, also after a refused start', async () => {
    loadOfficeConfig({ home, env: {} });
    const oldDb = path.join(home, 'ceo.db');
    fs.writeFileSync(oldDb, 'projects');
    const refused = {
      status: 'fail',
      message: expect.stringContaining('Start version 0.2.1 once'),
    };
    expect(named(await diagnose({ home, env: {} }), 'database')).toMatchObject(
      refused
    );

    const file = path.join(home, 'office.db');
    const started = new OfficeDatabase(file, { oldDb });
    await expect(started.initializeSchema()).rejects.toThrow('0.2.1');
    await started.close();
    expect(named(await diagnose({ home, env: {} }), 'database')).toMatchObject(
      refused
    );

    // Imported by 0.2: the old file may stay
    const imported = new OfficeDatabase(file);
    await imported.initializeSchema();
    await imported.close();
    expect(named(await diagnose({ home, env: {} }), 'database')).toMatchObject({
      status: 'ok',
    });
  });

  it('warns of projects whose workers reach the data folder', async () => {
    loadOfficeConfig({ home, env: {} });
    const around = path.dirname(home);
    const elsewhere = path.join(around, 'elsewhere');
    const database = new OfficeDatabase(path.join(home, 'office.db'));
    await database.initializeSchema();
    const project = (id: string, rootDirectory: string, status: string) =>
      database.projects.save({
        id,
        name: id,
        description: 'd',
        rootDirectory,
        status: status as 'planning',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    const worker = (id: string, projectId: string, root: string) =>
      database.workers.saveConfig({
        id,
        name: id,
        position: 'coder',
        current_project: projectId,
        root_directory: root,
      } as Parameters<typeof database.workers.saveConfig>[0]);
    await project('active', around, 'executing');
    await project('done', around, 'completed');
    await project('held', path.join(home, 'config'), 'paused');
    await project('old', around, 'archived');
    await project('moved', elsewhere, 'planning');
    await project('fine', elsewhere, 'planning');
    await worker('ann', 'active', around);
    await worker('bob', 'moved', around);
    await worker('cas', 'fine', elsewhere);
    await database.close();

    // A Mac's disk gets a warning of its own
    const all = (await diagnose({ home, env: {} })).filter(c =>
      c.name.startsWith('folder of ')
    );
    const found = all.filter(c => !c.message.includes(CASE_INSENSITIVE_RISK));
    const advice = Object.fromEntries(found.map(c => [c.name, c.message]));
    expect(Object.keys(advice).sort()).toEqual([
      'folder of active',
      'folder of done',
      'folder of held',
      'folder of moved',
    ]);
    expect(advice['folder of active']).toContain(
      'ai-office project pause active'
    );
    expect(advice['folder of done']).toContain(
      'ai-office project archive done'
    );
    expect(advice['folder of held']).toContain('ai-office project delete held');
    expect(advice['folder of moved']).toContain(
      `Workers still work in ${around}`
    );
  });

  it('lists the positions that open the network', async () => {
    const { positions } = loadOfficeConfig({ home, env: {} });
    const listed = async () =>
      named(await diagnose({ home, env: {} }), 'position network');
    expect(await listed()).toMatchObject({
      status: 'ok',
      message: 'No position opens the network',
    });

    const template = (id: string, tool = 'execute_code') => `id: ${id}
name: ${id}
system_prompt: You look things up with code and report what you found.
tools:
  allowed: [${tool}]
execution:
  network: egress
`;
    positions.save(template('online'));
    // Runs no code, so it opens nothing
    positions.save(template('reader', 'read_file'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-site-'));
    const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-broken-'));
    fs.writeFileSync(path.join(broken, '.ai-office'), 'not a folder');
    positions.save(template('local'), { projectRoot: root });
    const database = new OfficeDatabase(path.join(home, 'office.db'));
    await database.initializeSchema();
    for (const [name, rootDirectory] of [
      ['broken', broken],
      ['site', root],
    ] as const) {
      await database.projects.save({
        id: name,
        name,
        description: 'd',
        rootDirectory,
        status: 'executing',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    // Hired from a version that opened the network, which the file may not
    await database.templateVersions.save('v1', {
      ...positions.require('online'),
      id: 'coder',
    });
    await database.workers.saveConfig({
      id: 'w1',
      name: 'Ann',
      position: 'coder',
      template_version: 'v1',
      root_directory: root,
    } as Parameters<typeof database.workers.saveConfig>[0]);
    await database.close();

    try {
      const check = await listed();
      expect(check.status).toBe('warn');
      expect(check.message).toContain(
        'online, local (project site), worker Ann (coder)'
      );
      expect(check.message).toContain('Could not read the positions of broken');
      expect(check.message).not.toContain('reader');

      configure('config', { execution: { network: 'egress' } });
      expect((await listed()).message).toContain(
        'config.yaml opens the internet for every position'
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(broken, { recursive: true, force: true });
    }
  });

  it('flags invalid playbooks and positions that name a missing one', async () => {
    const { paths, positions } = loadOfficeConfig({ home, env: {} });
    const playbooks = async () =>
      (await diagnose({ home, env: {} })).filter(c => c.name === 'playbooks');
    expect(await playbooks()).toMatchObject([{ status: 'ok' }]);

    fs.mkdirSync(paths.playbooksDir, { recursive: true });
    fs.writeFileSync(path.join(paths.playbooksDir, 'bad.md'), 'Just text');
    const notes = (body: string) =>
      `---\nid: notes\ntitle: Notes\nwhen: Before a release\n---\n\n${body}\n`;
    fs.writeFileSync(path.join(paths.playbooksDir, 'a.md'), notes('Old.'));
    fs.writeFileSync(path.join(paths.playbooksDir, 'notes.md'), notes('New.'));
    positions.save(`id: reviewer
name: Reviewer
system_prompt: You review what others wrote and say what is wrong with it.
playbooks: [release-notes]
tools:
  allowed: [read_file]
`);
    expect(await playbooks()).toMatchObject([
      { status: 'fail', message: expect.stringContaining('bad.md') },
      {
        status: 'warn',
        message: expect.stringContaining('a.md: Not used'),
      },
      {
        status: 'warn',
        message: expect.stringContaining('reviewer names release-notes'),
      },
    ]);
  });

  it('flags settings that have no effect', async () => {
    loadOfficeConfig({ home, env: {} });
    expect(named(await diagnose({ home, env: {} }), 'settings')).toMatchObject({
      status: 'ok',
    });

    configure('config', {
      features: { require_plan_approval: false, require_team_approval: true },
    });
    configure('backends', {
      backends: {
        'ollama-local': {
          type: 'ollama',
          url: 'http://127.0.0.1:1',
          priority: 1,
        },
      },
    });
    const shipped = yaml.parse(
      fs.readFileSync(
        path.resolve('packages/core/positions/writer.yaml'),
        'utf8'
      )
    );
    fs.writeFileSync(
      path.join(home, 'positions', 'writer.yaml'),
      yaml.stringify({ ...shipped, default_brave_mode: true })
    );

    const { status, message } = named(
      await diagnose({ home, env: {} }),
      'settings'
    )!;
    expect(status).toBe('warn');
    expect(message).toContain('features.require_plan_approval');
    expect(message).not.toContain('require_team_approval');
    expect(message).toContain('priority of backend ollama-local');
    expect(message).toContain('default_brave_mode of position writer');
  });

  it('names fields it does not know, and never what is in them', async () => {
    loadOfficeConfig({ home, env: {} });
    expect(
      named(await diagnose({ home, env: {} }), 'unknown fields')
    ).toBeUndefined();

    configure('config', { scheduler: { max_paralel: 2 } });
    configure('backends', {
      backends: {
        mine: {
          type: 'openai-compatible',
          base_url: 'http://127.0.0.1:1/v1',
          apikey: 'sk-secret',
          pricing: { m: { input_per_mtok: 1, output_per_mtok: 1, cashed: 1 } },
        },
      },
    });
    fs.writeFileSync(path.join(home, 'positions', 'mine.yml'), 'colour: red');
    const { status, message } = named(
      await diagnose({ home, env: {} }),
      'unknown fields'
    )!;
    expect(status).toBe('warn');
    expect(message).toContain(
      `scheduler.max_paralel in ${path.join('config', 'config.yaml')}`
    );
    expect(message).toContain(
      'backends.mine.base_url, backends.mine.apikey, backends.mine.pricing.m.cashed in '
    );
    expect(message).toContain(
      `colour in ${path.join('positions', 'mine.yml')}`
    );
    expect(message).not.toContain('secret');
  });

  it('reports an invalid configuration and checks what it can', async () => {
    configure('config', { max_total_workers: 'many' });
    const checks = await diagnose({ home, env: {} });
    expect(named(checks, 'configuration')).toMatchObject({
      status: 'fail',
      message: expect.stringContaining('max_total_workers'),
    });
    expect(named(checks, 'disk space')).toBeDefined();
  });

  it('flags a daemon others could listen in on', async () => {
    configure('config', { server: { host: '0.0.0.0' } });
    configure('backends', { backends: {} });
    const checks = await diagnose({ home, env: {} });
    expect(named(checks, 'network')).toMatchObject({ status: 'fail' });
    expect(named(checks, 'backends')).toMatchObject({ status: 'fail' });
  });

  it('flags secrets others can read', async () => {
    loadOfficeConfig({ home, env: {} });
    const credentials = path.join(home, 'credentials');
    fs.writeFileSync(credentials, 'aio_x\n', { mode: 0o644 });
    fs.chmodSync(credentials, 0o644);
    const checks = await diagnose({ home, env: {} });
    expect(named(checks, 'permissions')).toMatchObject({
      status: 'fail',
      message: expect.stringContaining('chmod 600'),
    });
  });

  it('flags a secrets.yaml others could read, which reading closes', async () => {
    loadOfficeConfig({ home, env: {} });
    const secrets = path.join(home, 'config', 'secrets.yaml');
    fs.mkdirSync(path.dirname(secrets), { recursive: true });
    fs.writeFileSync(secrets, 'backends: {}\n', { mode: 0o644 });
    fs.chmodSync(secrets, 0o644);
    const checks = await diagnose({ home, env: {} });
    expect(named(checks, 'permissions')).toMatchObject({
      status: 'fail',
      message: expect.stringContaining('replace them'),
    });
    expect(fs.statSync(secrets).mode & 0o077).toBe(0);
  });

  it('judges the free space', () => {
    const gib = 1024 ** 3;
    expect([0.1, 0.5, 5].map(n => checkDisk(n * gib).status)).toEqual([
      'fail',
      'warn',
      'ok',
    ]);
  });
});

/** These run the built daemon: `npm run build` first, as CI does. */
describe('the daemon from the command line', () => {
  const freePort = () =>
    new Promise<number>(resolve => {
      const server = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = server.address() as net.AddressInfo;
        server.close(() => resolve(port));
      });
    });
  const cli = async (...args: string[]) =>
    runCli(args, {
      home,
      env: { ...process.env, AI_OFFICE_PORT: String(await freePort()) },
    });

  it('exits non-zero with the validation error of a broken config', async () => {
    configure('config', { max_total_workers: 'many' });
    const result = await cli('start');
    expect(result.code).toBe(EXIT.usage);
    expect(result.err).toContain('The daemon did not start');
    expect(result.err).toContain('max_total_workers');
  }, 60_000);

  it('starts, logs to files, is examined and stops', async () => {
    configure('config', { execution: { runner: 'disabled' } });
    configure('backends', literalKey);
    const started = await cli('start', '--json');
    try {
      expect({ code: started.code, err: started.err }).toEqual({
        code: EXIT.ok,
        err: '',
      });
      const { url, context, logs } = JSON.parse(started.out);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(context).toBe('local');
      expect(fs.readdirSync(logs)).toEqual(
        expect.arrayContaining([expect.stringMatching(/^office-.*\.log$/)])
      );
      const log = await runCli(['office', 'logs', '--json'], { home });
      expect(log.out).toContain('"message":"Daemon: office started"');

      // A backend that does not answer fails the examination
      const online = await runCli(['office', 'doctor', '--json'], { home });
      expect(online.code).toBe(EXIT.usage);
      expect(JSON.parse(online.out).running).toBe(true);
      expect(online.out).toContain('api key remote');

      const second = await cli('start');
      expect(second.code).toBe(EXIT.usage);
      expect(second.err).toContain('already running');
    } finally {
      await runCli(['stop'], { home });
    }
    const offline = await runCli(['office', 'doctor', '--json'], {
      home,
      env: { ...process.env },
    });
    const report = JSON.parse(offline.out);
    expect(report.running).toBe(false);
    expect(report.checks.map((c: { name: string }) => c.name)).toEqual(
      expect.arrayContaining(['daemon', 'execution runner', 'database'])
    );
  }, 90_000);

  it('starts only this machine’s daemon', async () => {
    expect((await cli('--context', 'away', 'start')).err).toContain(
      'this machine'
    );
  });
});

describe('office service install', () => {
  const settings = {
    node: '/usr/bin/node',
    entry: '/opt/my office/dist/server.js',
    home: '/home/me/.ai-office',
    path: '/usr/bin',
  };

  it('writes the command and environment systemd needs', () => {
    const unit = systemdUnit({ ...settings, user: 'me' });
    expect(unit).toContain(
      'ExecStart="/usr/bin/node" "/opt/my office/dist/server.js"'
    );
    expect(unit).toContain('Environment="AI_OFFICE_HOME=/home/me/.ai-office"');
    expect(unit).toContain('User=me\n');
    expect(unit).toContain('WantedBy=multi-user.target');
    expect(systemdUnit(settings)).not.toContain('User=');
    expect(
      systemdUnit({ ...settings, entry: '/a/100%/$x/server.js' })
    ).toContain('"/a/100%%/$$x/server.js"');
    expect(() =>
      systemdUnit({ ...settings, home: '/a\nExecStartPre=/bin/x' })
    ).toThrow('line break');
  });

  it('runs the web UI beside it, without the API keys', () => {
    const unit = webUnit({ ...settings, entry: '/opt/web/serve.mjs' });
    expect(unit).toContain(
      'ExecStart="/usr/bin/node" "/opt/web/serve.mjs" "--record" "/home/me/.ai-office/web.json"'
    );
    expect(unit).toContain('Environment="AI_OFFICE_HOME=/home/me/.ai-office"');
    expect(unit).not.toContain('EnvironmentFile');
    expect(unit).toContain('WantedBy=default.target');
    expect(webUnit({ ...settings, user: 'me' })).toContain('User=me\n');
    expect(
      webUnit({ ...settings, env: { AI_OFFICE_WEB_PORT: '80' } })
    ).toContain('Environment="AI_OFFICE_WEB_PORT=80"\n');
  });

  it('installs a user unit, asking before replacing another', async () => {
    const env = {
      XDG_CONFIG_HOME: path.join(home, 'xdg'),
      AI_OFFICE_WEB_PORT: '5999',
    };
    const file = path.join(home, 'xdg', 'systemd', 'user', 'ai-office.service');
    const install = (...extra: string[]) =>
      runCli(['office', 'service', 'install', '--user', ...extra], {
        home,
        env,
      });

    const first = await install();
    expect(first.code).toBe(EXIT.ok);
    expect(first.out).toContain(
      'systemctl --user enable --now ai-office.service ai-office-web.service'
    );
    const web = path.join(path.dirname(file), 'ai-office-web.service');
    expect(fs.readFileSync(web, 'utf8')).toMatch(
      /serve\.mjs[\s\S]*AI_OFFICE_WEB_PORT=5999/
    );
    expect(fs.readFileSync(file, 'utf8')).toContain(`AI_OFFICE_HOME=${home}`);
    expect((await install()).code).toBe(EXIT.ok);

    fs.writeFileSync(file, 'mine');
    expect((await install()).err).toContain('--yes');
    expect(fs.readFileSync(file, 'utf8')).toBe('mine');
    expect((await install('--yes')).code).toBe(EXIT.ok);

    fs.rmSync(web);
    expect((await install('--no-web')).out).toContain(
      'enable --now ai-office.service\n'
    );
    expect(fs.existsSync(web)).toBe(false);
  });

  it('will not run a system service as root', async () => {
    const result = await runCli(
      ['office', 'service', 'install', '--run-as', 'root', '--print'],
      { home }
    );
    expect(result.code).toBe(EXIT.usage);
    expect(result.err).toContain('--run-as');
  });
});
