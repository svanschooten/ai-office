/** The commands about the CLI's own setup, positions and models. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { EXIT } from '../src/errors';
import { officeHeaders } from '../../../tests/helpers/auth';
import { stubEmbedder } from '../../../tests/helpers/office';
import { FakeBackend, fakeBackend } from '../../../tests/helpers/fake-backend';
import { CliRun, runCli } from '../../../tests/helpers/cli';
import { officeFrom08 } from '../../../tests/helpers/office-08';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-cli-config-'));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

const cli = (args: string[], env: NodeJS.ProcessEnv = {}): Promise<CliRun> =>
  runCli(args, { home, env });

const json = async (...args: string[]) => {
  const run = await cli([...args, '--json']);
  expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: '' });
  return JSON.parse(run.out);
};

describe('context', () => {
  it('adds, lists, uses and removes daemons, never showing a token', async () => {
    const added = await json(
      'context',
      'add',
      'lab',
      '--url',
      'https://lab.example:5300',
      '--token',
      'secret-token',
      '--fingerprint',
      'ab'.repeat(32)
    );
    // The first context added is the one in use
    expect(added).toMatchObject({ name: 'lab', current: true, warnings: [] });

    await json('context', 'use', 'local');
    expect((await json('context', 'list'))[0]).toEqual({
      name: 'local',
      current: true,
    });
    await json('context', 'use', 'lab');
    const listed = await cli(['context', 'list', '--json']);
    expect(listed.out).not.toContain('secret-token');
    expect(JSON.parse(listed.out)).toEqual([
      { name: 'local', current: false },
      {
        name: 'lab',
        url: 'https://lab.example:5300',
        pinned: true,
        current: true,
      },
    ]);

    await json('context', 'remove', 'lab');
    expect(await json('context', 'list')).toEqual([
      { name: 'local', current: true },
    ]);
  });

  it('warns of plain HTTP to another machine, and of no token', async () => {
    const added = await json(
      'context',
      'add',
      'far',
      '--url',
      'http://far.example:5300',
      '--use'
    );
    expect(added.current).toBe(true);
    expect(added.warnings).toEqual([
      'Warning: plain HTTP sends your token unencrypted. Use https.',
      'No token: the daemon will refuse most commands.',
    ]);
    // This machine over HTTP is fine
    expect(
      (await json('context', 'add', 'here', '--url', 'http://127.0.0.1:5300'))
        .warnings
    ).toEqual(['No token: the daemon will refuse most commands.']);
  });

  it('takes the token from AI_OFFICE_TOKEN, and only one way to give it', async () => {
    const run = await cli(
      ['context', 'add', 'lab', '--url', 'https://lab.example', '--json'],
      { AI_OFFICE_TOKEN: 'from-env' }
    );
    expect(run.code).toBe(EXIT.ok);
    expect(JSON.parse(run.out).warnings).toEqual([]);

    const both = await cli([
      'context',
      'add',
      'lab',
      '--url',
      'https://lab.example',
      '--token',
      'a',
      '--token-env',
      'B',
    ]);
    expect(both.code).toBe(EXIT.usage);
    expect(both.err).toContain(
      'Give one of --token, --token-env and --token-file'
    );
  });

  it('says when there is no certificate to pin', async () => {
    const run = await cli(['tls', 'fingerprint']);
    expect(run.code).toBe(EXIT.usage);
    expect(run.err).toContain('No certificate in use');
  });
});

describe('position validate, on local files', () => {
  const valid = `id: coder
name: Coder
system_prompt: You write code, test it and hand it in when it works well.
tools:
  allowed: [read_file, write_file]
`;

  it('checks the files in a folder and reports each', async () => {
    const folder = path.join(home, 'positions');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'coder.yaml'), valid);
    fs.writeFileSync(path.join(folder, 'bad.yml'), 'id: Not An Id\n');
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'ignored');

    const run = await cli(['position', 'validate', 'positions']);
    expect(run.code).toBe(EXIT.usage);
    expect(run.out).toContain('OK   ' + path.join(folder, 'coder.yaml'));
    expect(run.out).toContain('FAIL ' + path.join(folder, 'bad.yml'));
    expect(run.out).toContain('1 of 2 templates are invalid.');
    expect(run.out).not.toContain('notes.txt');
  });

  it('passes valid files, and says when a folder holds none', async () => {
    fs.writeFileSync(path.join(home, 'coder.yaml'), valid);
    const run = await cli(['position', 'validate', 'coder.yaml']);
    expect(run.code).toBe(EXIT.ok);
    expect(run.out).toContain('All 1 templates are valid.');

    fs.mkdirSync(path.join(home, 'empty'));
    const none = await cli(['position', 'validate', 'empty']);
    expect(none.code).toBe(EXIT.usage);
    expect(none.err).toContain('No position templates found.');
  });
});

const playbook = (id: string) =>
  `---\nid: ${id}\ntitle: Release notes\nwhen: Before a release\n---\n\nList what changed.\n`;

describe('playbook validate, on local files', () => {
  it('checks the files in a folder and reports each', async () => {
    const folder = path.join(home, 'shelf');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'notes.md'), playbook('notes'));
    fs.writeFileSync(path.join(folder, 'bad.md'), 'Just text');
    fs.writeFileSync(path.join(folder, 'coder.yaml'), 'ignored');

    const run = await cli(['playbook', 'validate', 'shelf']);
    expect(run.code).toBe(EXIT.usage);
    expect(run.out).toContain('OK   ' + path.join(folder, 'notes.md'));
    expect(run.out).toContain('FAIL ' + path.join(folder, 'bad.md'));
    expect(run.out).toContain('starts with frontmatter');
    expect(run.out).toContain('1 of 2 files are invalid.');
    expect(run.out).not.toContain('coder.yaml');

    const one = await cli(['playbook', 'validate', 'shelf/notes.md']);
    expect(one.code).toBe(EXIT.ok);
    const gone = await cli(['playbook', 'validate', 'shelf/gone.md']);
    expect(gone.code).toBe(EXIT.usage);
    expect(gone.out).toContain('ENOENT');
  });

  it('says when a folder holds none', async () => {
    fs.mkdirSync(path.join(home, 'empty'));
    const none = await cli(['playbook', 'validate', 'empty']);
    expect(none.code).toBe(EXIT.usage);
    expect(none.err).toContain('No playbooks found.');
  });
});

describe('the search service', () => {
  let app: OfficeApp;
  /** The keys Tavily was asked with; only `good-key` is right. */
  let keys: string[];

  beforeEach(async () => {
    vi.stubEnv('TAVILY_API_KEY', '');
    vi.stubEnv('BRAVE_API_KEY', '');
    keys = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url) !== 'https://api.tavily.com/search') {
        return real(url, init);
      }
      const key = new Headers(init?.headers).get('authorization') ?? '';
      keys.push(key.replace('Bearer ', ''));
      return key === 'Bearer good-key'
        ? Response.json({ results: [{ url: 'https://a.example/' }] })
        : Response.json({}, { status: 401 });
    });
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    app = createOffice(config, {
      database: new OfficeDatabase(path.join(home, 'office.db')),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
    });
    await app.start();
  });

  afterEach(async () => {
    await app.stop();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const file = (name: string) =>
    fs.readFileSync(path.join(home, 'config', name), 'utf8');
  const notices = async () =>
    (await json('inbox', 'list')) as { subject: string }[];

  it('is chosen, tested, shown and turned off', async () => {
    const none = await cli(['web-search', 'show']);
    expect(none.out).toContain('not set up');
    expect(none.out).toContain('https://app.tavily.com');

    const keyless = await cli(['web-search', 'connect', 'tavily']);
    expect(keyless.code).not.toBe(EXIT.ok);
    expect(keyless.err).toContain('TAVILY_API_KEY');
    expect((await json('web-search', 'show')).service).toBeNull();

    const wrong = await cli([
      'web-search',
      'connect',
      'tavily',
      '--api-key',
      'bad-key',
    ]);
    expect(wrong.code).not.toBe(EXIT.ok);
    expect(wrong.err).toContain('refuses its API key');
    await vi.waitFor(async () =>
      expect(JSON.stringify(await notices())).toContain(
        'Web search does not work'
      )
    );
    // What the web UI offers a button for
    expect(await notices()).toContainEqual(
      expect.objectContaining({ action: 'connect_search' })
    );

    const right = await cli([
      'web-search',
      'connect',
      'tavily',
      '--api-key',
      'good-key',
    ]);
    expect(right.code).toBe(EXIT.ok);
    expect(right.out).toContain('A test search gave 1 results.');
    expect(keys).toEqual(['bad-key', 'good-key']);
    // The notice is done, the key is in secrets.yaml alone and never shown
    await vi.waitFor(async () =>
      expect(JSON.stringify(await notices())).not.toContain(
        'Web search does not work'
      )
    );
    expect(file('secrets.yaml')).toContain('good-key');
    expect(file('config.yaml')).toMatch(/service: tavily/);
    expect(file('config.yaml')).not.toContain('good-key');
    const shown = await cli(['web-search', 'show', '--json']);
    expect(shown.out).not.toContain('good-key');
    expect(JSON.parse(shown.out)).toMatchObject({
      service: 'tavily',
      key_source: 'secret',
    });

    expect((await cli(['web-search', 'disconnect'])).code).toBe(EXIT.ok);
    expect((await json('web-search', 'show')).service).toBeNull();
    expect(file('secrets.yaml')).not.toContain('good-key');
  });

  it('takes its key from a variable, and never the key of the other', async () => {
    vi.stubEnv('MY_SEARCH_KEY', 'good-key');
    fs.writeFileSync(
      path.join(home, 'config', 'api-key-variables.txt'),
      'MY_SEARCH_KEY\nNOT_SET\n'
    );
    const connected = await json(
      'web-search',
      'connect',
      'tavily',
      '--api-key-env',
      'MY_SEARCH_KEY'
    );
    expect(connected.web_search).toMatchObject({
      key_source: 'env',
      key_env: 'MY_SEARCH_KEY',
    });
    const other = await cli(['web-search', 'connect', 'brave']);
    expect(other.err).toContain('BRAVE_API_KEY');
    const unset = await cli([
      'web-search',
      'connect',
      'tavily',
      '--api-key-env',
      'NOT_SET',
    ]);
    expect(unset.err).toContain('NOT_SET is not set');
    expect((await json('web-search', 'show')).key_env).toBe('MY_SEARCH_KEY');
    const unknown = await cli(['web-search', 'connect', 'altavista']);
    expect(unknown.err).toContain('tavily or brave');
  });
});

describe('positions, playbooks and models, from the daemon', () => {
  let backend: FakeBackend;
  let app: OfficeApp;
  let config: ReturnType<typeof loadOfficeConfig>;

  beforeEach(async () => {
    officeFrom08(home);
    config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    backend = await fakeBackend();
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.start();
  });

  afterEach(async () => {
    await app.stop();
    await backend.close();
  });

  it('lists, shows, copies and validates templates', async () => {
    const { positions, invalid } = await json('position', 'list');
    expect(invalid).toEqual([]);
    expect(positions.map((p: { id: string }) => p.id)).toContain('coder');

    const coder = await json('position', 'show', 'coder');
    expect(coder.yaml).toContain('id: coder');

    const created = await cli([
      'position',
      'new',
      'tester',
      '--from',
      'coder',
      '--name',
      'Tester',
    ]);
    expect(created.code).toBe(EXIT.ok);
    expect(created.out).toContain('Created');
    const tester = await json('position', 'show', 'tester');
    expect(tester.yaml).toMatch(/^id: tester$/m);
    expect(tester.yaml).toMatch(/^name: "Tester"$/m);

    const validated = await cli(['position', 'validate']);
    expect(validated.code).toBe(EXIT.ok);
    expect(validated.out).toMatch(/All \d+ templates are valid\./);
  });

  it('lists, shows and validates playbooks', async () => {
    const { playbooks, invalid, missing } = await json('playbook', 'list');
    expect({ invalid, missing }).toEqual({ invalid: [], missing: [] });
    expect(playbooks.map((p: { id: string }) => p.id)).toEqual([
      'cite-sources',
      'small-commits',
      'write-tests',
    ]);
    const listed = await cli(['playbook', 'list']);
    expect(listed.out).toContain(playbooks[0].when);

    const shown = await cli(['playbook', 'show', 'write-tests']);
    expect(shown.code).toBe(EXIT.ok);
    expect(shown.out).toContain(config.playbooks.get('write-tests')!.body);
    const unknown = await cli(['playbook', 'show', 'nope']);
    expect(unknown.code).not.toBe(EXIT.ok);
    expect(unknown.err).toContain('nope');

    const validated = await cli(['playbook', 'validate']);
    expect(validated.code).toBe(EXIT.ok);
    expect(validated.out).toContain('All 3 files are valid.');
  });

  /**
   * Saved in config.yaml: a limit set in memory alone is gone when the
   * office reads the file again, which it does soon after it was made.
   */
  const limitLessons = async (max: number) => {
    const res = await fetch(`${readEndpoint(home)!.url}/api/v1/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...officeHeaders(home) },
      body: JSON.stringify({ lessons: { max_per_position: max } }),
    });
    expect(res.status).toBe(200);
  };

  it('adds, lists, edits, merges and removes lessons', async () => {
    expect((await cli(['lesson', 'list'])).out).toContain('No lessons.');
    const one = await json('lesson', 'add', 'coder', 'Sort a copy.');
    const two = await json('lesson', 'add', 'coder', 'Return a new object.');
    await json('lesson', 'add', 'writer', 'Ask.');

    await limitLessons(2);
    const full = await cli(['lesson', 'add', 'coder', 'Quote commas.']);
    expect(full.code).not.toBe(EXIT.ok);
    expect(full.err).toContain('Replace, merge or remove one first');
    await json('lesson', 'add', 'coder', 'Quote commas.', '--replace', two.id);

    const edited = await cli(['lesson', 'edit', one.id, 'Work on a copy.']);
    expect(edited.out).toContain('Work on a copy.');
    await limitLessons(1);
    const listed = await cli(['lesson', 'list', '--position', 'coder']);
    expect(listed.out).toContain('coder  1 of at most 1');
    expect(listed.out).toMatch(/Work on a copy\..*not used: past the limit/);
    expect(listed.out).not.toContain('Ask.');

    const { lessons } = await json('lesson', 'list', '--position', 'coder');
    const ids = lessons.map((l: { id: string }) => l.id);
    const text = ['--text', 'Copy and quote.'];
    const single = await cli(['lesson', 'merge', ids[0], ids[0], ...text]);
    expect(single.code).toBe(EXIT.usage);
    const gone = await cli(['lesson', 'merge', 'nope', ids[0], ...text]);
    expect(gone.err).toContain('There is no lesson nope');
    const merged = await cli(['lesson', 'merge', ...ids, ...text]);
    expect(merged.out).toContain('Merged 2 into:');

    const left = await json('lesson', 'list', '--position', 'coder');
    expect(left.lessons).toHaveLength(1);
    const removed = await cli(['lesson', 'remove', left.lessons[0].id]);
    expect(removed.out).toContain('Copy and quote.');
    expect((await json('lesson', 'list')).lessons).toMatchObject([
      { position: 'writer', text: 'Ask.' },
    ]);
  });

  it('lists the lessons drafted from reviews', async () => {
    expect((await cli(['lesson', 'proposals'])).out).toContain(
      'No lessons were drafted.'
    );
    const database = app.office.getDatabase();
    const now = new Date().toISOString();
    await app.office.addProject({
      id: 'p1',
      description: 'A shop',
      rootDirectory: home,
      status: 'completed',
      createdAt: now,
      updatedAt: now,
    });
    const lesson = { id: 'aaaa', text: 'Sort a copy.' };
    await database.lessonProposals.save('p1', 0, [
      {
        projectId: 'p1',
        position: 'coder',
        text: 'Work on a copy.',
        taskId: 'T1',
        review: 'It changes the\nlist.',
        replaces: lesson,
        similar: lesson,
      },
    ]);
    const { out } = await cli(['lesson', 'proposals']);
    expect(out).toContain('coder  Work on a copy.');
    expect(out).toContain('from T1 of project p1: It changes the list.');
    expect(out).toContain('changes: Sort a copy.');

    const [{ id }] = await json('lesson', 'proposals');
    // The lesson it changes was never written here
    const refused = await cli(['lesson', 'approve', id]);
    expect(refused.code).not.toBe(EXIT.ok);
    const both = ['--add', '--replace', 'aaaa'];
    expect((await cli(['lesson', 'approve', id, ...both])).code).toBe(
      EXIT.usage
    );
    const approved = await cli(['lesson', 'approve', id, '--add']);
    expect(approved.out).toContain('Work on a copy.');
    expect(approved.out).toContain('(project, ');
    const save = (text: string) =>
      database.lessonProposals.save('p1', 0, [
        { projectId: 'p1', position: 'coder', text, taskId: 'T1', review: '' },
      ]);
    const [all] = await save('For all.');
    const everywhere = ['--every-project'];
    expect(
      (await cli(['lesson', 'approve', all!.id, ...everywhere])).out
    ).toContain('(office, ');
    const [no] = await database.lessonProposals.save('p1', 0, [
      {
        projectId: 'p1',
        position: 'coder',
        text: 'Not this.',
        taskId: 'T1',
        review: 'No.',
      },
    ]);
    const rejected = await cli(['lesson', 'reject', no!.id]);
    expect(rejected.out).toContain('Not this.');

    for (const [choice, kept] of [
      ['on', true],
      ['off', false],
      ['default', undefined],
    ] as const) {
      await cli(['project', 'lessons', choice, 'p1']);
      expect((await database.projects.get('p1'))?.draftLessons).toBe(kept);
    }
    expect((await cli(['project', 'lessons', 'maybe', 'p1'])).code).toBe(
      EXIT.usage
    );
  });

  it('reports invalid playbooks, and positions that name a missing one', async () => {
    fs.mkdirSync(config.paths.playbooksDir, { recursive: true });
    const bad = path.join(config.paths.playbooksDir, 'bad.md');
    fs.writeFileSync(bad, 'Just text');
    config.playbooks.refresh();
    const reviewer = config.positions.save(`id: reviewer
name: Reviewer
system_prompt: You review what others wrote and say what is wrong with it.
playbooks: [write-tests, release-notes]
tools:
  allowed: [read_file]
`);

    const run = await cli(['playbook', 'validate']);
    expect(run.code).toBe(EXIT.usage);
    expect(run.out).toContain(`FAIL ${bad}`);
    expect(run.out).toContain(`FAIL ${reviewer.file}`);
    expect(run.out).toContain(
      "position reviewer names playbooks the office doesn't have: release-notes"
    );
    expect(run.out).toContain('2 of 5 files are invalid.');

    const listed = await cli(['playbook', 'list']);
    expect(listed.out).toContain(`invalid: ${bad}`);
    expect(listed.out).toContain('missing: position reviewer');

    config.playbooks.save(playbook('release-notes'));
    fs.rmSync(bad);
    config.playbooks.refresh();
    expect((await cli(['playbook', 'validate'])).code).toBe(EXIT.ok);
  });

  it('warns of a playbook another of the same folder overrides, and passes', async () => {
    fs.mkdirSync(config.paths.playbooksDir, { recursive: true });
    const unused = path.join(config.paths.playbooksDir, 'a.md');
    fs.writeFileSync(unused, playbook('write-tests'));
    fs.writeFileSync(
      path.join(config.paths.playbooksDir, 'write-tests.md'),
      playbook('write-tests')
    );
    config.playbooks.refresh();

    const run = await cli(['playbook', 'validate']);
    expect(run.code).toBe(EXIT.ok);
    expect(run.out).toContain(`OK   ${unused}`);
    expect(run.out).toContain('Not used:');
    expect((await cli(['playbook', 'list'])).out).toContain(
      `not used: ${unused}`
    );
  });

  it("reports a backend it can't list models of, and fails when it was named", async () => {
    const all = await cli(['model', 'list', '--json']);
    expect(all.code).toBe(EXIT.usage);
    const found = JSON.parse(all.out) as { backend: string; error?: string }[];
    expect(found.length).toBeGreaterThan(0);
    expect(found.every(b => b.error !== undefined)).toBe(true);

    const named = await cli(['model', 'list', '--backend', found[0]!.backend]);
    expect(named.code).not.toBe(EXIT.ok);
    // The backend's failure, not a usage error of the command
    expect(named.err).not.toBe('');
  });
});
