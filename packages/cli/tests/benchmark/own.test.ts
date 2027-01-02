import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  assign,
  copyOffice,
  readOwnOffice,
  removeKeys,
  serverName,
  unpriced,
  withAssignment,
} from '../../src/benchmark/own';
import { TemporaryOffice } from '../../src/benchmark/office';
import { setupsOf } from '../../src/benchmark/positions';
import { isLocalServer } from '@svanschooten/ai-office-core/config/providers';

const PRICE = { input_per_mtok: 1, output_per_mtok: 2 };

describe('your own office in the benchmark', () => {
  let dir: string;
  let home: string;
  let copy: string;
  const write = (file: string, text: string | object) => {
    const full = path.join(home, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(
      full,
      typeof text === 'string' ? text : yaml.stringify(text)
    );
  };
  const copied = (file: string) =>
    fs.readFileSync(path.join(copy, file), 'utf8');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-own-'));
    home = path.join(dir, 'home');
    copy = path.join(dir, 'copy');
    write('config/backends.yaml', {
      backends: {
        mine: { type: 'openai-compatible', url: 'http://192.168.1.5:1234/v1' },
        cloud: {
          type: 'openai-compatible',
          url: 'https://api.example.com/v1',
          api_key_env: 'BENCHMARK_TEST_KEY',
          api_key: 'literal-key',
          pricing: { big: PRICE, 'org/model': PRICE },
        },
      },
    });
    write('config/config.yaml', {
      default_backend: 'mine',
      workspace_roots: ['/secret/place'],
      context: { summary_model: 'small', max_entry_chars: 5 },
      web: { search: { service: 'tavily' } },
      memory: { propose: true },
    });
    write('config/secrets.yaml', {
      backends: { cloud: { api_key: 'stored-key' } },
      search: { tavily: { api_key: 'search-key' } },
    });
    write('positions/ceo.yaml', '# mine\nid: ceo\nbackend: cloud\nmodel: big');
    write(
      'positions/poet.yaml',
      'id: poet\ndefault_backend: mine\nsystem_prompt: Rhyme'
    );
    write('office.db', 'my projects');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const of = (position: string) =>
    readOwnOffice(home).assignments.find(a => a.position === position);

  it('knows what each position works with', () => {
    expect(of('ceo')).toMatchObject({ backend: 'cloud', model: 'big' });
    // What it leaves open is the CEO's
    expect(of('poet')).toMatchObject({ backend: 'mine', model: 'big' });
    // Shipped, in an office from before 0.9.0, and then in a new one
    expect(of('coder')).toMatchObject({ backend: 'lmstudio' });
    // Limits, folders and the like are the test's
    expect(readOwnOffice(home).config).toEqual({
      context: { summary_model: 'small' },
      lessons: {},
    });
    write('config/config.yaml', { kept_models: {} });
    expect(of('coder')).toMatchObject({ backend: 'cloud', model: 'big' });
    expect(() => readOwnOffice(copy)).toThrow(/--base/);
  });

  it('copies the guidance, backends and keys, and nothing else', () => {
    vi.stubEnv('BENCHMARK_TEST_KEY', 'from-env');
    write('playbooks/lessons.md', '## coder\n\n- Test first.');
    write('playbooks/notes.txt', 'private');
    const before = fs.readFileSync(path.join(home, 'positions/ceo.yaml'));
    const env: NodeJS.ProcessEnv = {};

    const own = readOwnOffice(home);
    const change = assign(own, { position: 'ceo', model: 'mine/tiny' });
    copyOffice(withAssignment(own, change), copy, env);

    expect(env).toEqual({ BENCHMARK_TEST_KEY: 'from-env' });
    // Not office.db, which has what the office remembers of you (ADR-034)
    expect(fs.readdirSync(copy).sort()).toEqual([
      'config',
      'playbooks',
      'positions',
    ]);
    expect(fs.readdirSync(path.join(copy, 'playbooks'))).toEqual([
      'lessons.md',
    ]);
    expect(copied('positions/ceo.yaml')).toBe(
      '# mine\nid: ceo\nbackend: mine\nmodel: tiny\n'
    );
    expect(copied('config/secrets.yaml')).not.toContain('search-key');
    for (const file of ['secrets.yaml', 'backends.yaml']) {
      const { mode } = fs.statSync(path.join(copy, 'config', file));
      expect(mode & 0o077).toBe(0);
    }
    expect(fs.readFileSync(path.join(home, 'positions/ceo.yaml'))).toEqual(
      before
    );
  });

  // A run has no connections and no memory (ADR-033, ADR-034): it works in
  // a new home, and this is all that gets there from your own
  it('takes along neither a connection nor what is remembered of you', () => {
    write('config/secrets.yaml', {
      backends: { cloud: { api_key: 'stored-key' } },
      connections: { github: { api_key: 'connection-key' } },
    });
    // Both are kept in the database
    write('office.db', 'a remembered fact; the github connection');
    write('office.db-wal', 'a fact not yet written back');
    vi.stubEnv('AI_OFFICE_HOME', home);
    vi.stubEnv('GITHUB_TOKEN', 'token-in-a-variable');

    const env: NodeJS.ProcessEnv = {};
    copyOffice(readOwnOffice(home), copy, env);

    const files = fs
      .readdirSync(copy, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile());
    expect(files.map(f => f.name)).not.toContain('office.db');
    for (const file of files) {
      const text = fs.readFileSync(
        path.join(file.parentPath, file.name),
        'utf8'
      );
      expect(text, file.name).not.toMatch(
        /connection-key|remembered fact|fact not yet/
      );
    }
    expect(Object.keys(env)).not.toContain('GITHUB_TOKEN');
    expect(Object.keys(env)).not.toContain('AI_OFFICE_HOME');
  });

  it('is a new home each time, which the daemon of a run gets', () => {
    vi.stubEnv('AI_OFFICE_HOME', home);
    vi.stubEnv('GITHUB_TOKEN', 'token-in-a-variable');
    class Unstarted extends TemporaryOffice {
      static configured() {
        const office = new Unstarted(20_000);
        office.configure({
          prepare: (temporary, env) =>
            copyOffice(readOwnOffice(home), temporary, env),
        });
        return office;
      }
      get variables() {
        return this.env;
      }
    }

    const office = Unstarted.configured();
    try {
      expect(office.home).not.toBe(home);
      expect(office.variables['AI_OFFICE_HOME']).toBe(office.home);
      expect(office.variables).not.toHaveProperty('GITHUB_TOKEN');
      expect(fs.existsSync(path.join(office.home, 'office.db'))).toBe(false);
    } finally {
      fs.rmSync(path.dirname(office.home), { recursive: true, force: true });
    }
  });

  it('reads a position from the file the office would, whatever its name', () => {
    const file = (model: string) =>
      `id: coder\nsystem_prompt: Mine\ndefault_backend: cloud\ndefault_model: ${model}`;
    write('positions/coder.yaml', file('old'));
    write('positions/my-coder.yml', file('big'));
    write(
      'positions/writer.yaml',
      'id: writer\nsystem_prompt: x\nplaybooks: [mine]'
    );
    write('playbooks/other.md', '---\ntitle: Mine\nid: mine\n---\nText');

    expect(of('coder')).toMatchObject({ backend: 'cloud', model: 'big' });
    expect(setupsOf(['coder', 'writer'], home)).toMatchObject([
      { model: 'big', template: 'changed' },
      { changes: ['playbooks'] },
    ]);

    const own = readOwnOffice(home);
    const swap = assign(own, { position: 'coder', model: 'mine/tiny' });
    copyOffice(withAssignment(own, swap), copy, {});
    const files = fs.readdirSync(path.join(copy, 'positions'));
    expect(files.filter(name => name.includes('coder'))).toEqual([
      'coder.yaml',
    ]);
    expect(copied('positions/coder.yaml')).toContain('system_prompt: Mine');
    expect(setupsOf(['coder'], copy)[0]).toMatchObject({
      model: 'tiny',
      template: 'changed',
    });
  });

  it('leaves no key in an office that is kept', () => {
    copyOffice(readOwnOffice(home), copy, {});
    expect(copied('config/secrets.yaml')).toContain('stored-key');

    removeKeys(copy);

    expect(fs.readdirSync(path.join(copy, 'config'))).toEqual([
      'backends.yaml',
    ]);
    expect(copied('config/backends.yaml')).toContain('api.example.com');
    expect(copied('config/backends.yaml')).not.toContain('literal-key');
  });

  it('swaps within a backend or to another one', () => {
    const own = readOwnOffice(home);
    const swap = (model: string) => assign(own, { position: 'ceo', model });

    expect(swap('mine/a/b')).toMatchObject({ backend: 'mine', model: 'a/b' });
    // Not a backend: part of the model's name
    expect(swap('org/model')).toMatchObject({
      backend: 'cloud',
      model: 'org/model',
    });
    expect(() => assign(own, { position: 'gone', model: 'a' })).toThrow(
      /no position "gone"/
    );
  });

  it('wants a price for what is paid', () => {
    const own = readOwnOffice(home);
    const ceo = (model: string) =>
      withAssignment(own, assign(own, { position: 'ceo', model }));

    expect(unpriced(ceo('big'))).toEqual([]);
    expect(unpriced(ceo('new'))).toEqual(['new (cloud)']);
    expect(unpriced(ceo('mine/new'))).toEqual([]);

    // The model for summaries is used too
    write('config/config.yaml', {
      default_backend: 'mine',
      context: { summary_backend: 'cloud', summary_model: 'short' },
    });
    expect(unpriced(readOwnOffice(home))).toEqual(['short (cloud)']);
  });

  it.each([
    ['http://localhost:1234/v1', true],
    ['http://192.168.178.175:1234/v1', true],
    ['http://[::1]:1234/v1', true],
    ['http://gpu.local:1234/v1', true],
    ['http://gpu:1234/v1', true],
    ['https://api.venice.ai/api/v1', false],
    ['http://8.8.8.8/v1', false],
  ])('tells a server of your own from a provider: %s', (url, local) => {
    const type = 'openai-compatible';
    expect(isLocalServer({ type, url })).toBe(local);
    // Never its address
    expect(serverName('my-secret-name', { type, url })).toBe(
      local ? 'OpenAI-compatible server' : 'OpenAI-compatible provider'
    );
  });

  it('says what else of a position is your own', () => {
    const coder = () => setupsOf(['coder'], home)[0]!;
    const shipped = coder();
    expect(shipped).toMatchObject({ template: 'shipped' });
    expect(shipped).not.toHaveProperty('changes');

    write('playbooks/lessons.md', '## tester\n\n- Test first.');
    expect(coder()).toEqual(shipped);

    write('playbooks/lessons.md', '## coder\n\n- Test first.');
    write('playbooks/write-tests.md', 'My way');
    const changed = coder();
    expect(changed).toMatchObject({
      template: 'shipped',
      changes: ['playbooks', 'lessons'],
    });
    expect(changed.hash).not.toBe(shipped.hash);

    write('playbooks/lessons.md', '## coder\n\n- Test last.');
    expect(coder().hash).not.toBe(changed.hash);
  });
});
