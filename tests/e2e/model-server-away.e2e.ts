/** A real model server that is switched off and on again under an office. */
import * as http from 'http';
import type { AddressInfo } from 'net';
import { TestOffice } from './harness';

const MODEL = 'small';

/** Lists its model and says "Hello." to each call, on one port. */
class ModelServer {
  calls = 0;
  looks = 0;
  /** As one that still loads its model. */
  loading = false;
  private server: http.Server | undefined;

  async on(port = 0): Promise<number> {
    const server = http.createServer((req, res) => {
      req.resume().on('end', () => {
        if (req.method === 'GET') this.looks++;
        else this.calls++;
        res.writeHead(this.loading ? 503 : 200, {
          'content-type': 'application/json',
        });
        res.end(JSON.stringify(this.answer(req.method === 'GET')));
      });
    });
    await new Promise<void>(done => server.listen(port, '127.0.0.1', done));
    this.server = server;
    return (server.address() as AddressInfo).port;
  }

  async off(): Promise<void> {
    const { server } = this;
    this.server = undefined;
    if (server === undefined) return;
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }

  private answer(list: boolean): unknown {
    if (this.loading) return { error: { message: 'Loading model' } };
    if (list) return { data: [{ id: MODEL }] };
    return {
      id: 'chat',
      object: 'chat.completion',
      created: 1,
      model: MODEL,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'Hello.' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    };
  }
}

describe('a model server that is away', () => {
  const server = new ModelServer();
  let office: TestOffice;
  let port: number;
  beforeAll(async () => {
    port = await server.on();
    office = await TestOffice.create({
      timeoutMs: 60_000,
      model: {
        backend: {
          type: 'openai-compatible',
          url: `http://127.0.0.1:${port}/v1`,
        },
        model: MODEL,
      },
    });
  });
  afterAll(async () => {
    await office?.destroy();
    await server.off();
  });

  const away = async () =>
    (await office.api().getOfficeStatus()).scheduler.unreachable;
  const eventually = async (check: () => Promise<void>) => {
    for (const end = Date.now() + 60_000; ; ) {
      try {
        return await check();
      } catch (error) {
        if (Date.now() > end) throw error;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
  };

  it('is waited for, also over a restart, and the work goes on by itself', async () => {
    await server.off();
    await office.cli('message', 'send', 'ceo', 'How are you?');
    await eventually(async () => expect(await away()).toHaveLength(1));
    const [wait] = await away();
    expect(wait).toMatchObject({ backend: 'lmstudio' });

    await office.cli('office', 'restart', '--now');
    expect(await away()).toEqual([wait]);

    // It is there, and can't do anything yet
    server.loading = true;
    server.looks = 0;
    await server.on(port);
    await eventually(async () => expect(server.looks).toBeGreaterThan(0));
    expect(await away()).toEqual([wait]);
    expect(server.calls).toBe(0);

    server.loading = false;
    await office.event('message.sent', { from: 'ceo', to: 'user' });
    expect(await away()).toEqual([]);
    expect(await office.events()).not.toContainEqual(
      expect.objectContaining({ type: 'message.failed' })
    );
  });
});
