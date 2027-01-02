import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import {
  allPages,
  ApiClient,
  ApiRequestError,
  clientOptionsFromEnv,
  UnreachableError,
} from '../src/api/client';
import {
  generateClient,
  typeOf,
} from '../../contract/scripts/client-generator';
import { resolve as resolvePath } from 'path';

const CONTRACT_OPENAPI = resolvePath(__dirname, '../../contract/openapi.json');

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe('the generated client', () => {
  let server: http.Server;
  let client: ApiClient;
  let seen: Seen[];
  let answers: { status: number; body: unknown }[];

  beforeEach(async () => {
    seen = [];
    answers = [];
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += String(chunk)));
      req.on('end', () => {
        seen.push({
          method: req.method!,
          url: req.url!,
          headers: req.headers,
          body,
        });
        const answer = answers.shift();
        if (answer === undefined) return; // Never answers
        res.writeHead(answer.status, { location: '/elsewhere' });
        res.end(
          typeof answer.body === 'string'
            ? answer.body
            : JSON.stringify(answer.body)
        );
      });
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    client = new ApiClient({ port, token: 'secret' });
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  });

  it('sends path, query, body and token', async () => {
    answers.push({ status: 200, body: { success: true } });
    await client.postInboxByIdRespond('a/b', { response: 'Yes' });
    answers.push({ status: 200, body: { totals: {}, groups: [] } });
    await client.getUsage({ project: 'p 1', since: undefined });

    expect(seen[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/inbox/a%2Fb/respond',
      body: '{"response":"Yes"}',
      headers: { authorization: 'Bearer secret' },
    });
    expect(seen[1]!.url).toBe('/api/v1/usage?project=p+1');
    expect(seen[1]!.headers['content-type']).toBeUndefined();
  });

  it('follows a list to its last page', async () => {
    answers.push(
      { status: 200, body: { items: [{ id: 'a' }], nextCursor: 'next' } },
      { status: 200, body: { items: [{ id: 'b' }] } }
    );
    const found = await allPages(query => client.getProjects(query));
    expect(found).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(seen.map(s => s.url)).toEqual([
      '/api/v1/projects?limit=200',
      '/api/v1/projects?limit=200&cursor=next',
    ]);
  });

  it('reports the message and code of an error', async () => {
    answers.push({
      status: 409,
      body: { error: { code: 'invalid_transition', message: 'Not now' } },
    });
    await expect(client.postProjectsByIdPause('p1')).rejects.toMatchObject({
      message: 'Not now',
      status: 409,
      code: 'invalid_transition',
    });
  });

  it('reports an answer that is not the API’s', async () => {
    answers.push({ status: 502, body: '<html>Bad gateway</html>' });
    await expect(client.getProjects()).rejects.toBeInstanceOf(ApiRequestError);
  });

  it('does not follow a redirect with the token', async () => {
    answers.push({ status: 307, body: {} });
    await expect(client.getProjects()).rejects.toBeInstanceOf(UnreachableError);
    expect(seen).toHaveLength(1);
  });

  it('gives up after its deadline', async () => {
    await expect(client.getHealth({ timeoutMs: 100 })).rejects.toThrow(
      /Can't reach the daemon at 127\.0\.0\.1:\d+: no answer within 0\.1s/
    );
  });

  it('says why nobody answers', async () => {
    await expect(new ApiClient({ port: 1 }).getHealth()).rejects.toThrow(
      UnreachableError
    );
  });

  it('reads the daemon address from the environment', () => {
    expect(
      clientOptionsFromEnv({ AI_OFFICE_HOST: '::1', AI_OFFICE_PORT: '6000' })
    ).toMatchObject({ host: '::1', port: 6000 });
    expect(clientOptionsFromEnv({})).toMatchObject({
      host: undefined,
      port: undefined,
    });
    // A named context is not overridden by an address in the environment
    const named = clientOptionsFromEnv(
      { AI_OFFICE_URL: 'http://other:1', AI_OFFICE_TOKEN: 't' },
      'work'
    );
    expect(named).toMatchObject({ context: 'work', envToken: 't' });
    expect(named.url).toBeUndefined();
    expect(named.token).toBeUndefined();
  });
});

describe('the client generator', () => {
  it('types the schemas the description uses', () => {
    expect(typeOf({ $ref: '#/components/schemas/Event' })).toBe('ApiEvent');
    expect(typeOf({ type: 'array', items: { enum: ['a', 'b'] } })).toBe(
      'Array<"a" | "b">'
    );
    expect(typeOf({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toBe(
      'string | null'
    );
    expect(
      typeOf({ type: 'object', additionalProperties: { type: 'integer' } })
    ).toBe('Record<string, number>');
  });

  it('has a method for every operation but the WebSocket and a file', () => {
    const api = JSON.parse(fs.readFileSync(CONTRACT_OPENAPI, 'utf8'));
    const source = generateClient(api);
    // A client fetches the bytes of a file itself
    const without = ['getWs', 'getProjectsByIdAttachmentsByFileIdContent'];
    for (const operations of Object.values(api.paths)) {
      for (const { operationId } of Object.values(
        operations as Record<string, { operationId: string }>
      )) {
        expect(source.includes(`\n${operationId}(`)).toBe(
          !without.includes(operationId)
        );
      }
    }
  });
});
