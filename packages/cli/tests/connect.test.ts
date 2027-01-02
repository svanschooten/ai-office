/** `backend connect`, against a daemon and a model server. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { EXIT } from '../src/errors';
import { stubEmbedder } from '../../../tests/helpers/office';
import { runCli } from '../../../tests/helpers/cli';

describe('backend connect', () => {
  let home: string;
  let app: OfficeApp;
  let server: http.Server;
  let url: string;
  /** What the model server lists, and the keys it was asked with. */
  let models: string[];
  let keys: (string | undefined)[];

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-connect-'));
    models = ['small', 'large'];
    keys = [];
    server = http.createServer((req, res) => {
      keys.push(req.headers.authorization);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: models.map(id => ({ id })) }));
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
    });
    await app.start();
  });

  afterEach(async () => {
    await app.stop();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    fs.rmSync(home, { recursive: true, force: true });
  });

  const connect = (args: string[], read?: () => Promise<string>) =>
    runCli(
      ['backend', 'connect', 'openai-compatible', '--id', 'mine', ...args],
      { home, read }
    );
  const secrets = () => {
    const file = path.join(home, 'config', 'secrets.yaml');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const ceo = async () =>
    JSON.parse((await runCli(['ceo', 'show', '--json'], { home })).out);

  it('gives a CEO without a model the one connected', async () => {
    expect((await ceo()).backend).toBe('');
    const added = await connect(['--url', url]);
    expect(added.out).toContain('The CEO calls small on mine');
    expect(await ceo()).toMatchObject({ backend: 'mine', model: 'small' });
  });

  it('adds a server, lists its models and says how to use it', async () => {
    // With a CEO that has a model already: connecting leaves it there
    await connect(['--url', url, '--id', 'first', '--ceo']);
    const added = await connect(['--url', url]);
    expect({ code: added.code, err: added.err }).toEqual({
      code: EXIT.ok,
      err: '',
    });
    expect(added.out).toMatch(/Backend mine added; it answers in \d+ ms/);
    expect(added.out).toContain('Models: small, large\n');
    expect(added.out).toContain('ai-office ceo update --backend mine');
    expect((await ceo()).backend).not.toBe('mine');

    models = Array.from({ length: 9 }, (_, i) => `m${i}`);
    const again = await connect(['--url', url]);
    expect(again.out).toContain('Backend mine updated');
    expect(again.out).toContain('m7, …');
    expect(again.out).not.toContain('m8');
  });

  it('moves the CEO to the first model, or to the one named', async () => {
    const first = await connect(['--url', url, '--ceo']);
    expect(first.out).toContain('The CEO calls small on mine');
    expect(await ceo()).toMatchObject({ backend: 'mine', model: 'small' });

    await connect(['--url', url, '--ceo', '--model', 'large']);
    expect(await ceo()).toMatchObject({ backend: 'mine', model: 'large' });
  });

  it('wants a model for the CEO when the server lists none', async () => {
    models = [];
    const none = await connect(['--url', url, '--ceo']);
    expect(none.code).toBe(EXIT.usage);
    expect(none.err).toContain('give one with --model');
    expect((await ceo()).backend).not.toBe('mine');
  });

  it('reads the key from stdin, keeps it unseen, and removes it', async () => {
    const keyed = await connect(
      ['--url', url, '--api-key', '-', '--json'],
      async () => 'a-secret-key\n'
    );
    expect(keyed.code).toBe(EXIT.ok);
    expect(keyed.out + keyed.err).not.toContain('a-secret-key');
    expect(secrets()).toContain('a-secret-key');
    expect(keys.at(-1)).toBe('Bearer a-secret-key');

    expect((await connect(['--url', url, '--no-api-key'])).code).toBe(EXIT.ok);
    expect(secrets()).not.toContain('a-secret-key');
    expect(keys.at(-1)).toBeUndefined();
  });

  it('says when a variable goes before the key, and can drop it', async () => {
    vi.stubEnv('MADE_UP_KEY', 'from-the-environment');
    fs.writeFileSync(
      path.join(home, 'config', 'api-key-variables.txt'),
      'MADE_UP_KEY\n'
    );
    await connect(['--url', url, '--api-key-env', 'MADE_UP_KEY']);
    const update = (...args: string[]) =>
      runCli(['backend', 'update', 'mine', ...args], { home });

    const stored = await update('--api-key', 'a-new-key');
    expect(stored.out).toContain('still uses the key in $MADE_UP_KEY');
    expect((await update('--clear-api-key')).out).toContain('$MADE_UP_KEY');

    const both = await update(
      ...['--api-key-env', 'MADE_UP_KEY', '--clear-api-key-env']
    );
    expect(both.code).toBe(EXIT.usage);
    const dropped = await update(
      ...['--api-key', 'a-new-key', '--clear-api-key-env']
    );
    expect(dropped.out).not.toContain('MADE_UP_KEY');
    await runCli(['backend', 'test', 'mine'], { home });
    expect(keys.at(-1)).toBe('Bearer a-new-key');
    vi.unstubAllEnvs();
  });

  it('takes the key only one way', async () => {
    const both = await connect([
      ...['--url', url, '--api-key', 'k'],
      ...['--api-key-env', 'MY_KEY'],
    ]);
    expect(both.code).toBe(EXIT.usage);
    expect(both.err).toContain('Give one of');
    expect(keys).toEqual([]);
  });

  it('says that a server which does not answer is saved all the same', async () => {
    const off = await connect(['--url', 'http://127.0.0.1:1/v1']);
    expect(off.code).toBe(EXIT.usage);
    expect(off.err).toContain('Backend mine is saved, but it does not answer');
    expect(off.err).not.toContain('..');
    const list = await runCli(['backend', 'list'], { home });
    expect(list.out).toContain('mine');
  });
});
