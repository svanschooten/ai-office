import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { WorkerInstance } from '../../src/agents/worker/instance';
import { BackendService } from '../../src/runtime/backends/backend-service';
import { Scheduler } from '../../src/runtime/scheduler';
import { OfficeDatabase } from '../../src/store/office-database';
import { WorkerStore } from '../../src/store/worker-store';
import { eventually } from '../../../../tests/helpers/eventually';
import { workerDeps } from '../../../../tests/helpers/office';

const lobby = path.join(__dirname, '../../../../design/building/lobby.png');

type Message = { role: string; content: any };

/** A server with OpenAI's chat API, where a tool's result is only text. */
describe('images on a server with a chat API', () => {
  let server: http.Server;
  let requests: { messages: Message[] }[];
  let calls: { name: string; input: unknown }[][];
  let root: string;
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let worker: WorkerInstance | undefined;

  beforeEach(async () => {
    requests = [];
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-images-'));
    fs.copyFileSync(lobby, path.join(root, 'a.png'));
    fs.copyFileSync(lobby, path.join(root, 'b.png'));
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(body));
        const next = calls.shift();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `c${requests.length}`,
            object: 'chat.completion',
            created: 1,
            model: 'some-vl',
            choices: [
              {
                index: 0,
                finish_reason: next === undefined ? 'stop' : 'tool_calls',
                message: {
                  role: 'assistant',
                  content: next === undefined ? 'Done.' : null,
                  tool_calls: next?.map((call, i) => ({
                    id: `t${requests.length}-${i}`,
                    type: 'function',
                    function: {
                      name: call.name,
                      arguments: JSON.stringify(call.input),
                    },
                  })),
                },
              },
            ],
            usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
          })
        );
      });
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    scheduler = new Scheduler();
  });

  afterEach(async () => {
    await worker?.terminate();
    scheduler.close();
    await office.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    fs.rmSync(root, { recursive: true, force: true });
  });

  const run = async (
    type: 'openai-compatible' | 'ollama',
    vision_models: string[] | undefined
  ) => {
    const look = (file: string) => ({
      name: 'read_file',
      input: { path: file },
    });
    calls = [[look('a.png'), look('b.png')], [look('a.png')]];
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}${type === 'ollama' ? '' : '/v1'}`;
    const config = { type, url, timeout: 1000, vision_models };
    const service = new BackendService({
      get: () => config,
      ids: () => ['own'],
    });
    const bus = new DefaultMessageBus();
    worker = new WorkerInstance(
      {
        id: 'w1',
        name: 'Ada',
        position: 'designer',
        root_directory: root,
        backend: 'own',
        model: 'some-vl',
      } as any,
      {
        id: 'designer',
        system_prompt: 'You look at things.',
        tools: { allowed: ['read_file'] },
      } as any,
      new WorkerStore(office, 'w1'),
      workerDeps(bus, { scheduler, models: service.resolver() })
    );
    await worker.initialize();
    await bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Look',
      markdown: 'Look around.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(requests).toHaveLength(3));
  };

  const pictures = (message: Message) =>
    Array.isArray(message.content)
      ? message.content.filter(part => part.type === 'image_url')
      : [];

  it.each(['openai-compatible', 'ollama'] as const)(
    'sends them in a message after the results (%s)',
    async type => {
      await run(type, ['some-vl']);
      const url = `data:image/png;base64,${fs.readFileSync(lobby).toString('base64')}`;
      const second = requests[1]!.messages;
      expect(second.slice(-3).map(m => m.role)).toEqual([
        'tool',
        'tool',
        'user',
      ]);
      for (const result of second.filter(m => m.role === 'tool')) {
        expect(result.content).toContain('1400 x 820 pixels');
        expect(result.content.length).toBeLessThan(300);
      }
      expect(pictures(second.at(-1)!).map(p => p.image_url.url)).toEqual([
        url,
        url,
      ]);
      // Each step's pictures stay after its own results
      const third = requests[2]!.messages;
      expect(third.slice(-5).map(m => [m.role, pictures(m).length])).toEqual([
        ['tool', 0],
        ['user', 2],
        ['assistant', 0],
        ['tool', 0],
        ['user', 1],
      ]);
    }
  );

  it('sends none to a model that cannot see them', async () => {
    await run('openai-compatible', undefined);
    const text = JSON.stringify(requests.at(-1));
    expect(text).toContain("some-vl on own can't see images");
    expect(text).not.toContain('base64');
    expect(text.length).toBeLessThan(20_000);
  });
});
