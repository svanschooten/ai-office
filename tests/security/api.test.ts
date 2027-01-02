/**
 * Sweeps over every route of a running office, so that a new route can't
 * skip a check (tickets 014, 015, 050–053). Authentication and scopes have
 * their own sweeps in `tests/api`.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import { allRoutes } from '@svanschooten/ai-office-daemon/api/openapi';
import { pathParams, Route } from '@svanschooten/ai-office-daemon/api/route';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import {
  getBenchmarksDir,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { readCredentials } from '@svanschooten/ai-office-core/credentials';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { notesPath } from '@svanschooten/ai-office-daemon/runtime/worker-notes';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { notifyUser } from '@svanschooten/ai-office-daemon/runtime/user-notices';
import { bearer } from '../helpers/auth';
import { stubEmbedder } from '../helpers/office';
import { eventually } from '../helpers/eventually';

const LITERAL_KEY = 'sk-canary-literal-0123456789';
const ENV_KEY = 'sk-canary-env-9876543210';

let home: string;
let app: OfficeApp;
let port: number;
let admin: string;
/** A value for each `:name` in a route's path. */
let ids: Record<string, string>;

const resourceOf: Record<string, string> = {
  projects: 'project',
  workers: 'worker',
  benchmarks: 'benchmark',
  tokens: 'token',
  backends: 'backend',
  inbox: 'inbox',
  messages: 'message',
  positions: 'position',
  playbooks: 'playbook',
  'message-templates': 'messageTemplate',
  'staff-requests': 'staff',
  routines: 'routine',
  connections: 'connection',
  memory: 'fact',
};

/** A route's path with real ids in it, where the office has them. */
function concrete(route: Route): string {
  const resource = resourceOf[route.path.split('/')[1]!] ?? '';
  return pathParams(route.path).reduce(
    (p, name) =>
      p.replace(`:${name}`, ids[name === 'id' ? resource : name] ?? 'x'),
    route.path
  );
}

interface Answer {
  status: number;
  text: string;
}

/** A request with any headers, `Host` included. */
function send(
  method: string,
  target: string,
  headers: Record<string, string>,
  body?: string
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: target, headers },
      res => {
        let text = '';
        res.on('data', chunk => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode!, text }));
        // An event stream never ends: take what it replays
        if (res.headers['content-type']?.startsWith('text/event-stream')) {
          setTimeout(() => {
            resolve({ status: res.statusCode!, text });
            req.destroy();
          }, 500);
        }
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}

function call(
  method: string,
  route: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<Answer> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return send(
    method.toUpperCase(),
    `/api/v1${route}`,
    {
      ...bearer(admin),
      ...(payload === undefined
        ? {}
        : {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(payload)),
          }),
      ...headers,
    },
    payload
  );
}

const json = async (method: string, route: string, body?: unknown) => {
  const answer = await call(method, route, body);
  expect(answer.status, `${method} ${route}: ${answer.text}`).toBeLessThan(300);
  return JSON.parse(answer.text);
};

beforeAll(async () => {
  vi.stubEnv('AI_OFFICE_CANARY_KEY', ENV_KEY);
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-security-'));
  const work = path.join(home, '..', `${path.basename(home)}-work`);
  fs.mkdirSync(work);
  const paths = loadOfficeConfig({ home, env: {} }).paths;
  fs.writeFileSync(
    paths.backendsFile,
    yaml.stringify({
      backends: {
        lmstudio: {
          type: 'fake',
          script: path.resolve('tests/e2e/scenarios/happy.yaml'),
        },
        literal: {
          type: 'openai-compatible',
          url: 'http://127.0.0.1:9/v1',
          api_key: LITERAL_KEY,
          timeout: 500,
        },
        env: { type: 'openai', api_key_env: 'AI_OFFICE_CANARY_KEY' },
      },
    })
  );
  fs.writeFileSync(
    paths.configFile,
    yaml.stringify({
      default_backend: 'lmstudio',
      workspace_roots: [work],
      logging: { level: 'debug', format: 'json' },
      // Nothing here asks the website
      benchmarks: { shared: false },
    })
  );
  const [published] = readBenchmarks(PUBLISHED_BENCHMARKS_DIR).results;
  fs.mkdirSync(getBenchmarksDir(home));
  fs.writeFileSync(
    path.join(getBenchmarksDir(home), 'mine.json'),
    JSON.stringify({ ...published, id: 'mine' })
  );
  const config = loadOfficeConfig({ home, env: {} });
  config.server.port = 0;
  app = createOffice(config, {
    embeddings: stubEmbedder(),
    execution: new ExecutionService({ runner: 'disabled' } as never),
  });
  await app.start();
  port = Number(new URL(readEndpoint(home)!.url).port);
  admin = readCredentials(path.join(home, 'credentials'))!;

  // Something of every kind to ask about
  const root = path.join(work, 'blog');
  fs.mkdirSync(root);
  const { projectId } = await json('post', '/projects', {
    description: 'A blog',
    rootDirectory: root,
  });
  await eventually(async () =>
    expect((await json('get', `/projects/${projectId}`)).status).toBe(
      'proposed'
    )
  );
  await json('post', `/projects/${projectId}/team-proposal/approve`);
  const first = async (route: string) =>
    (await json('get', route)).items[0]?.id as string;
  await eventually(async () => expect(await first('/messages')).toBeDefined());
  await notifyUser(app.office.getDatabase().messages, {
    subject: 'A notice',
    markdown: 'For the inbox',
    projectId,
  });
  fs.writeFileSync(path.join(root, 'read-me.txt'), 'Hello');
  // Never listed with what is in it, and never given
  fs.writeFileSync(path.join(root, '.env'), `KEY=${LITERAL_KEY}`);
  const made = await json('post', '/tokens', {
    name: 'other',
    scopes: ['read'],
  });
  const notes = path.join(root, notesPath('writer-1'));
  fs.mkdirSync(path.dirname(notes), { recursive: true });
  fs.writeFileSync(notes, 'The port is 8080.');
  const routine = await json('post', '/routines', {
    name: 'Weekly',
    description: 'Sum it up',
    rootDirectory: root,
    schedule: { at: ['08:00'] },
  });
  const at = new Date().toISOString();
  await app.office.getDatabase().connections.add({
    id: 'notes',
    // Nobody listens there
    url: 'http://127.0.0.1:9/mcp',
    local: true,
    checkedAt: at,
    createdAt: at,
  });
  const fact = await json('post', '/memory', { text: 'I like tests' });
  const attachments = app.ceo.attachments!;
  const sent = await attachments.upload('a.txt', Buffer.from('Hi'), 'me');
  await attachments.send([sent.id], 'me', attach => attach!(projectId, root));
  ids = {
    fileId: sent.id,
    fact: fact.id,
    routine: routine.id,
    connection: 'notes',
    project: projectId,
    notes: path.basename(notes, '.md'),
    worker: await first('/workers'),
    benchmark: 'mine',
    token: made.id,
    backend: 'literal',
    message: await first('/messages'),
    inbox: await first('/inbox'),
    position: 'writer',
    playbook: 'write-tests',
    messageTemplate: 'status_report',
    taskId: 'T1',
    savePoint: 'S1',
    commit: 'C1',
    checkpoint: 'C1',
  };
  await app.ceo.savePoints!.save(projectId, { reason: 'start' });
}, 30_000);

afterAll(async () => {
  await app?.stop();
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(`${home}-work`, { recursive: true, force: true });
});

describe('the Host header', () => {
  // What a page that rebinds its own name to 127.0.0.1 would send
  it.each([
    'evil.example',
    'localhost.evil.example',
    '127.0.0.1.nip.io',
    'localhost:1',
  ])('is checked on every route: %s', async host => {
    for (const route of allRoutes()) {
      const answer = await call(route.method, concrete(route), undefined, {
        host: host.includes(':') ? host : `${host}:${port}`,
      });
      expect(answer.status, `${route.method} ${route.path}`).toBe(421);
    }
    expect((await send('GET', '/health', { host })).status).toBe(421);
  });
});

describe('secrets', () => {
  const canaries = () => {
    const hash = createHash('sha256').update(admin);
    return [LITERAL_KEY, ENV_KEY, admin, hash.digest('hex')];
  };
  const expectClean = (what: string, { text }: Answer) => {
    for (const secret of canaries()) expect(text, what).not.toContain(secret);
  };

  it('are in no answer to any read', async () => {
    const unanswered: string[] = [];
    for (const route of allRoutes().filter(r => r.method === 'get')) {
      const target =
        route.path === '/messages/board'
          ? `${route.path}?project=${ids['project']}`
          : /\/files\/(text|download)$/.test(route.path)
            ? `${concrete(route)}?path=read-me.txt`
            : route.path === '/uploads/models'
              ? `${route.path}?for=project`
              : concrete(route);
      const answer = await call('get', target);
      if (answer.status !== 200) unanswered.push(route.path);
      expectClean(target, answer);
    }
    // The sweep means little unless the routes find what is asked for: these
    // need an upgrade, a staff request, a waiting call, a backend that answers,
    // a commit, or two results of a benchmark
    expect(unanswered.sort()).toEqual([
      '/backends/:id/models',
      '/benchmark-comparisons/:id/file',
      '/connection-calls/:id',
      // Only while someone signs in
      '/connections/sign-in/:id',
      // Only for a browser's session: `runtime/push/phones.test.ts` reads it
      '/notifications/phone',
      '/projects/:id/commits/push',
      '/staff-requests/:id',
      '/ws',
    ]);
    for (const backend of ['literal', 'env']) {
      expectClean(backend, await call('get', `/backends/${backend}`));
      expectClean(backend, await call('get', `/backends/${backend}/models`));
    }
    expectClean(
      'the event stream',
      await call('get', '/events', undefined, {
        accept: 'text/event-stream',
        'last-event-id': '0',
      })
    );
  }, 30_000);

  it('are in no answer about a backend that is changed', async () => {
    for (const [method, route, body] of [
      ['post', '/backends/literal/test'],
      ['post', '/backends/literal/resume'],
      ['patch', '/backends/literal', { priority: 2 }],
      ['patch', '/backends/literal', { api_key: LITERAL_KEY }],
      [
        'post',
        '/backends',
        { id: 'new', type: 'openai', api_key: LITERAL_KEY },
      ],
      // Refused: the refusal must not repeat what was sent
      ['post', '/backends', { id: 'bad', type: 'nope', api_key: LITERAL_KEY }],
      ['patch', '/backends/literal', { api_key: LITERAL_KEY, extra: 1 }],
      ['patch', '/backends/literal', { url: 'https://elsewhere.example/v1' }],
    ] as const) {
      expectClean(`${method} ${route}`, await call(method, route, body));
    }
    expectClean('the audit log', await call('get', '/events/log?limit=200'));
    expectClean('the log', await call('get', '/office/logs'));
  });
});

describe('the files of a project', () => {
  it('are only those that may be seen', async () => {
    const root = path.join(`${home}-work`, 'blog');
    fs.writeFileSync(path.join(`${home}-work`, 'outside.txt'), 'outside');
    fs.symlinkSync(`${home}-work`, path.join(root, 'up'));
    fs.symlinkSync('../outside.txt', path.join(root, 'out.txt'));
    const ask = (way: string, file: string) =>
      call(
        'get',
        `/projects/${ids['project']}/files/${way}?path=${encodeURIComponent(file)}`
      );
    for (const way of ['text', 'download']) {
      for (const file of [
        '../outside.txt',
        '/etc/hostname',
        'src/../../outside.txt',
        'a\0b',
        'a//b',
      ]) {
        expect((await ask(way, file)).status, file).toBe(400);
      }
      for (const file of ['.env', 'up/outside.txt', ':/read-me.txt', '*']) {
        expect((await ask(way, file)).status, file).toBe(404);
      }
    }
    expect((await ask('download', 'out.txt')).status).toBe(409);
    expect(JSON.parse((await ask('text', 'out.txt')).text)).toMatchObject({
      why: 'link',
    });
  });
});

describe('variables of the daemon', () => {
  it('can not be named by a client unless listed', async () => {
    const elsewhere = 'https://elsewhere.example/v1';
    const name = 'AI_OFFICE_CANARY_KEY';
    for (const [method, route, body] of [
      [
        'post',
        '/backends',
        { id: 'leak', type: 'openai', url: elsewhere, api_key_env: name },
      ],
      ['patch', '/backends/env', { url: elsewhere }],
      ['patch', '/backends/literal', { api_key_env: name }],
      [
        'post',
        '/providers/openai-compatible/connect',
        { url: elsewhere, api_key_env: name },
      ],
      ['post', '/web-search/connect', { service: 'tavily', api_key_env: name }],
      [
        'patch',
        '/settings',
        { web: { search: { service: 'tavily', api_key_env: name } } },
      ],
    ] as const) {
      const answer = await call(method, route, body);
      expect(answer.status, `${method} ${route}`).toBe(400);
      expect(answer.text).toContain('api-key-variables.txt');
      expect(answer.text).not.toContain(ENV_KEY);
    }
  });
});

/** A body each route accepts, to which a field it doesn't name is added. */
const BODIES: Record<string, Record<string, unknown>> = {
  'post /lessons': { position: 'writer', text: 'Name your sources' },
  'post /lessons/proposals/:id/approve': {},
  'patch /lessons/:id': { text: 'Name your sources' },
  'post /auth/session': { token: 'x' },
  'patch /auth/session': { onComputer: true },
  'post /auth/sign-in-link': { remember: true },
  'post /tokens': { name: 'x', scopes: ['read'] },
  'post /jobs': { description: 'x', rootDirectory: '/tmp/x' },
  'post /jobs/:id/continue': { note: 'x' },
  'post /routines': {
    name: 'x',
    description: 'x',
    rootDirectory: '/tmp/x',
    schedule: { at: ['08:00'] },
  },
  'patch /routines/:id': { name: 'x' },
  'post /backups/check': { name: 'x' },
  'post /memory': { text: 'I like short tests' },
  'patch /memory/:id': { text: 'x' },
  'post /memory/proposals/:id/approve': {},
  'post /routines/:id/resume': {},
  'post /connections': { id: 'x', url: 'https://example.com/mcp' },
  'post /connections/sign-in': { id: 'x', service: 'gmail' },
  'post /connections/sign-in/:id/finish': { address: 'x' },
  'patch /connections/:id': { api_key: 'x' },
  'put /connections/:id/tools': { tools: [{ name: 'x', on: false }] },
  'post /connection-calls/:id/allow': {},
  'post /connection-calls/:id/refuse': {},
  'post /connection-calls/:id/answer': { question: 'q1', yes: true },
  'put /projects/:id/connections': { connections: [], web: true },
  'post /routines/:id/run': {},
  'post /projects': { description: 'x', rootDirectory: '/tmp/x' },
  'post /folders': { path: '/tmp/x' },
  'patch /projects/:id': { name: 'x' },
  'put /notifications/phone': {
    endpoint: 'https://fcm.googleapis.com/x',
    keys: { p256dh: 'x', auth: 'x' },
  },
  'put /projects/:id/budget': { tokens: 1 },
  'post /projects/:id/approve-plan': {},
  'post /projects/:id/change': { change: 'x' },
  'post /projects/:id/answers': { question: 'Why?', answer: 'So' },
  'post /projects/:id/dismiss-ambiguity': { ambiguity: 'Unclear' },
  'post /projects/:id/reject-plan': { reason: 'x' },
  'post /projects/:id/save-points/:savePoint/restore': { version: 'x' },
  'post /projects/:id/commits/preview': {},
  'post /projects/:id/commits': { message: 'x', version: 'x' },
  'post /projects/:id/commits/:commit/push': { remote: 'origin', url: 'x' },
  'post /projects/:id/checkpoints': { kind: 'design' },
  'patch /projects/:id/checkpoints/:checkpoint': { approval: false },
  'post /projects/:id/checkpoints/:checkpoint/approve': { reachedAt: 'x' },
  'post /projects/:id/checkpoints/:checkpoint/change': { change: 'x' },
  'post /projects/:id/checkpoints/:checkpoint/stop': { reachedAt: 'x' },
  'post /projects/:id/files/show': {},
  'post /projects/:id/files/edit': { path: 'x' },
  'post /projects/:id/changes/edit': {},
  'patch /projects/:id/team': { status: 'approved' },
  'patch /projects/:id/team-proposal': {
    operations: [{ op: 'set_pm_count', count: 1 }],
  },
  'post /projects/:id/team-proposal/approve': {},
  'post /projects/:id/team-proposal/reject': {},
  'post /messages': { to: 'ceo', markdown: 'x' },
  'post /inbox/:id/respond': { response: 'x' },
  'post /positions': { yaml: 'x' },
  'post /positions/:id/own-network': { version: 'x' },
  'put /positions/:id': { yaml: 'x' },
  'post /backends': { id: 'y', type: 'ollama' },
  'patch /backends/:id': { priority: 1 },
  'post /providers/:id/connect': { api_key_env: 'X' },
  'patch /ceo': { model: 'm' },
  'put /message-templates/:id': { source: 'x' },
  'post /office/restart': { when: 'quiet' },
  'post /benchmark-runs': { rounds: 1 },
  'post /benchmark-runs/preview': { rounds: 1 },
  'post /benchmark-runs/stop': {},
  'post /benchmark-comparisons': {},
  'post /benchmark-comparisons/:id/verdict': { verdict: 'a' },
  'patch /workers/:id': { model: 'm' },
  'patch /settings': { max_total_workers: 3 },
  'put /settings/names': { names: ['Ann'] },
  'post /web-search/connect': { service: 'tavily', api_key_env: 'X' },
};

describe('mass assignment', () => {
  const withBody = () => allRoutes().filter(r => r.body !== undefined);
  const key = (route: Route) => `${route.method} ${route.path}`;

  it('is tried on every route that takes a body', () => {
    expect(Object.keys(BODIES).sort()).toEqual(withBody().map(key).sort());
  });

  it('is refused everywhere, and changes nothing', async () => {
    const before = await json('get', `/projects/${ids['project']}`);
    for (const route of withBody()) {
      const answer = await call(route.method, concrete(route), {
        ...BODIES[key(route)],
        isAdmin: true,
      });
      expect(answer.status, `${key(route)}: ${answer.text}`).toBe(400);
      expect(answer.text, key(route)).toContain('isAdmin');
    }
    // Fields of the resource itself are no way in either
    for (const body of [{ status: 'completed' }, { id: 'other' }]) {
      expect(
        (await call('patch', `/projects/${ids['project']}`, body)).status
      ).toBe(400);
    }
    expect(await json('get', `/projects/${ids['project']}`)).toMatchObject({
      id: before.id,
      rootDirectory: before.rootDirectory,
    });
  });

  it('can not make a fake backend, which reads and writes files', async () => {
    for (const body of [
      { id: 'f', type: 'fake', script: '/etc/passwd' },
      { id: 'f', type: 'ollama', script: '/etc/passwd' },
      { id: 'f', type: 'ollama', record: '/tmp/anything' },
    ]) {
      expect((await call('post', '/backends', body)).status).toBe(400);
    }
    expect(
      (await call('patch', '/backends/literal', { type: 'fake' })).status
    ).toBe(400);
  });
});
