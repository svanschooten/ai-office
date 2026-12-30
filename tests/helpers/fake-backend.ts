import * as http from 'http';
import type { ModelResolver } from '@svanschooten/ai-office-daemon/runtime/backends/backend-service';

/** What the fake backend answers to one request. */
export type FakeReply =
  /** An answer; with `tool`, a call of that tool, so the loop goes on. */
  | { text: string; tool?: { name: string; arguments: unknown } }
  | {
      status: number;
      error?: string;
      code?: string;
      headers?: Record<string, string>;
    };

export interface FakeRequest {
  at: number;
  model: string;
  /** The `Authorization` header. */
  key: string | undefined;
  /** The messages sent, as JSON. */
  messages: string;
  /** The longest answer asked for, if any. */
  maxTokens?: number | undefined;
  /** The names of the tools offered. */
  tools: string[];
  /** Each offered tool's parameter schema, by name. */
  schemas: Record<string, unknown>;
}

export interface FakeBackend {
  requests: FakeRequest[];
  reply: (request: FakeRequest) => FakeReply | Promise<FakeReply>;
  /** Models on this backend, reached over its OpenAI-compatible API. */
  models: ModelResolver;
  close(): Promise<void>;
}

/**
 * `reply`, with the plan written to the project document before it is
 * submitted: an empty one is refused.
 */
export function planFirst(
  reply: (request: FakeRequest) => FakeReply | Promise<FakeReply>
): FakeBackend['reply'] {
  let submission: FakeReply | undefined;
  return async request => {
    const latest = (JSON.parse(request.messages) as { role: string }[]).at(-1);
    if (submission !== undefined && latest?.role === 'tool') {
      const next = submission;
      submission = undefined;
      return next;
    }
    const next = await reply(request);
    if (!('tool' in next) || next.tool?.name !== 'submit_plan') return next;
    submission = next;
    return {
      text: '',
      tool: {
        name: 'manage_project_doc',
        arguments: { action: 'update_plan', content: '1. Build the site' },
      },
    };
  };
}

/** An OpenAI-compatible chat server on a loopback port. */
export async function fakeBackend(): Promise<FakeBackend> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', async () => {
      const parsed = JSON.parse(body) as {
        model: string;
        messages: unknown;
        max_tokens?: number;
        max_completion_tokens?: number;
        tools?: { function: { name: string; parameters?: unknown } }[];
      };
      const request = {
        at: Date.now(),
        model: parsed.model,
        key: req.headers.authorization,
        messages: JSON.stringify(parsed.messages),
        maxTokens: parsed.max_tokens ?? parsed.max_completion_tokens,
        tools: (parsed.tools ?? []).map(tool => tool.function.name),
        schemas: Object.fromEntries(
          (parsed.tools ?? []).map(tool => [
            tool.function.name,
            tool.function.parameters,
          ])
        ),
      };
      backend.requests.push(request);
      const reply = await backend.reply(request);
      if ('status' in reply) {
        res.writeHead(reply.status, {
          'content-type': 'application/json',
          ...reply.headers,
        });
        res.end(
          JSON.stringify({
            error: { message: reply.error ?? 'no', code: reply.code },
          })
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chat',
          object: 'chat.completion',
          created: 1,
          model: request.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: reply.text,
                ...(reply.tool === undefined
                  ? {}
                  : {
                      tool_calls: [
                        {
                          id: `call-${backend.requests.length}`,
                          type: 'function',
                          function: {
                            name: reply.tool.name,
                            arguments: JSON.stringify(reply.tool.arguments),
                          },
                        },
                      ],
                    }),
              },
              finish_reason: reply.tool === undefined ? 'stop' : 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
        })
      );
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const backend: FakeBackend = {
    requests: [],
    reply: () => ({ text: 'done' }),
    models: (_backend, id) => ({
      modelConfig: {
        id: `openai-compatible/${id}`,
        url: `http://127.0.0.1:${port}/v1`,
        apiKey: 'test',
      },
      type: 'openai-compatible',
    }),
    close: () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return backend;
}
