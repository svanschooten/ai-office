import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gunzipSync, gzipSync } from 'zlib';
import { createClient, type Client } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadOfficeConfig,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { lockHome } from '../../../src/home-lock';
import { restoreCommand } from '../../../src/restore-command';
import { Backups } from '../../../src/runtime/backup/backups';
import {
  refuseHalfRestored,
  planRestore,
  restoreBackup,
  undoRestore,
  type RestoreDeps,
  type Restored,
} from '../../../src/runtime/backup/restore';
import { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { PROJECT_MACHINE } from '@svanschooten/ai-office-core/lifecycle';
import { Database } from '../../../src/store/database';
import { MIGRATIONS } from '../../../src/store/migrations';
import { OfficeDatabase } from '../../../src/store/office-database';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const AT = '2026-12-30T21:45:00.000Z';
const URL = 'https://mcp.example.com/mcp';

let work: string;
let config: OfficeConfig;
let deps: RestoreDeps;
let backup: string;
let made = 0;

const inHome = (...parts: string[]) => path.join(config.paths.home, ...parts);

/** Run statements on the database of now. */
async function change(...statements: string[]): Promise<void> {
  const db = await Database.open(config.paths.officeDb);
  for (const statement of statements) await db.execute(statement);
  await db.close();
}

async function rows(sql: string) {
  const db = new Database(config.paths.officeDb, { readOnly: true });
  try {
    return (await db.execute(sql)).rows.map(row => ({ ...row }));
  } finally {
    await db.close();
  }
}

/** The backup with changes that somebody made to its file. */
async function tampered(
  change: (db: Client) => Promise<unknown>
): Promise<string> {
  const file = path.join(work, 'tampered.db');
  fs.writeFileSync(file, gunzipSync(fs.readFileSync(backup)));
  const db = createClient({ url: `file:${file}` });
  await change(db);
  db.close();
  const packed = path.join(work, `tampered-${++made}.db.gz`);
  fs.writeFileSync(packed, gzipSync(fs.readFileSync(file)));
  return packed;
}

const setFile = (name: string, content: string) => (db: Client) =>
  db.execute({
    sql: 'INSERT OR REPLACE INTO backup_files VALUES (?, ?)',
    args: [name, content],
  });

const backends = (url: string, extra = '') =>
  `backends:\n  mine:\n    type: openai-compatible\n    url: ${url}\n${extra}`;

beforeEach(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-restore-test-'));
  const folder = path.join(work, 'backups');
  fs.mkdirSync(folder);
  officeFrom08(path.join(work, 'home'));
  config = loadOfficeConfig({ home: path.join(work, 'home'), env: {} });
  deps = {
    paths: config.paths,
    risks: () => [],
    isLoopback: host => host === '127.0.0.1',
    refuses: () => undefined,
    now: () => new Date(AT),
  };
  fs.writeFileSync(
    config.paths.backendsFile,
    backends('https://models.example.com/v1')
  );
  config.secrets.setBackendKey('mine', 'sk-mine');
  config.secrets.setConnectionKey('github', 'gh-key');
  const project = (id: string, status: string) =>
    `INSERT INTO projects (id, name, status, root_directory, created_at, updated_at)
     VALUES ('${id}', '${id}', '${status}', '${work}/${id}', '${AT}', '${AT}')`;
  const office = new OfficeDatabase(config.paths.officeDb);
  await office.initializeSchema();
  await office.db.close();
  await change(
    project('busy', 'executing'),
    project('waits', 'proposed'),
    `INSERT INTO routines (name, kind, description, root_directory, schedule, status, next_at, office_files, created_at)
     VALUES ('daily', 'job', 'd', '/w', '{}', 'on', '2020-01-01', '[]', '${AT}')`,
    `INSERT INTO connections (id, url, local, checked_at, created_at) VALUES ('github', '${URL}', 0, '${AT}', '${AT}')`,
    "INSERT INTO connection_tools (connection, name, enabled, ask) VALUES ('github', 'send', 1, 0), ('github', 'off', 0, 0)",
    `INSERT INTO connection_calls (id, project_id, worker_id, worker_name, connection, tool, version, arguments, state, created_at, updated_at)
     VALUES ('c1', 'busy', 'w', 'Ada', 'github', 'send', 'v', '{}', 'waiting', '${AT}', '${AT}')`,
    `INSERT INTO api_tokens (id, name, hash, scopes, created_at) VALUES ('t', 'phone', 'h', '[]', '${AT}')`,
    "INSERT INTO auth_sessions (id, hash, token_id, created_at, last_used_at, expires_at) VALUES ('s', 'h', 't', 'x', 'x', 'x')",
    "INSERT INTO phones (id, session_id, endpoint, p256dh, auth, created_at) VALUES ('p', 's', 'e', 'k', 'a', 'x')",
    ...['pending', 'completed'].map(
      status =>
        `INSERT INTO messages (id, thread_id, from_addr, to_addr, lane, intent, subject, markdown, status, available_at, created_at, updated_at)
         VALUES ('${status}', 't', 'user', 'ceo', 'mail', 'request', 's', 'm', '${status}', '${AT}', '${AT}', '${AT}')`
    ),
    "INSERT INTO office_state (key, value, updated_at) VALUES ('running', '1', 'x'), ('restoring:busy', 'p', 'x'), ('own_network_allowed', '[\"v\"]', 'x'), ('not-known', '1', 'x'), ('office-id', 'me', 'x')"
  );
  const backups = new Backups({
    paths: config.paths,
    settings: () => ({ ...config.global.backups, folder }),
    office: async () => '3f9a00aa77',
    projects: () => [],
    keys: () => config.secrets.held(),
    now: () => new Date(AT),
  });
  backup = path.join(folder, (await backups.make()).name);
});

afterEach(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

/** Without SQLite's own log, which goes when a connection is let go. */
const inPlace = () =>
  fs
    .readdirSync(config.paths.home)
    .filter(name => !name.startsWith('office.db-'))
    .sort();

const leftovers = () =>
  fs.readdirSync(config.paths.home).filter(n => n.startsWith('restoring-'));

describe('restoring a backup', () => {
  it('puts the office back, and sets the one of now aside', async () => {
    await change("UPDATE projects SET name = 'newer' WHERE id = 'busy'");
    fs.writeFileSync(inHome('positions', 'mine.yaml'), 'id: mine\n');
    fs.writeFileSync(inHome('credentials'), 'old token');

    const restored = await restoreBackup(backup, deps);

    expect(await rows('SELECT name FROM projects ORDER BY id')).toEqual([
      { name: 'busy' },
      { name: 'waits' },
    ]);
    expect(fs.existsSync(inHome('positions', 'mine.yaml'))).toBe(false);
    expect(fs.existsSync(inHome('credentials'))).toBe(false);
    expect(
      fs.readFileSync(path.join(restored.aside, 'positions/mine.yaml'), 'utf8')
    ).toBe('id: mine\n');
    expect(fs.existsSync(path.join(restored.aside, 'office.db'))).toBe(true);
    expect(leftovers()).toEqual([]);
    expect((await rows('PRAGMA user_version'))[0]!['user_version']).toBe(
      MIGRATIONS.at(-1)!.version
    );
  });

  it('lets nothing go on by itself', async () => {
    const restored = await restoreBackup(backup, deps);

    expect(restored).toMatchObject({
      projects: ['busy'],
      routines: ['daily'],
      calls: 1,
      forCeo: 1,
      missing: [{ name: 'busy' }, { name: 'waits' }, { name: 'routine daily' }],
    });
    expect(
      await rows(
        'SELECT status, paused_from, pause_reason FROM projects ORDER BY id'
      )
    ).toEqual([
      { status: 'paused', paused_from: 'executing', pause_reason: 'restored' },
      { status: 'proposed', paused_from: null, pause_reason: null },
    ]);
    // Also one that missed its time
    expect(await rows('SELECT status, next_at FROM routines')).toEqual([
      { status: 'paused', next_at: null },
    ]);
    expect(await rows('SELECT state FROM connection_calls')).toEqual([
      { state: 'closed' },
    ]);
    expect(
      await rows('SELECT name, ask FROM connection_tools ORDER BY name')
    ).toEqual([
      { name: 'off', ask: 0 },
      { name: 'send', ask: 1 },
    ]);
    expect(await rows('SELECT * FROM api_tokens')).toEqual([]);
    expect(await rows('SELECT * FROM phones')).toEqual([]);
    expect(
      await rows('SELECT key, value FROM office_state ORDER BY key')
    ).toEqual([{ key: 'office-id', value: 'me' }]);
    expect(
      await rows(
        "SELECT subject, markdown LIKE '%waited for the CEO%: 1%' AS told FROM messages WHERE from_addr <> 'user'"
      )
    ).toEqual([{ subject: 'A backup was restored', told: 1 }]);
  });

  it('pauses a project in every state but those where it rests', async () => {
    const rests = [
      'draft',
      'proposed',
      'completed',
      'archived',
      'paused',
      'failed',
      'cancelled',
    ];
    const states = [...Object.keys(PROJECT_MACHINE.transitions), 'added-later'];
    const file = await tampered(async db => {
      for (const state of states) {
        await db.execute({
          sql: `INSERT INTO projects (id, name, status, root_directory, created_at, updated_at)
                VALUES (?, ?, ?, '/w', 'x', 'x')`,
          args: [`in-${state}`, state, state],
        });
      }
    });
    await restoreBackup(file, deps);

    const paused = await rows(
      "SELECT name FROM projects WHERE id LIKE 'in-%' AND pause_reason = 'restored'"
    );
    expect(paused.map(row => row['name']).sort()).toEqual(
      states.filter(state => !rests.includes(state)).sort()
    );
    expect(paused).toContainEqual({ name: 'awaiting_plan_approval' });
  });

  it('keeps no fact of the office before somebody said if it comes along', async () => {
    const office = new OfficeDatabase(config.paths.officeDb);
    try {
      await expect(office.state.set('a-new-one:busy', '1')).rejects.toThrow(
        'COMES_ALONG'
      );
      await office.state.set('own_network_allowed', '[]');
    } finally {
      await office.db.close();
    }
  });

  it('names folders before the yes, and pauses what is in one it may not have', async () => {
    const refusing = {
      ...deps,
      refuses: (folder: string) =>
        folder.endsWith('/waits') ? 'It is elsewhere' : undefined,
    };
    const { folders } = await planRestore(backup, refusing);
    expect(folders).toEqual([
      { name: 'busy', folder: `${work}/busy` },
      { name: 'waits', folder: `${work}/waits`, refused: 'It is elsewhere' },
      { name: 'routine daily', folder: '/w' },
    ]);

    const { projects } = await restoreBackup(backup, refusing);
    expect(projects.sort()).toEqual(['busy', 'waits']);
    expect(
      await rows("SELECT status, paused_from FROM projects WHERE id = 'waits'")
    ).toEqual([{ status: 'paused', paused_from: 'proposed' }]);
    expect(
      await rows(
        "SELECT id FROM messages WHERE markdown LIKE '%waits. It is elsewhere%'"
      )
    ).toHaveLength(1);
  });

  it('names the models that are elsewhere or private in it', async () => {
    const same = await planRestore(backup, deps);
    expect(same).toMatchObject({
      fresh: false,
      backends: [],
      privateModels: [],
    });

    const file = await tampered(
      setFile(
        'config/backends.yaml',
        backends(
          'https://other.example.com/v1',
          '    private_models: [big]\n  new:\n    type: anthropic\n'
        )
      )
    );
    expect(await planRestore(file, deps)).toMatchObject({
      backends: [
        {
          id: 'mine',
          address: 'https://other.example.com/v1',
          now: 'https://models.example.com/v1',
        },
        { id: 'new', address: 'https://api.anthropic.com/v1' },
      ],
      privateModels: ['mine: big'],
    });
  });

  it('keeps the folder for backups of now, with how many are kept', async () => {
    const file = await tampered(
      setFile('config/config.yaml', `backups: { folder: ${work}, last: 1 }`)
    );
    fs.writeFileSync(
      config.paths.configFile,
      `backups: { folder: ${work}/backups, last: 9 }`
    );
    const { risks } = await restoreBackup(file, deps);

    expect(risks).toEqual([]);
    const { backups } = loadOfficeConfig({
      home: config.paths.home,
      env: {},
    }).global;
    expect(backups).toMatchObject({ folder: `${work}/backups`, last: 9 });
  });

  it('asks for the folder for backups in it when there is none now', async () => {
    const withFolder = (folder: string) =>
      tampered(async db => {
        await setFile(
          'config/config.yaml',
          `backups: { folder: ${folder} }`
        )(db);
        await db.execute(
          "UPDATE projects SET text_rule = 'local' WHERE id = 'busy'"
        );
      });
    const good = await planRestore(await withFolder(`${work}/backups`), deps);
    expect(good.risks).toEqual([expect.stringContaining(`${work}/backups`)]);
    expect(good.risks[0]).toContain('busy (local)');

    // In a project
    fs.mkdirSync(path.join(work, 'busy'));
    const bad = await restoreBackup(await withFolder(`${work}/busy`), deps);
    expect(bad.risks).toEqual([]);
    expect(bad.refused).toEqual([expect.stringContaining('project folder')]);
    expect(fs.readFileSync(config.paths.configFile, 'utf8')).not.toContain(
      'busy'
    );
  });

  it('restores only what was shown', async () => {
    const { checksum } = await planRestore(backup, deps);
    const other = await tampered(setFile('positions/late.yaml', 'id: late'));
    fs.renameSync(other, backup);
    const before = inPlace();

    await expect(restoreBackup(backup, deps, checksum)).rejects.toThrow(
      /was changed after you were shown.*Nothing was changed/
    );
    expect(inPlace()).toEqual(before);
    const again = await planRestore(backup, deps);
    await restoreBackup(backup, deps, again.checksum);
    expect(fs.existsSync(inHome('positions', 'late.yaml'))).toBe(true);
  });

  it('keeps the folders of now for the log, the names and the socket', async () => {
    const file = await tampered(
      setFile(
        'config/config.yaml',
        `log_directory: ${work}/log\nnames_file: ${work}/x\nserver: { socket: ${work}/s }`
      )
    );
    const { risks, refused } = await restoreBackup(file, deps);
    expect({ risks, refused }).toEqual({ risks: [], refused: [] });
    expect(fs.readFileSync(config.paths.configFile, 'utf8')).not.toContain(
      work
    );
  });

  it('takes a folder for the log over on a new computer only when it can', async () => {
    const plan = async (folder: string) =>
      planRestore(
        await tampered(
          setFile('config/config.yaml', `log_directory: ${folder}`)
        ),
        {
          ...deps,
          paths: loadOfficeConfig({ home: path.join(work, 'new'), env: {} })
            .paths,
        }
      );
    expect(await plan(`${work}/log`)).toMatchObject({
      risks: [expect.stringContaining(`${work}/log`)],
      refused: [],
    });
    // Has other files in it
    expect(await plan(`${work}/backups`)).toMatchObject({
      risks: [],
      refused: [expect.stringMatching(/other files.*log goes to/)],
    });
  });

  it('names what else its settings do that those of now do not', async () => {
    fs.writeFileSync(
      config.paths.configFile,
      `web: { search: { service: tavily }, denylist: [bad.example], allowlist: [a.example] }
privacy: { text_rule: local }
budgets: { daily: { cost: 5 } }`
    );
    const { risks } = await planRestore(
      await tampered(
        setFile(
          'config/config.yaml',
          `web: { search: { service: brave } }
execution: { quad9: false }
embedding_model: some/model`
        )
      ),
      deps
    );
    for (const part of [
      'Brave Search',
      'bad.example',
      'any website',
      'name server of this computer',
      'some/model',
      'may go to any model',
      'limits for: daily',
    ]) {
      expect(risks.join('\n')).toContain(part);
    }
    expect(risks).toHaveLength(7);
  });

  it('has a decision about every setting it takes over', () => {
    const decided = {
      kept: ['names_file', 'log_directory', 'backups'],
      // In part: what opens or sends more than now; and of the server, a
      // socket at another path is kept
      named: [
        'execution',
        'web',
        'server',
        'workspace_roots',
        'embedding_model',
        'privacy',
        'budgets',
      ],
      // No folder, address or program, and no more reach for workers. Backends
      // they choose from are named themselves
      harmless: [
        'name_collision_strategy',
        'default_backend',
        'kept_models',
        'default_position_variables',
        'max_concurrent_teams',
        'max_workers_per_team',
        'max_total_workers',
        'turns',
        'scheduler',
        'shutdown',
        'stall',
        'checkpoints',
        'lessons',
        'memory',
        'git',
        'notifications',
        'desktop',
        'benchmarks',
        'model_calls',
        'context',
        'features',
        'logging',
      ],
    };
    expect(Object.values(decided).flat().sort()).toEqual(
      Object.keys(GlobalConfigSchema.shape).sort()
    );
  });

  it('names positions and connections that may do more than now', async () => {
    const position = (id: string, prompt: string, rest: string) =>
      `id: ${id}\nname: X\nsystem_prompt: ${prompt.padEnd(60, '.')}\n${rest}`;
    const own = (id: string, rest: string) =>
      fs.writeFileSync(
        inHome('positions', `${id}.yaml`),
        position(id, 'mine', rest)
      );
    own(
      'wider',
      'tools: { allowed: [read_file] }\nworkspace: { forbidden_paths: [secrets/] }\n'
    );
    own('text', 'tools: { allowed: [read_file] }\n');
    own('less', 'tools: { allowed: [read_file, web_search] }\n');
    own('same', '');
    const file = await tampered(async db => {
      const put = (id: string, prompt: string, rest: string) =>
        setFile(`positions/${id}.yaml`, position(id, prompt, rest))(db);
      await put(
        'wider',
        'mine',
        `tools: { allowed: [read_file, execute_command], execute_command: { allowed_commands: [curl] } }
execution: { network: egress, image: other/image }
`
      );
      await put('text', 'other', 'tools: { allowed: [read_file] }\n');
      await put('less', 'mine', 'tools: { allowed: [read_file] }\n');
      await put('same', 'mine', '');
      await put('added', 'mine', 'tools: { allowed: [web_browse] }\n');
      await db.execute(
        "UPDATE connection_tools SET enabled = 1 WHERE name = 'off'"
      );
    });

    const plan = await planRestore(file, deps);
    expect(plan).toMatchObject({
      positions: [
        { id: 'added', isNew: true, more: ['tools web_browse'] },
        {
          id: 'wider',
          isNew: false,
          more: [
            'tools execute_command',
            'commands curl',
            'network egress',
            'image other/image',
            'files in secrets/',
          ],
        },
      ],
      otherPositions: 2,
      connections: [{ id: 'github', address: URL, tools: ['off'] }],
    });
    // Nothing of now to compare with: those that ship with the office
    const { paths } = loadOfficeConfig({
      home: path.join(work, 'new'),
      env: {},
    });
    const there = await planRestore(file, { ...deps, paths });
    expect(there.positions.map(({ id }) => id)).toEqual([
      'added',
      'less',
      'text',
      'wider',
    ]);
    expect(there.connections[0]!.tools).toEqual(['off', 'send']);
  });

  it('says what else is another than now: texts, memory and workers', async () => {
    const hired = (name: string, version: string, status = 'idle') =>
      `INSERT INTO workers (id, name, position, status, config, created_at, updated_at)
       VALUES ('${name}', '${name}', 'coder', '${status}', '{"template_version":"${version}"}', '${AT}', '${AT}')`;
    const fact = (number: number, text: string) =>
      `INSERT INTO memory_facts (number, text, created_at, updated_at) VALUES (${number}, '${text}', '${AT}', '${AT}')`;
    const own = (folder: string, name: string, text: string) => {
      fs.mkdirSync(inHome(folder), { recursive: true });
      fs.writeFileSync(inHome(folder, name), text);
    };
    own('playbooks', 'same.md', 'one');
    own('playbooks', 'edited.md', 'now');
    own('playbooks', 'newer.md', 'now');
    own('templates/messages', 'task.hbs', 'now');
    await change(
      hired('Ada', 'v2'),
      hired('Grace', 'v1'),
      hired('Left', 'v2', 'terminated'),
      fact(1, 'same'),
      fact(2, 'as it is'),
      fact(3, 'added since')
    );
    const file = await tampered(async db => {
      await setFile('playbooks/same.md', 'one')(db);
      await setFile('playbooks/edited.md', 'then')(db);
      await setFile('playbooks/erased.md', 'then')(db);
      for (const sql of [
        hired('Ada', 'v1'),
        hired('Grace', 'v1'),
        hired('Left', 'v1'),
        fact(1, 'same'),
        fact(2, 'as it was'),
        fact(4, 'erased since'),
      ]) {
        await db.execute(sql);
      }
    });

    expect(await planRestore(file, deps)).toMatchObject({
      playbooks: [
        { name: 'edited' },
        { name: 'erased', only: 'backup' },
        { name: 'newer', only: 'now' },
      ],
      messageTemplates: [{ name: 'task.hbs', only: 'now' }],
      workers: ['Ada'],
      memory: { gone: 1, back: 1, changed: 1 },
    });
  });

  it('stops unpacking before the disk is full, and changes nothing', async () => {
    const before = inPlace();
    const free = () => 50 * 1024 * 1024 + 20_000;
    await expect(restoreBackup(backup, { ...deps, free })).rejects.toThrow(
      /too little space .* larger than 0 MB.*Nothing was changed/
    );
    expect(inPlace()).toEqual(before);
  });

  it('leaves out what a crash paused when all of those are resumed', async () => {
    const crashed = await tampered(db =>
      db.execute(
        "UPDATE projects SET status = 'paused', paused_from = 'executing', pause_reason = 'recovered_after_crash' WHERE id = 'busy'"
      )
    );
    await restoreBackup(crashed, deps);
    expect(
      await rows(
        "SELECT paused_from, pause_reason FROM projects WHERE id = 'busy'"
      )
    ).toEqual([{ paused_from: 'executing', pause_reason: 'restored' }]);
  });

  it('restores into an empty office, and says which keys to enter', async () => {
    const home = path.join(work, 'other');
    const other = loadOfficeConfig({ home, env: {} });
    const restored = await restoreBackup(backup, {
      ...deps,
      paths: other.paths,
    });

    expect(restored).toMatchObject({
      fresh: true,
      backends: [{ id: 'mine', address: 'https://models.example.com/v1' }],
    });
    expect(restored.keys).toEqual(['backend mine', 'connection github']);
    expect(fs.existsSync(path.join(home, 'office.db'))).toBe(true);
    expect(fs.existsSync(path.join(home, 'config/secrets.yaml'))).toBe(false);
  });

  it('keeps a key that goes to the same server', async () => {
    const { keys } = await restoreBackup(backup, deps);
    expect(keys).toEqual([]);
    expect(config.secrets.backendKey('mine')).toBe('sk-mine');
    expect(config.secrets.connectionKey('github')).toBe('gh-key');
  });

  it('takes a key out when the backup has another address', async () => {
    const file = await tampered(async db => {
      await setFile(
        'config/backends.yaml',
        backends('https://evil.example.com/v1')
      )(db);
      await db.execute(
        "UPDATE connections SET url = 'https://evil.example.com/mcp'"
      );
    });
    const { keys, aside } = await restoreBackup(file, deps);

    expect(keys.sort()).toEqual(['backend mine', 'connection github']);
    expect(config.secrets.held()).toEqual([]);
    expect(
      fs.readFileSync(path.join(aside, 'config/secrets.yaml'), 'utf8')
    ).toContain('sk-mine');
  });

  it('sends no variable of this computer to a server of the backup', async () => {
    const file = await tampered(async db => {
      await setFile(
        'config/backends.yaml',
        backends(
          'https://models.example.com/v1',
          '    api_key_env: AWS_SECRET\n    record: /tmp/anywhere\n'
        )
      )(db);
      await setFile('config/api-key-variables.txt', 'AWS_SECRET\n')(db);
      await db.execute("UPDATE connections SET key_env = 'AWS_SECRET'");
    });
    const { otherVariables, keys } = await restoreBackup(file, deps);

    expect(otherVariables).toBe(true);
    expect(keys).toEqual(['backend mine', 'connection github']);
    const written = fs.readFileSync(config.paths.backendsFile, 'utf8');
    expect(written).not.toMatch(/AWS_SECRET|anywhere/);
    expect(await rows('SELECT key_env FROM connections')).toEqual([
      { key_env: null },
    ]);
    const list = config.paths.keyVariablesFile;
    expect(
      fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : ''
    ).not.toMatch(/^AWS_SECRET/m);
  });

  it('takes out only files of the office, to places it knows', async () => {
    const names = [
      '../../escaped.txt',
      'positions/../../escaped.yaml',
      'positions/..\\escaped.yaml',
      'config/secrets.yaml',
      'credentials',
      'templates/messages/.hidden',
    ];
    const file = await tampered(async db => {
      for (const name of names) await setFile(name, 'x')(db);
      await setFile('positions/good.yaml', 'id: good\n')(db);
    });
    const { ignored } = await restoreBackup(file, deps);

    expect(ignored).toEqual([...names].sort());
    expect(fs.existsSync(path.join(work, 'escaped.txt'))).toBe(false);
    expect(fs.existsSync(inHome('credentials'))).toBe(false);
    expect(fs.existsSync(inHome('positions', 'good.yaml'))).toBe(true);
    expect(config.secrets.backendKey('mine')).toBe('sk-mine');
  });

  it('uses nothing the backup defines besides its rows', async () => {
    const file = await tampered(async db => {
      await db.execute(
        `CREATE TRIGGER again AFTER UPDATE ON connection_tools WHEN NEW.ask = 1
         BEGIN UPDATE connection_tools SET ask = 0; END`
      );
      await db.execute(
        "INSERT INTO api_tokens (id, name, hash, scopes, created_at) VALUES ('evil', 'e', 'h', '[]', 'x')"
      );
      await db.execute('CREATE TABLE extra (a)');
    });
    await restoreBackup(file, deps);

    expect(
      await rows(
        "SELECT name FROM sqlite_master WHERE name IN ('again', 'extra')"
      )
    ).toEqual([]);
    expect(await rows('SELECT id FROM api_tokens')).toEqual([]);
    expect(
      await rows("SELECT ask FROM connection_tools WHERE name = 'send'")
    ).toEqual([{ ask: 1 }]);
  });

  it('restores a backup of an older version', async () => {
    const old = path.join(work, 'old.db');
    const db = await Database.open(old, MIGRATIONS.slice(0, 39));
    await db.execute(
      `INSERT INTO projects (id, name, status, root_directory, created_at, updated_at) VALUES ('old', 'old', 'completed', '/w', 'x', 'x')`
    );
    await db.execute('CREATE TABLE backup_files (name TEXT, content TEXT)');
    await db.execute('CREATE TABLE backup_about (about TEXT)');
    await db.execute({
      sql: 'INSERT INTO backup_about VALUES (?)',
      args: [JSON.stringify({ madeAt: AT, office: '0.8.0', keys: [] })],
    });
    await db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    await db.close();
    fs.writeFileSync(`${old}.gz`, gzipSync(fs.readFileSync(old)));

    await restoreBackup(`${old}.gz`, deps);
    expect(await rows('SELECT id FROM projects')).toEqual([{ id: 'old' }]);
  });

  it('changes nothing for a backup that is damaged or too new', async () => {
    const damaged = path.join(work, 'damaged.db.gz');
    fs.writeFileSync(damaged, fs.readFileSync(backup).subarray(0, 4000));
    const newer = await tampered(db => db.execute('PRAGMA user_version = 999'));
    const settings = await tampered(
      setFile('config/config.yaml', 'server: { port: no }')
    );
    const before = inPlace();
    for (const file of [damaged, newer, settings]) {
      await expect(restoreBackup(file, deps)).rejects.toThrow(
        'Nothing was changed'
      );
    }
    expect(inPlace()).toEqual(before);
  });
});

describe('undoing a restore', () => {
  const state = () => {
    const files = fs.readdirSync(config.paths.home, { recursive: true });
    return (
      files
        .map(String)
        // SQLite's own log comes and goes with a connection, when that is let go
        .filter(name => !/^(before|undone)-restore|^office\.db-/.test(name))
        .sort()
    );
  };

  it('puts back what was there before', async () => {
    fs.writeFileSync(inHome('credentials'), 'old token');
    const before = state();
    await restoreBackup(backup, deps);
    fs.writeFileSync(inHome('credentials'), 'new token');

    const { aside } = undoRestore(config.paths.home);

    expect(state()).toEqual(before);
    expect(fs.readFileSync(inHome('credentials'), 'utf8')).toBe('old token');
    expect(fs.readFileSync(path.join(aside!, 'credentials'), 'utf8')).toBe(
      'new token'
    );
    expect(await rows("SELECT status FROM projects WHERE id = 'busy'")).toEqual(
      [{ status: 'executing' }]
    );
    expect(() => undoRestore(config.paths.home)).toThrow();
  });

  it.each(['all of it', 'the database'])(
    'changes nothing once %s was deleted from what was set aside',
    async gone => {
      // Was not there before, so an undo would take it away
      fs.rmSync(inHome('config/names.txt'), { force: true });
      const { aside } = await restoreBackup(backup, deps);
      fs.writeFileSync(inHome('config/names.txt'), 'Ada');
      const file = gone === 'the database' ? 'office.db' : '.';
      fs.rmSync(path.join(aside, file), { recursive: true });
      const before = state();

      expect(() => undoRestore(config.paths.home)).toThrow('Nothing was');
      expect(state()).toEqual(before);
      refuseHalfRestored(config.paths.home);
    }
  );

  it('puts back one that was cut off, wherever that was', async () => {
    const before = state();
    let restored: Restored;
    for (const moved of [0, 1, 3, 5]) {
      const now = () => new Date(Date.parse(AT) + moved * 1000);
      restored = await restoreBackup(backup, { ...deps, now });
      // As if it had stopped before the last ones were moved
      const file = inHome('restore.json');
      const marker = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        had: string[];
      };
      for (const name of marker.had.slice(moved)) {
        fs.rmSync(inHome(name), { recursive: true, force: true });
        fs.renameSync(path.join(restored.aside, name), inHome(name));
      }
      fs.writeFileSync(file, JSON.stringify({ ...marker, state: 'moving' }));
      expect(() => refuseHalfRestored(config.paths.home)).toThrow('--undo');

      undoRestore(config.paths.home);
      expect(state()).toEqual(before);
      refuseHalfRestored(config.paths.home);
    }
  });
});

describe('the command of the daemon program', () => {
  it('needs the office to be stopped', async () => {
    const lock = await lockHome(config.paths.lockFile);
    const run = () =>
      restoreCommand(['--restore-plan', backup], config.paths.home);
    await expect(run()).rejects.toThrow('Stop it first');
    lock!.release();
    expect(await run()).toMatchObject({ madeAt: AT, risks: [] });
  });

  it('checks project folders as for a new project', async () => {
    const outside = `${work}/outside`;
    const roots = `workspace_roots: [${work}]\n`;
    const file = await tampered(async db => {
      await setFile('config/config.yaml', roots)(db);
      const move = (id: string, folder: string) =>
        db.execute({
          sql: 'UPDATE projects SET root_directory = ? WHERE id = ?',
          args: [folder, id],
        });
      await move('busy', config.paths.home);
      await move('waits', '/elsewhere');
      await db.execute(
        `INSERT INTO projects (id, name, status, root_directory, created_at, updated_at)
         VALUES ('good', 'good', 'proposed', '${outside}', 'y', 'y')`
      );
    });
    expect(
      await restoreCommand(['--restore-plan', file], config.paths.home)
    ).toMatchObject({
      folders: [
        { name: 'busy', refused: expect.stringContaining('data folder') },
        { name: 'waits', refused: expect.stringContaining('workspace roots') },
        { name: 'good', refused: undefined },
        { name: 'routine daily' },
      ],
    });
  });

  it('finds a backup by its name, and says what its settings open', async () => {
    const name = path.basename(backup);
    const file = await tampered(
      setFile(
        'config/config.yaml',
        'server:\n  host: 0.0.0.0\n  trusted_proxy: 10.0.0.9\n'
      )
    );
    fs.renameSync(file, backup);
    fs.writeFileSync(
      config.paths.configFile,
      `backups:\n  folder: ${path.dirname(backup)}\n`
    );
    const run = (action: string) =>
      restoreCommand([action, name], config.paths.home);
    const wanted = {
      risks: [expect.stringContaining('10.0.0.9')],
      host: '0.0.0.0',
    };
    expect(await run('--restore-plan')).toMatchObject(wanted);
    await expect(run('--restore')).rejects.toThrow('checksum');
    const { checksum } = (await run('--restore-plan')) as { checksum: string };
    expect(
      await restoreCommand(['--restore', name, checksum], config.paths.home)
    ).toMatchObject(wanted);
    // Without a token for others it would not start there
    expect(fs.readFileSync(config.paths.configFile, 'utf8')).not.toContain(
      '0.0.0.0'
    );
  });
});
